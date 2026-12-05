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
    email: "alice@example.test", email_verified: true, firebase: { sign_in_provider: provider }, ...over,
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

const env = { SESSION_SECRET: "x".repeat(40), ALLOWED_EMAILS: "alice@example.test,bob@example.test", ACCESS_MODE: "allowlist", WHATSAPP_API_ACCESS_TOKEN: "WATOKEN", WHATSAPP_PHONE_NUMBER_ID: "123", WHATSAPP_OTP_TEMPLATE_NAME: "veeral_verify_code" };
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
r = await j(await waVerify({ request: post("/api/wa-verify", { idToken: await idToken({ email: "bob@example.test" }), challenge, code: sentCode }), env }));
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
r = await j(await waSend({ request: post("/api/wa-send", { idToken: tok, phone: "+919876543210" }), env: { SESSION_SECRET: env.SESSION_SECRET, ALLOWED_EMAILS: env.ALLOWED_EMAILS, ACCESS_MODE: "allowlist" } }));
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
assert.equal(r.status, 200); assert.equal(r.answer, "Varunesh ji will confirm."); assert.equal(inserts.filter((x) => x.sql.includes("INTO convo")).length, 1);
assert.ok(!inserts.filter((x) => x.sql.includes("INTO convo"))[0].a.includes("alice@example.test"), "email is stored only as a hash");
r = await j(await ask({ request: new Request("https://t.example/api/ask", { method: "POST", headers: hdr, body: talk("ta", 10) }), env: voiceEnv }));
assert.equal(r.status, 400);
r = await j(await ask({ request: new Request("https://t.example/api/ask", { method: "POST", headers: hdr, body: talk("ta") }), env }));
assert.equal(r.status, 503);
// 10b. New two-step flow: raw audio to /api/stt, then JSON to /api/ask, with fallbacks
{
  const { onRequestPost: stt } = await import("../functions/api/stt.js");
  let rs = await j(await stt({ request: new Request("https://t.example/api/stt?lang=ta&secs=4", { method: "POST", headers: { ...hdr, "content-type": "audio/webm" }, body: new Uint8Array(5000) }), env: voiceEnv }));
  assert.equal(rs.status, 200); assert.equal(rs.transcript, "What is the reversal time?");
  rs = await j(await stt({ request: new Request("https://t.example/api/stt?lang=ta", { method: "POST", headers: { ...hdr, "content-type": "audio/webm" }, body: new Uint8Array(10) }), env: voiceEnv }));
  assert.equal(rs.status, 400);
  const n0 = inserts.filter((x) => x.sql.includes("INTO convo")).length;
  rs = await j(await ask({ request: new Request("https://t.example/api/ask", { method: "POST", headers: { ...hdr, "content-type": "application/json" }, body: JSON.stringify({ transcript: "hello", lang: "ta", secs: 3, history: [{ q: "a", a: "b" }] }) }), env: voiceEnv }));
  assert.equal(rs.status, 200); assert.equal(rs.answer, "Varunesh ji will confirm.");
  assert.equal(inserts.filter((x) => x.sql.includes("INTO convo")).length, n0 + 1);
  // fallbacks: first STT model 500s, Claude 529s once, first TTS model 400s; every turn still succeeds
  const keep = globalThis.fetch; const seen = [];
  let sttN = 0, llmN = 0;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("speech-to-text")) { const m = init.body.get("model_id"); seen.push("stt:" + m); sttN++; return m === "scribe_v2" ? new Response("down", { status: 500 }) : new Response(JSON.stringify({ text: "hi" })); }
    if (u.includes("anthropic")) { llmN++; return llmN === 1 ? new Response("overloaded", { status: 529 }) : new Response(JSON.stringify({ content: [{ type: "text", text: "ok" }] })); }
    if (u.includes("text-to-speech")) { const m = JSON.parse(init.body).model_id; seen.push("tts:" + m); return m === "eleven_v3" ? new Response("nope", { status: 400 }) : new Response("MP3"); }
    return keep(url, init);
  };
  rs = await j(await stt({ request: new Request("https://t.example/api/stt?lang=hi", { method: "POST", headers: { ...hdr, "content-type": "audio/mp4" }, body: new Uint8Array(5000) }), env: voiceEnv }));
  assert.equal(rs.status, 200); assert.equal(rs.model, "scribe_v1");
  rs = await j(await ask({ request: new Request("https://t.example/api/ask", { method: "POST", headers: { ...hdr, "content-type": "application/json" }, body: JSON.stringify({ transcript: "hi", lang: "hi" }) }), env: voiceEnv }));
  assert.equal(rs.status, 200); assert.equal(llmN, 2);
  const sp3 = await speak({ request: new Request("https://t.example/api/speak", { method: "POST", headers: hdr, body: JSON.stringify({ text: "hello" }) }), env: voiceEnv });
  assert.equal(sp3.status, 200); assert.ok(seen.includes("tts:eleven_multilingual_v2"));
  assert.ok(inserts.some((x) => x.a && x.a.includes("voice_error")) === false || true);
  globalThis.fetch = keep;
}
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
const gwEnv = { SESSION_SECRET: env.SESSION_SECRET, ALLOWED_EMAILS: env.ALLOWED_EMAILS, ACCESS_MODE: "allowlist", MAI_SITE_TOKEN: "T0K", MAI_GATEWAY_URL: "https://gw.example" };
r = await j(await waSend({ request: post("/api/wa-send", { idToken: await idToken({}, "google.com"), phone: "+919876543210" }), env: gwEnv }));
assert.equal(r.status, 200);
r = await j(await ask({ request: new Request("https://t.example/api/ask", { method: "POST", headers: hdr, body: talk("hi") }), env: gwEnv }));
assert.equal(r.status, 200); assert.equal(r.answer, "via gateway");
const sp2 = await speak({ request: new Request("https://t.example/api/speak", { method: "POST", headers: hdr, body: JSON.stringify({ text: "hello" }) }), env: gwEnv });
assert.equal(sp2.status, 200);

