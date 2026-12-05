import { httpError } from "./util.js";
import { track } from "./track.js";

// ElevenLabs with fallbacks, so one model or one hiccup does not end the turn.
// Speech-to-text: preferred model, then scribe_v2, then scribe_v1; each is retried once on 429/5xx,
// and once without the language hint if ElevenLabs rejects the hint.
// Text-to-speech: preferred model, then eleven_multilingual_v2, then eleven_flash_v2_5.

const uniq = (a) => [...new Set(a.filter(Boolean))];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const retryable = (s) => s === 429 || s >= 500;

export async function voiceError(env, request, session, stage, detail) {
  try { await track(env, request, "voice_error", { email: session && session.e, sid: session && (session.i || session.e), units: 1, extra: (stage + " " + detail).slice(0, 180) }); } catch { /* best effort */ }
}

export async function elevenStt(env, audio, name, langCode) {
  const q = env.ELEVENLABS_ZERO_RETENTION === "1" ? "?enable_logging=false" : "";
  let clip = audio, clipName = name;
  if (env.ELEVENLABS_ISOLATE === "1") {
    try {
      const iso = new FormData(); iso.append("audio", audio, name);
      const ir = await fetch("https://api.elevenlabs.io/v1/audio-isolation" + q, { method: "POST", headers: { "xi-api-key": env.ELEVENLABS_API_KEY }, body: iso, signal: AbortSignal.timeout(20000) });
      if (ir.ok) { clip = new Blob([await ir.arrayBuffer()], { type: "audio/mpeg" }); clipName = "talk.mp3"; }
    } catch { /* keep the raw recording */ }
  }
  const tried = [];
  for (const model of uniq([env.ELEVENLABS_STT_MODEL, "scribe_v2", "scribe_v1"])) {
    for (const hint of [langCode, null]) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const fd = new FormData();
        fd.append("model_id", model);
        if (hint) fd.append("language_code", hint);
        fd.append("tag_audio_events", "false");
        fd.append("file", clip, clipName);
        let s;
        try { s = await fetch("https://api.elevenlabs.io/v1/speech-to-text" + q, { method: "POST", headers: { "xi-api-key": env.ELEVENLABS_API_KEY }, body: fd, signal: AbortSignal.timeout(30000) }); }
        catch (e) { tried.push(model + ":net"); if (attempt === 0) { await wait(600); continue; } break; }
        if (s.ok) {
          const j = await s.json().catch(() => ({}));
          return { text: String(j.text || "").trim(), model, tried };
        }
        const body = (await s.text().catch(() => "")).slice(0, 120);
        tried.push(model + ":" + s.status + (body ? ":" + body.replace(/\s+/g, " ") : ""));
        if (s.status === 401) throw httpError(502, "Voice service key was rejected (speech-to-text 401).", tried);
        if (retryable(s.status) && attempt === 0) { await wait(800); continue; }
        break;
      }
      if (!hint) break;
    }
  }
  const e = httpError(502, "Could not turn your voice into text. Please try again.");
  e.tried = tried;
  throw e;
}

export async function elevenTts(env, text) {
  const q = "?output_format=mp3_44100_64" + (env.ELEVENLABS_ZERO_RETENTION === "1" ? "&enable_logging=false" : "");
  const tried = [];
  for (const model of uniq([env.ELEVENLABS_TTS_MODEL || "eleven_v3", "eleven_multilingual_v2", "eleven_flash_v2_5"])) {
    for (let attempt = 0; attempt < 2; attempt++) {
      let r;
      try {
        r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(env.ELEVENLABS_VOICE_ID)}/stream${q}`, {
          method: "POST",
          headers: { "xi-api-key": env.ELEVENLABS_API_KEY, "content-type": "application/json", accept: "audio/mpeg" },
          body: JSON.stringify({ text, model_id: model }),
          signal: AbortSignal.timeout(30000),
        });
      } catch { tried.push(model + ":net"); if (attempt === 0) { await wait(600); continue; } break; }
      if (r.ok && r.body) return { res: r, model, tried };
      const body = (await r.text().catch(() => "")).slice(0, 120);
      tried.push(model + ":" + r.status + (body ? ":" + body.replace(/\s+/g, " ") : ""));
      if (r.status === 401) { const e = httpError(502, "Voice service key was rejected (text-to-speech 401)."); e.tried = tried; throw e; }
      if (retryable(r.status) && attempt === 0) { await wait(800); continue; }
      break;
    }
  }
  const e = httpError(502, "Could not make the voice. Please read the answer on screen.");
  e.tried = tried;
  throw e;
}

// Claude, retried once when it is busy or overloaded.
export async function claude(env, body) {
  let last = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    let a;
    try {
      a = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      });
    } catch { last = "net"; await wait(700 * (attempt + 1)); continue; }
    if (a.ok) return a.json();
    last = a.status;
    const t = (await a.text().catch(() => "")).slice(0, 120);
    if (!(retryable(a.status) || a.status === 529) || attempt === 2) {
      const e = httpError(502, "The answer service is busy. Please try again.");
      e.tried = ["claude:" + a.status + ":" + t.replace(/\s+/g, " ")];
      throw e;
    }
    await wait(900 * (attempt + 1));
  }
  const e = httpError(502, "The answer service is busy. Please try again.");
  e.tried = ["claude:" + last];
  throw e;
}
