import { fail, httpError, json, readSession, sha256hex } from "../lib/util.js";
import { track } from "../lib/track.js";
import { elevenStt, voiceError } from "../lib/voice.js";
import { LANGS } from "./ask.js";

// Step 1 of a walkie-talkie turn: the raw recording comes in as the request body (no multipart parsing),
// ElevenLabs turns it into text. Audio is never stored.
export async function onRequestPost({ request, env }) {
  let session = null;
  try {
    session = await readSession(env, request).catch(() => null);
    if (!session) throw httpError(401, "Verify your email and WhatsApp first.");
    if (!env.ELEVENLABS_API_KEY) throw httpError(503, "MurugappanAI voice is not configured yet.");
    const u = new URL(request.url);
    const lang = LANGS[u.searchParams.get("lang")] || LANGS.en;
    const secs = Math.min(60, Math.max(0, Number(u.searchParams.get("secs")) || 0));
    const type = String(request.headers.get("content-type") || "audio/webm").split(";")[0];
    const buf = await request.arrayBuffer();
    if (buf.byteLength < 1500) throw httpError(400, "Recording was too short. Hold the button and speak.");
    if (buf.byteLength > 3000000) throw httpError(413, "Recording is too long. The limit is one minute.");
    if (env.DB) {
      const who = await sha256hex(session.e);
      const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM convo WHERE who = ? AND ts > ?").bind(who, Date.now() - 3600e3).first();
      if (row && row.n >= 30) throw httpError(429, "Please wait a little before the next question.");
    }
    const name = "talk." + (type.includes("mp4") || type.includes("m4a") ? "m4a" : type.includes("ogg") ? "ogg" : "webm");
    const t0 = Date.now();
    const out = await elevenStt(env, new Blob([buf], { type }), name, lang.stt);
    if (!out.text) throw httpError(422, "Nothing was heard. Please speak a little louder and try again.");
    await track(env, request, "stt_secs", { email: session.e, sid: session.i || session.e, units: secs, extra: out.model });
    return json({ ok: true, transcript: out.text, model: out.model, ms: Date.now() - t0 });
  } catch (e) {
    if (session && (!e.status || e.status >= 500)) await voiceError(env, request, session, "stt", (e.tried || []).join(" | ") || e.message);
    return fail(e);
  }
}
