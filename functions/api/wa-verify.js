import {
  SESSION_SECONDS, cookieHeader, fail, hmac, httpError, jdec, json, makeSession, safeEq, secret, verifyFirebaseToken,
} from "../lib/util.js";
import { track } from "../lib/track.js";

// Step 2b: check the WhatsApp code. Only then is the session cookie issued.
export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json().catch(() => ({}));
    const who = await verifyFirebaseToken(env, body.idToken);
    let c;
    try { c = jdec(String(body.challenge || "")); } catch { throw httpError(400, "Ask for a new code."); }
    const code = String(body.code || "").replace(/\D/g, "");
    if (code.length !== 6) throw httpError(400, "Enter the 6-digit code.");
    if (!c || c.e !== who.email) throw httpError(403, "Code was sent for a different email.");
    if (!c.x || c.x < Date.now() / 1000) throw httpError(400, "Code expired. Ask for a new one.");

    // Optional attempt limit: bind a KV namespace called OTP_KV to the Pages project to enable it.
    let key = "";
    if (env.OTP_KV) {
      key = "att:" + String(c.s).slice(0, 32);
      const n = parseInt((await env.OTP_KV.get(key)) || "0", 10);
      if (n >= 5) throw httpError(429, "Too many wrong codes. Ask for a new one.");
    }
    const good = await hmac(secret(env), `otp|${c.e}|${c.ph}|${c.x}|${code}`);
    if (!safeEq(good, c.s)) {
      await track(env, request, "code_wrong", { email: who.email, phone: c.ph });
      if (key) {
        const n = parseInt((await env.OTP_KV.get(key)) || "0", 10) + 1;
        await env.OTP_KV.put(key, String(n), { expirationTtl: 700 });
      }
      throw httpError(403, "That code is not right.");
    }
    const session = await makeSession(env, who.email, String(c.ph).slice(-4), c.ph);
    await track(env, request, "login_ok", { email: who.email, phone: c.ph, sid: session.split(".")[0].slice(0, 12) });
    return json({ ok: true, next: "/app/" }, 200, { "set-cookie": cookieHeader(session, SESSION_SECONDS) });
  } catch (e) {
    return fail(e);
  }
}
