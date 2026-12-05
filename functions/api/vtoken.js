import { httpError, fail, json, makeVoiceToken, readSession } from "../lib/util.js";

// Gives the signed-in page a 10-minute voice token and the backup address, for retries when the custom domain blocks a call.
export async function onRequestGet({ request, env }) {
  try {
    const s = await readSession(env, request).catch(() => null);
    if (!s) throw httpError(401, "Verify your email and WhatsApp first.");
    return json({ ok: true, token: await makeVoiceToken(env, s), base: "https://" + (env.PAGES_HOST || "prt-dtwin-veeral-101.pages.dev") });
  } catch (e) { return fail(e); }
}
