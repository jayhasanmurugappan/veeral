import { fail, httpError, json, readSession, sha256hex } from "../lib/util.js";
import { gwHeaders, gwOn, gwUrl } from "../lib/gw.js";
import { track } from "../lib/track.js";
import { claude, elevenStt, voiceError } from "../lib/voice.js";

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

    // Step 2 (new flow): the transcript arrives as JSON from /api/stt.
    if (String(request.headers.get("content-type") || "").includes("application/json")) {
      const b = await request.json().catch(() => ({}));
      const lang = LANGS[String(b.lang)] || LANGS.en;
      const langKey = Object.keys(LANGS).find((k) => LANGS[k] === lang);
      const transcript = String(b.transcript || "").trim().slice(0, 1500);
      if (!transcript) throw httpError(400, "Nothing to answer.");
      const secs = Math.min(60, Math.max(0, Number(b.secs) || 0));
      const history = Array.isArray(b.history) ? b.history.slice(-4) : [];
      const msgs = [];
      for (const h of history) { if (h && h.q && h.a) { msgs.push({ role: "user", content: String(h.q).slice(0, 600) }, { role: "assistant", content: String(h.a).slice(0, 600) }); } }
      msgs.push({ role: "user", content: transcript });
      const model = env.ANTHROPIC_MODEL || "claude-sonnet-5-5";
      const t0 = Date.now();
      let aj;
      try { aj = await claude(env, { model, max_tokens: 400, system: system(lang), messages: msgs }); }
      catch (e) { await voiceError(env, request, session, "llm", (e.tried || []).join(" | ") || e.message); throw e; }
      const answer = (aj.content || []).filter((x) => x.type === "text").map((x) => x.text).join("").trim();
      if (!answer) throw httpError(502, "No answer came back. Please try again.");
      const who = await sha256hex(session.e);
      let logged = false;
      if (env.DB) {
        await env.DB.prepare("INSERT INTO convo (id, ts, who, lang, transcript, answer, model, secs, tokens_in, tokens_out) VALUES (?,?,?,?,?,?,?,?,?,?)")
          .bind(crypto.randomUUID(), Date.now(), who, langKey, transcript, answer, model, secs,
            (aj.usage && aj.usage.input_tokens) || null, (aj.usage && aj.usage.output_tokens) || null).run();
        logged = true;
      }
      const ti = (aj.usage && aj.usage.input_tokens) || 0, to = (aj.usage && aj.usage.output_tokens) || 0;
      await track(env, request, "llm_tokens", { email: session.e, sid: session.i || session.e, units: ti + to, extra: ti + "/" + to });
      return json({ ok: true, transcript, answer, lang: langKey, logged, ms: Date.now() - t0 });
    }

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

    // 1. ElevenLabs speech-to-text (with model fallbacks).
    const st = await elevenStt(env, audio, "talk." + (String(audio.type).includes("mp4") ? "m4a" : "webm"), lang.stt);
    const transcript = st.text;
    if (!transcript) throw httpError(422, "Nothing was heard. Please speak and try again.");

    // 2. Claude answers, grounded only in the facts above.
    const model = env.ANTHROPIC_MODEL || "claude-sonnet-5-5";
    const aj = await claude(env, { model, max_tokens: 400, system: system(lang), messages: [{ role: "user", content: transcript.slice(0, 1500) }] });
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