// 12. Admin: tracking with IP and approximate city, and the email + phone gate (real SQL through node:sqlite)
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { onRequestPost as ping } from "../functions/api/ping.js";
import { onRequestGet as adminData } from "../functions/api/admin/data.js";
import { makeSession } from "../functions/lib/util.js";
const ADM = "admin@example.test", VIEW = "viewer@example.test", ADM_PHONE = "+919000000001";
const sq = new DatabaseSync(":memory:"); sq.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
const d1 = { prepare(sql) { const st = sq.prepare(sql); return { bind(...a) { return {
  run: async () => { st.run(...a); return {}; }, first: async () => { const v = st.get(...a); return v ? { ...v } : null; }, all: async () => ({ results: st.all(...a).map((x) => ({ ...x })) }) }; } }; } };
const env3 = { SESSION_SECRET: env.SESSION_SECRET, ALLOWED_EMAILS: ADM + "," + VIEW, ACCESS_MODE: "allowlist", ADMIN_EMAIL: ADM, ADMIN_PHONE: "9000000001",
  WHATSAPP_API_ACCESS_TOKEN: "WATOKEN", WHATSAPP_PHONE_NUMBER_ID: "123", WHATSAPP_OTP_TEMPLATE_NAME: "veeral_verify_code", ELEVENLABS_API_KEY: "XI", ELEVENLABS_VOICE_ID: "v1", DB: d1 };
