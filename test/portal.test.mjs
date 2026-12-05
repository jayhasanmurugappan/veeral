// Offline test of the verification flow: fake Google keys, fake WhatsApp. Run: node test/portal.test.mjs
import assert from "node:assert/strict";
import { onRequest as middleware } from "../functions/_middleware.js";
import { onRequestPost as waSend } from "../functions/api/wa-send.js";
import { onRequestPost as waVerify } from "../functions/api/wa-verify.js";
import { b64u, jenc } from "../functions/lib/util.js";

const PID = "murugappan190";
const kp = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const jwk = { ...(await crypto.subtle.exportKey("jwk", kp.publicKey)), kid: "k1", alg: "RS256", use: "sig" };

async function idToken(over = {}, provider = "google.com") {
  const now = Math.floor(Date.now() / 1000);
  const head = jenc({ alg: "RS256", kid: "k1", typ: "JWT" });
  const pay = jenc({
    iss: "https://securetoken.google.com/" + PID, aud: PID, sub: "u1", iat: now, exp: now + 3600,
    email: "alliance@india4o.com", email_verified: true, firebase: { sign_in_provider: provider }, ...over,
  });
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", kp.privateKey, new TextEncoder().encode(head + "." + pay));
  return head + "." + pay + "." + b64u.enc(sig);
}

let sentCode = null, waCalls = 0;
globalThis.fetch = async (url, init) => {
  if (String(url).includes("securetoken@system")) return new Response(JSON.stringify({ keys: [jwk] }));
  if (String(url).includes("graph.facebook.com")) {
    waCalls++;
    const b = JSON.parse(init.body);
    assert.equal(b.template.name, "veeral_verify_code");
    assert.ok(String(url).includes("/123/messages"));
    assert.equal(init.headers.authorization, "Bearer WATOKEN");
    sentCode = b.template.components[0].parameters[0].text;
    return new Response("{}", { status: 200 });
  }
  throw new Error("unexpected fetch " + url);
};

const env = { SESSION_SECRET: "x".repeat(40), WHATSAPP_API_ACCESS_TOKEN: "WATOKEN", WHATSAPP_PHONE_NUMBER_ID: "123", WHATSAPP_OTP_TEMPLATE_NAME: "veeral_verify_code" };
const post = (path, body) => new Request("https://t.example" + path, { method: "POST", body: JSON.stringify(body) });
const j = async (r) => ({ status: r.status, ...(await r.json()) });
const next = async () => new Response("SECRET PAGE");

// 1. /app without a session is bounced to the login page
let r = await middleware({ request: new Request("https://t.example/app/"), env, next });
assert.equal(r.status, 302); assert.match(r.headers.get("location"), /^\/\?next=/);

// 2. email not on list, unverified email, wrong provider
r = await j(await waSend({ request: post("/api/wa-send", { idToken: await idToken({ email: "x@y.com" }), phone: "+919876543210" }), env }));
assert.equal(r.status, 403);
r = await j(await waSend({ request: post("/api/wa-send", { idToken: await idToken({ email_verified: false }), phone: "+919876543210" }), env }));
assert.equal(r.status, 403);
r = await j(await waSend({ request: post("/api/wa-send", { idToken: await idToken({}, "password"), phone: "+919876543210" }), env }));
assert.equal(r.status, 403);
r = await j(await waSend({ request: post("/api/wa-send", { idToken: await idToken({ aud: "other" }), phone: "+919876543210" }), env }));
assert.equal(r.status, 401);
assert.equal(waCalls, 0, "no WhatsApp message may be sent unless email checks pass");

// 3. bad phone format
r = await j(await waSend({ request: post("/api/wa-send", { idToken: await idToken(), phone: "98765" }), env }));
assert.equal(r.status, 400);

// 4. happy path with Microsoft (Outlook) sign-in
const tok = await idToken({}, "microsoft.com");
r = await j(await waSend({ request: post("/api/wa-send", { idToken: tok, phone: "+91 98765 43210" }), env }));
assert.equal(r.status, 200); assert.equal(waCalls, 1); assert.match(sentCode, /^\d{6}$/);
const challenge = r.challenge;

// 5. wrong code, then right code
const wrong = sentCode === "000000" ? "111111" : "000000";
r = await j(await waVerify({ request: post("/api/wa-verify", { idToken: tok, challenge, code: wrong }), env }));
assert.equal(r.status, 403);
const res = await waVerify({ request: post("/api/wa-verify", { idToken: tok, challenge, code: sentCode }), env });
assert.equal(res.status, 200);
const cookie = res.headers.get("set-cookie");
assert.match(cookie, /HttpOnly/); assert.match(cookie, /Secure/);

// 6. challenge cannot be reused by another email
r = await j(await waVerify({ request: post("/api/wa-verify", { idToken: await idToken({ email: "hasan@qualitypower.co.in" }), challenge, code: sentCode }), env }));
assert.equal(r.status, 403);

// 7. cookie opens /app; tampered cookie does not
const ck = cookie.split(";")[0];
r = await middleware({ request: new Request("https://t.example/app/", { headers: { cookie: ck } }), env, next });
assert.equal(r.status, 200); assert.equal(await r.text(), "SECRET PAGE");
r = await middleware({ request: new Request("https://t.example/app/", { headers: { cookie: ck.slice(0, -2) + "xx" } }), env, next });
assert.equal(r.status, 302);

