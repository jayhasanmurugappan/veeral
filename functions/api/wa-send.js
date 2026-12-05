import {
  OTP_SECONDS, fail, hmac, httpError, jenc, json, normalizePhone, secret, verifyFirebaseToken,
} from "../lib/util.js";
import { gwHeaders, gwOn, gwUrl } from "../lib/gw.js";
import { claimedEmail, track } from "../lib/track.js";

// Step 2a: the email is already verified (Firebase ID token). Send a 6-digit code to WhatsApp.
export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json().catch(() => ({}));
    let who;
    try { who = await verifyFirebaseToken(env, body.idToken); }
    catch (e) { if (e.status === 403) await track(env, request, "denied", { email: claimedEmail(body.idToken), extra: String(e.message).slice(0, 80) }); throw e; }
    const phone = normalizePhone(body.phone);
    // Same secret names as the other i5o sites (netipower), so one set of GitHub secrets is enough.
    const token = env.WHATSAPP_API_ACCESS_TOKEN || env.WA_TOKEN;
    const phoneId = env.WHATSAPP_PHONE_NUMBER_ID || env.WA_PHONE_ID;
    const tpl = env.WHATSAPP_OTP_TEMPLATE_NAME || env.WA_TEMPLATE;
    const lang = String(env.WHATSAPP_OTP_TEMPLATE_LANGUAGE || "").trim() || "en_US";
    const support = String(env.WHATSAPP_OTP_SUPPORT_NUMBER || "").trim() || "+91 88568 98568";
    if (!gwOn(env) && (!token || !phoneId || !tpl)) throw httpError(503, "WhatsApp is not configured yet on the server.");

    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
    const exp = Math.floor(Date.now() / 1000) + OTP_SECONDS;
    const sig = await hmac(secret(env), `otp|${who.email}|${phone}|${exp}|${code}`);

    if (gwOn(env)) {
      const g = await fetch(gwUrl(env, "/v1/otp"), { method: "POST", headers: gwHeaders(env, { "content-type": "application/json" }), body: JSON.stringify({ phone, code }), signal: AbortSignal.timeout(20000) }).catch(() => null);
      if (!g || !g.ok) { console.log("gateway otp failed", g && g.status); throw httpError(502, "WhatsApp could not deliver the code. Check the number and that it is on WhatsApp."); }
    } else {
      // Meta reports a parameter-count mismatch only as HTTP 400, so try the plausible template shapes in turn.
      const shapes = [[[code, support], true], [[code, support], false], [[code], true], [[code], false]];
      let res = null;
      for (const [values, button] of shapes) {
        const components = [{ type: "body", parameters: values.map((text) => ({ type: "text", text })) }];
        if (button) components.push({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] });
        try {
          res = await fetch(`https://graph.facebook.com/v24.0/${encodeURIComponent(phoneId)}/messages`, {
            method: "POST",
            headers: { authorization: "Bearer " + token, "content-type": "application/json" },
            body: JSON.stringify({ messaging_product: "whatsapp", to: phone.slice(1), type: "template", template: { name: tpl, language: { code: lang }, components } }),
            signal: AbortSignal.timeout(10000),
          });
        } catch { throw httpError(502, "WhatsApp did not answer in time. Please try again."); }
        if (res.ok || res.status !== 400) break;
      }
      if (!res || !res.ok) {
        console.log("whatsapp send failed", res && res.status); // status only, never the number or the code
        throw httpError(502, "WhatsApp could not deliver the code. Check the number and that it is on WhatsApp.");
      }
    }
    await track(env, request, "otp_sent", { email: who.email, phone });
    return json({ ok: true, challenge: jenc({ e: who.email, ph: phone, x: exp, s: sig }), expiresIn: OTP_SECONDS });
  } catch (e) {
    return fail(e);
  }
}
