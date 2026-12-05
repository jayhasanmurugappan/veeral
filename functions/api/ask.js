import { fail, httpError, json, readSession, sha256hex } from "../lib/util.js";
import { gwHeaders, gwOn, gwUrl } from "../lib/gw.js";
import { track } from "../lib/track.js";

// MurugappanAI (an India4o property). Walkie-talkie only: one recording of at most 60 seconds per turn.
// Voice in: ElevenLabs speech-to-text. Answer: Claude through our own API key. Nothing is trained on anything.
export const LANGS = {
  gu: { name: "Gujarati", stt: "guj" },
  ta: { name: "Tamil", stt: "tam" },
  en: { name: "English", stt: "eng" },
  mr: { name: "Marathi", stt: "mar" },
  hi: { name: "Hindi", stt: "hin" },
};

const FACTS = `
- Veeral Controls offers MAS Group 3 reversing rectifiers, each 8 kA, plus or minus 40 V DC, water cooled, for an electro-coating line.
- Selling point 1: almost instantaneous polarity reversal. Selling point 2: true earth-fault sensing and tripping using the GO and RETURN currents.
- Both points reduce wastage on a high-speed line.
- Veeral makes high-end rectifiers, most with IEC overload specs, and also cost-competitive, user-friendly, industry-specific rectifiers.
- One converter panel is planned as 2.0 m wide, 1.4 m deep and 2.1 m high.
- The animation on this page is illustrative. The real reversal time and the earth-fault trip threshold are not in the offer documents and must come from Veeral's datasheet.`;

function system(lang) {
  return `You are MurugappanAI, an India4o property, speaking inside Veeral Controls' private preview for the MAS Group reversing-rectifier offer.
Reply only in ${lang.name}. Keep it to at most 60 words, in plain spoken sentences, no lists, no markdown, because it will be read aloud.
Use only the facts below. Never mention other customers, partners or other projects of Veeral. If the question is not covered, say so plainly and say Varunesh ji will confirm. Never invent numbers.
Facts:${FACTS}`;
}

async function trackUse(env, request, session, u) {
  const sid = session.i || session.e;
  await track(env, request, "stt_secs", { email: session.e, sid, units: Number(u.secs) || 0 });
  await track(env, request, "llm_tokens", { email: session.e, sid, units: (Number(u.tokens_in) || 0) + (Number(u.tokens_out) || 0), extra: (u.tokens_in || 0) + "/" + (u.tokens_out || 0) });
}

export async function onRequestPost({ request, env }) {
  try {
    const session = await readSession(env, request).catch(() => null);
    if (!session) throw httpError(401, "Verify your email and WhatsApp first.");
    if (gwOn(env)) {
      const inForm = await request.formData();
      const fd = new FormData();
      for (const k of ["lang", "secs", "audio"]) if (inForm.get(k) != null) fd.append(k, inForm.get(k));
      const g = await fetch(gwUrl(env, "/v1/ask"), { method: "POST", headers: gwHeaders(env, { "x-who": await sha256hex(session.e) }), body: fd, signal: AbortSignal.timeout(65000) }).catch(() => null);
      if (!g) throw httpError(502, "MurugappanAI is not reachable right now. Please try again.");
      const gt = await g.text();
      if (g.ok) { try { const u = JSON.parse(gt).usage || {}; await trackUse(env, request, session, u); } catch { /* usage is best effort */ } }
      return new Response(gt, { status: g.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
    }
    if (!env.ELEVENLABS_API_KEY || !env.ANTHROPIC_API_KEY) throw httpError(503, "MurugappanAI voice is not configured yet.");

    const form = await request.formData();
    const lang = LANGS[String(form.get("lang"))] || LANGS.en;
    const langKey = Object.keys(LANGS).find((k) => LANGS[k] === lang);
    const audio = form.get("audio");
    if (!audio || typeof audio === "string") throw httpError(400, "No recording received.");
    if (audio.size < 1500) throw httpError(400, "Recording was too short.");
    if (audio.size > 2000000) throw httpError(413, "Recording is too long. The limit is one minute.");
    const secs = Math.min(60, Math.max(0, Number(form.get("secs")) || 0));
    const who = await sha256hex(session.e);

    // Cost guard: 30 turns per person per hour.
    if (env.DB) {
      const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM convo WHERE who = ? AND ts > ?").bind(who, Date.now() - 3600e3).first();
      if (row && row.n >= 30) throw httpError(429, "Please wait a little before the next question.");
    }

    // 1. ElevenLabs speech-to-text. Zero-retention mode (enterprise plans) keeps ElevenLabs from storing the audio.
    const q = env.ELEVENLABS_ZERO_RETENTION === "1" ? "?enable_logging=false" : "";
    // Optional noise cleanup (ElevenLabs Audio Isolation), behind a switch. Falls back to the raw recording on any problem.
    let clip = audio, clipName = "talk." + (String(audio.type).includes("mp4") ? "m4a" : "webm");
    if (env.ELEVENLABS_ISOLATE === "1") {
      try {
        const iso = new FormData(); iso.append("audio", audio, clipName);
        const ir = await fetch("https://api.elevenlabs.io/v1/audio-isolation" + q, { method: "POST", headers: { "xi-api-key": env.ELEVENLABS_API_KEY }, body: iso, signal: AbortSignal.timeout(20000) });
        if (ir.ok) { clip = new Blob([await ir.arrayBuffer()], { type: "audio/mpeg" }); clipName = "talk.mp3"; }
      } catch { /* keep the raw recording */ }
    }
    const fd = new FormData();
    fd.append("model_id", env.ELEVENLABS_STT_MODEL || "scribe_v1");
    fd.append("language_code", lang.stt);
    fd.append("tag_audio_events", "false");
    fd.append("file", clip, clipName);
    const s = await fetch("https://api.elevenlabs.io/v1/speech-to-text" + q, {
      method: "POST", headers: { "xi-api-key": env.ELEVENLABS_API_KEY }, body: fd, signal: AbortSignal.timeout(25000),
    });
    if (!s.ok) { console.log("stt failed", s.status); throw httpError(502, "Could not understand the recording. Please try again."); }
    const transcript = String((await s.json()).text || "").trim();
    if (!transcript) throw httpError(422, "Nothing was heard. Please speak and try again.");

    // 2. Claude answers, grounded only in the facts above.
    const model = env.ANTHROPIC_MODEL || "claude-sonnet-5-5";
    const a = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model, max_tokens: 400, system: system(lang), messages: [{ role: "user", content: transcript.slice(0, 1500) }] }),
      signal: AbortSignal.timeout(30000),
    });
    if (!a.ok) { console.log("llm failed", a.status); throw httpError(502, "The answer service is busy. Please try again."); }
    const aj = await a.json();
    const answer = (aj.content || []).filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    if (!answer) throw httpError(502, "No answer came back. Please try again.");

    // 3. Our own dataset: text only, append-only.
    let logged = false;
    if (env.DB) {
      await env.DB.prepare("INSERT INTO convo (id, ts, who, lang, transcript, answer, model, secs, tokens_in, tokens_out) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .bind(crypto.randomUUID(), Date.now(), who, langKey, transcript, answer, model, secs,
          (aj.usage && aj.usage.input_tokens) || null, (aj.usage && aj.usage.output_tokens) || null).run();
      logged = true;
    }
    await trackUse(env, request, session, { secs, tokens_in: (aj.usage && aj.usage.input_tokens) || 0, tokens_out: (aj.usage && aj.usage.output_tokens) || 0 });
    return json({ ok: true, transcript, answer, lang: langKey, logged });
  } catch (e) {
    return fail(e);
  }
}