// 8. expired code
const old = JSON.parse(new TextDecoder().decode(b64u.dec(challenge)));
old.x = Math.floor(Date.now() / 1000) - 5;
r = await j(await waVerify({ request: post("/api/wa-verify", { idToken: tok, challenge: jenc(old), code: sentCode }), env }));
assert.equal(r.status, 400);

// 9. WhatsApp not configured
r = await j(await waSend({ request: post("/api/wa-send", { idToken: tok, phone: "+919876543210" }), env: { SESSION_SECRET: env.SESSION_SECRET } }));
assert.equal(r.status, 503);


// 10. MurugappanAI voice: needs a session, keys only from env, text-only append-only log
import { onRequestPost as ask } from "../functions/api/ask.js";
import { onRequestPost as speak } from "../functions/api/speak.js";
const inserts = [];
const db = { prepare(sql) { return { bind(...a) { return { first: async () => ({ n: 0 }), run: async () => { inserts.push({ sql, a }); } }; } }; } };
const voiceEnv = { ...env, ELEVENLABS_API_KEY: "XI", ELEVENLABS_VOICE_ID: "v1", ANTHROPIC_API_KEY: "AK", DB: db };
const prev = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url).includes("elevenlabs.io/v1/speech-to-text")) {
    assert.equal(init.headers["xi-api-key"], "XI"); assert.equal(init.body.get("language_code"), "tam");
    return new Response(JSON.stringify({ text: "What is the reversal time?" }));
  }
  if (String(url).includes("elevenlabs.io/v1/text-to-speech")) return new Response("MP3", { status: 200 });
  if (String(url).includes("api.anthropic.com")) {
    assert.equal(init.headers["x-api-key"], "AK");
    const b = JSON.parse(init.body); assert.match(b.system, /Tamil/);
    return new Response(JSON.stringify({ content: [{ type: "text", text: "Varunesh ji will confirm." }], usage: { input_tokens: 90, output_tokens: 8 } }));
  }
  return prev(url, init);
};
const talk = (lang, bytes = 5000) => { const f = new FormData(); f.append("lang", lang); f.append("secs", "12"); f.append("audio", new Blob([new Uint8Array(bytes)], { type: "audio/webm" }), "t.webm"); return f; };
r = await ask({ request: new Request("https://t.example/api/ask", { method: "POST", body: talk("ta") }), env: voiceEnv });
assert.equal(r.status, 401, "no voice without session");
const hdr = { cookie: ck };
r = await j(await ask({ request: new Request("https://t.example/api/ask", { method: "POST", headers: hdr, body: talk("ta") }), env: voiceEnv }));
assert.equal(r.status, 200); assert.equal(r.answer, "Varunesh ji will confirm."); assert.equal(inserts.length, 1);
assert.ok(!inserts[0].a.includes("alliance@india4o.com"), "email is stored only as a hash");
r = await j(await ask({ request: new Request("https://t.example/api/ask", { method: "POST", headers: hdr, body: talk("ta", 10) }), env: voiceEnv }));
assert.equal(r.status, 400);
r = await j(await ask({ request: new Request("https://t.example/api/ask", { method: "POST", headers: hdr, body: talk("ta") }), env }));
assert.equal(r.status, 503);
const sp = await speak({ request: new Request("https://t.example/api/speak", { method: "POST", headers: hdr, body: JSON.stringify({ text: "hello" }) }), env: voiceEnv });
assert.equal(sp.status, 200); assert.equal(sp.headers.get("content-type"), "audio/mpeg");
globalThis.fetch = prev;

// 11. Gateway mode: with MAI_SITE_TOKEN set, voice and OTP go through the gateway and this site needs no provider keys
const gwCalls = [];
globalThis.fetch = async (url, init) => {
  const u = String(url); gwCalls.push(u);
  if (u.includes("securetoken@system")) return new Response(JSON.stringify({ keys: [jwk] }));
  if (u === "https://gw.example/v1/otp") { assert.equal(init.headers["x-site"], "veeral"); assert.match(init.headers.authorization, /^Bearer T0K$/); const b = JSON.parse(init.body); assert.match(b.code, /^\d{6}$/); return new Response("{}"); }
  if (u === "https://gw.example/v1/ask") { assert.match(init.headers["x-who"], /^[a-f0-9]{64}$/); return new Response(JSON.stringify({ ok: true, answer: "via gateway" })); }
  if (u === "https://gw.example/v1/speak") return new Response("MP3");
  throw new Error("direct provider call in gateway mode: " + u);
};
const gwEnv = { SESSION_SECRET: env.SESSION_SECRET, MAI_SITE_TOKEN: "T0K", MAI_GATEWAY_URL: "https://gw.example" };
r = await j(await waSend({ request: post("/api/wa-send", { idToken: await idToken({}, "google.com"), phone: "+919876543210" }), env: gwEnv }));
assert.equal(r.status, 200);
r = await j(await ask({ request: new Request("https://t.example/api/ask", { method: "POST", headers: hdr, body: talk("hi") }), env: gwEnv }));
assert.equal(r.status, 200); assert.equal(r.answer, "via gateway");
const sp2 = await speak({ request: new Request("https://t.example/api/speak", { method: "POST", headers: hdr, body: JSON.stringify({ text: "hello" }) }), env: gwEnv });
assert.equal(sp2.status, 200);

console.log("all portal checks passed");
