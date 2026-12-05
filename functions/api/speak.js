import { fail, httpError, readSession } from "../lib/util.js";
import { gwHeaders, gwOn, gwUrl } from "../lib/gw.js";
import { track } from "../lib/track.js";
import { elevenTts, voiceError } from "../lib/voice.js";

// Reads an answer aloud with an ElevenLabs stock voice, live. Nothing is saved, nothing is cloned or trained.
export async function onRequestPost({ request, env }) {
  let session = null;
  try {
    session = await readSession(env, request).catch(() => null);
    if (!session) throw httpError(401, "Verify your email and WhatsApp first.");
    if (gwOn(env)) {
      const t = String((await request.json().catch(() => ({}))).text || "").trim().slice(0, 700);
      if (!t) throw httpError(400, "Nothing to read.");
      const g = await fetch(gwUrl(env, "/v1/speak"), { method: "POST", headers: gwHeaders(env, { "content-type": "application/json" }), body: JSON.stringify({ text: t }), signal: AbortSignal.timeout(30000) }).catch(() => null);
      if (!g || !g.ok || !g.body) throw httpError(502, "Could not make the voice. Please try again.");
      await track(env, request, "tts_chars", { email: session.e, sid: session.i || session.e, units: t.length, extra: "gateway" });
      return new Response(g.body, { status: 200, headers: { "content-type": "audio/mpeg", "cache-control": "no-store" } });
    }
    if (!env.ELEVENLABS_API_KEY || !env.ELEVENLABS_VOICE_ID) throw httpError(503, "Voice is not configured yet.");
    const body = await request.json().catch(() => ({}));
    const text = String(body.text || "").trim().slice(0, 700);
    if (!text) throw httpError(400, "Nothing to read.");
    let out;
    try { out = await elevenTts(env, text); }
    catch (e) { await voiceError(env, request, session, "tts", (e.tried || []).join(" | ") || e.message); throw e; }
    await track(env, request, "tts_chars", { email: session.e, sid: session.i || session.e, units: text.length, extra: out.model });
    const r = out.res;
    return new Response(r.body, { status: 200, headers: { "content-type": "audio/mpeg", "cache-control": "no-store" } });
  } catch (e) {
    return fail(e);
  }
}