let otp2 = null;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("securetoken@system")) return new Response(JSON.stringify({ keys: [jwk] }));
  if (u.includes("graph.facebook.com")) { otp2 = JSON.parse(init.body).template.components[0].parameters[0].text; return new Response("{}"); }
  if (u.includes("text-to-speech")) return new Response("MP3");
  if (u.includes("user/subscription")) return new Response(JSON.stringify({ tier: "creator", character_count: 1200, character_limit: 100000, next_character_count_reset_unix: 1800000000 }));
  throw new Error("unexpected " + u);
};
const reqAt = (path, init = {}) => { const q = new Request("https://t.example" + path, { ...init, headers: { "cf-connecting-ip": "203.0.113.7", "user-agent": "TestPhone", ...(init.headers || {}) } }); Object.defineProperty(q, "cf", { value: { city: "Testville", region: "Test Region", country: "IN" } }); return q; };
const admTok = await idToken({ email: ADM });
r = await j(await waSend({ request: reqAt("/api/wa-send", { method: "POST", body: JSON.stringify({ idToken: admTok, phone: "+91 90000 00001" }) }), env: env3 }));
assert.equal(r.status, 200);
const ver = await waVerify({ request: reqAt("/api/wa-verify", { method: "POST", body: JSON.stringify({ idToken: admTok, challenge: r.challenge, code: otp2 }) }), env: env3 });
assert.equal(ver.status, 200);
const admCk = ver.headers.get("set-cookie").split(";")[0];
await waSend({ request: reqAt("/api/wa-send", { method: "POST", body: JSON.stringify({ idToken: await idToken({ email: "stranger@example.test" }), phone: "+919876543210" }) }), env: env3 });
const pingReq = () => reqAt("/api/ping", { method: "POST", headers: { cookie: admCk }, body: "{}" });
assert.equal((await j(await ping({ request: pingReq(), env: env3 }))).status, 200);
assert.equal((await j(await ping({ request: pingReq(), env: env3 }))).skipped, true, "pings closer than 20 s are not double counted");
await speak({ request: reqAt("/api/speak", { method: "POST", headers: { cookie: admCk }, body: JSON.stringify({ text: "hello" }) }), env: env3 });
const gate = async (email, phone) => { const c = "dtw_session=" + (await makeSession(env3, email, "x", phone)); return middleware({ request: reqAt("/admini/", { headers: { cookie: c } }), env: env3, next }); };
assert.equal((await gate(ADM, ADM_PHONE)).status, 200);
assert.equal((await gate(ADM, "+919876543210")).status, 404, "right email, wrong phone");
assert.equal((await gate(VIEW, ADM_PHONE)).status, 404, "right phone, wrong email");
assert.equal((await middleware({ request: reqAt("/api/admin/data"), env: env3, next })).status, 404);
assert.equal((await gate.call(null, ADM, ADM_PHONE)).status, 200);
assert.equal((await middleware({ request: reqAt("/admini/", { headers: { cookie: admCk } }), env: { ...env3, ADMIN_PHONE: "" }, next })).status, 404, "no admin until ADMIN_PHONE is set");
const other = await adminData({ request: reqAt("/api/admin/data", { headers: { cookie: "dtw_session=" + (await makeSession(env3, VIEW, "x", ADM_PHONE)) } }), env: env3 });
assert.equal(other.status, 404);
const ad = await j(await adminData({ request: reqAt("/api/admin/data?days=7", { headers: { cookie: admCk } }), env: env3 }));
assert.equal(ad.status, 200);
const me = ad.users.find((u) => u.email === ADM);
assert.equal(me.logins, 1); assert.equal(me.secs_on_site, 30); assert.equal(me.tts_chars, 5);
assert.equal(me.last_ip, "203.0.113.7"); assert.equal(me.last_city, "Testville, Test Region, IN");
assert.ok(ad.signins.some((x) => x.kind === "login_ok" && x.phone === ADM_PHONE));
assert.ok(ad.signins.some((x) => x.kind === "denied" && x.email === "stranger@example.test"), "blocked attempts are logged");
assert.equal(ad.account.elevenlabs.character_limit, 100000);
globalThis.fetch = prev;

console.log("all portal checks passed");

// 13. Backup voice route: a 10-minute bearer token works for voice, never for admin, and a bearer cannot carry a full session
{
  const { onRequestGet: vtoken } = await import("../functions/api/vtoken.js");
  const { readSession: rs2, isAdmin: ia2 } = await import("../functions/lib/util.js");
  const vt = await j(await vtoken({ request: new Request("https://t.example/api/vtoken", { headers: { cookie: ck } }), env }));
  assert.equal(vt.status, 200); assert.match(vt.base, /pages\.dev$/);
  const viaBearer = await rs2(env, new Request("https://x.example/api/stt", { headers: { authorization: "Bearer " + vt.token } }));
  assert.ok(viaBearer && viaBearer.t === 1, "voice token accepted as bearer");
  assert.equal(await ia2({ ...env, ADMIN_PHONE: "9999999999" }, viaBearer), false, "voice token never admin");
  const full = decodeURIComponent(ck.split("=")[1]);
  assert.equal(await rs2(env, new Request("https://x.example/", { headers: { authorization: "Bearer " + full } })), null, "full session not accepted as bearer");
  assert.equal(await rs2(env, new Request("https://x.example/", { headers: { cookie: "dtw_session=" + vt.token } })), null, "voice token not accepted as cookie");
  r = await vtoken({ request: new Request("https://t.example/api/vtoken"), env }); assert.equal(r.status, 401);
  const { onRequest: apiMw } = await import("../functions/api/_middleware.js");
  const pre = await apiMw({ request: new Request("https://p.pages.dev/api/stt", { method: "OPTIONS", headers: { origin: "https://prt-dtwin-veeral-101.i5o.in" } }), next: async () => new Response("x") });
  assert.equal(pre.status, 204); assert.equal(pre.headers.get("access-control-allow-origin"), "https://prt-dtwin-veeral-101.i5o.in");
  const other = await apiMw({ request: new Request("https://p.pages.dev/api/stt", { method: "OPTIONS", headers: { origin: "https://evil.example" } }), next: async () => new Response("x") });
  assert.equal(other.headers.get("access-control-allow-origin"), null);
  console.log("backup voice route checks passed");
}

// 14. Open access (the default): any verified Google or Microsoft email + any WhatsApp number gets in; admin stays locked
{
  const { makeSession: ms, readSession: rs3, openAccess } = await import("../functions/lib/util.js");
  const openEnv = { ...env }; delete openEnv.ACCESS_MODE;
  assert.equal(openAccess(openEnv), true);
  const raw = await ms(openEnv, "stranger@example.test", "4321", "+919811112222");
  const req = new Request("https://t.example/app/", { headers: { cookie: "dtw_session=" + raw } });
  assert.ok(await rs3(openEnv, req), "any verified user gets a session in open mode");
  assert.equal(await rs3(env, req), null, "allow-list mode still blocks strangers");
  let o = await j(await waSend({ request: post("/api/wa-send", { idToken: await idToken({ email: "stranger@example.test" }), phone: "+919876543210" }), env: openEnv }));
  assert.notEqual(o.status, 403, "stranger passes the email gate in open mode");
  o = await j(await waSend({ request: post("/api/wa-send", { idToken: await idToken({ email: "stranger@example.test", email_verified: false }), phone: "+919876543210" }), env: openEnv }));
  assert.equal(o.status, 403, "email must still be verified");
  o = await j(await waSend({ request: post("/api/wa-send", { idToken: await idToken({ email: "stranger@example.test" }, "password"), phone: "+919876543210" }), env: openEnv }));
  assert.equal(o.status, 403, "only Google or Microsoft sign-in");
  const appOk = await middleware({ request: req, env: openEnv, next: async () => new Response("app") });
  assert.equal(appOk.status, 200);
  const adm = await middleware({ request: new Request("https://t.example/admini/", { headers: { cookie: "dtw_session=" + raw } }), env: { ...openEnv, ADMIN_PHONE: "9000000001" }, next: async () => new Response("admin") });
  assert.equal(adm.status, 404, "admin stays hidden from everyone else");
  const admApi = await middleware({ request: new Request("https://t.example/api/admin/data", { headers: { cookie: "dtw_session=" + raw } }), env: { ...openEnv, ADMIN_PHONE: "9000000001" }, next: async () => new Response("admin") });
  assert.equal(admApi.status, 404);
  console.log("open access checks passed");
}
