// Shared helpers for the Pages Functions (Cloudflare Workers runtime, WebCrypto only).
const enc = new TextEncoder();
const dec = new TextDecoder();

export const DEFAULT_ALLOWED = "alliance@india4o.com,hasan@qualitypower.co.in,jayhasanmurugappan@gmail.com";
export const SESSION_COOKIE = "dtw_session";
export const SESSION_SECONDS = 12 * 3600;
export const OTP_SECONDS = 10 * 60;

export const b64u = {
  enc(buf) {
    const b = new Uint8Array(buf);
    let s = "";
    for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  },
  dec(str) {
    str = String(str).replace(/-/g, "+").replace(/_/g, "/");
    while (str.length % 4) str += "=";
    const s = atob(str);
    const b = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
    return b;
  },
};
export const jenc = (o) => b64u.enc(enc.encode(JSON.stringify(o)));
export const jdec = (s) => JSON.parse(dec.decode(b64u.dec(s)));

export function secret(env) {
  if (!env.SESSION_SECRET || String(env.SESSION_SECRET).length < 24) {
    const e = new Error("Server is not configured (SESSION_SECRET missing).");
    e.status = 503;
    throw e;
  }
  return env.SESSION_SECRET;
}

async function hkey(s) {
  return crypto.subtle.importKey("raw", enc.encode(s), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}
export async function hmac(s, msg) {
  return b64u.enc(await crypto.subtle.sign("HMAC", await hkey(s), enc.encode(msg)));
}
export function safeEq(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export function json(o, status = 200, headers = {}) {
  return new Response(JSON.stringify(o), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
}
export function fail(e) {
  return json({ ok: false, error: e && e.message ? e.message : "Request failed" }, (e && e.status) || 400);
}
export function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

/** Open access (default): any verified Gmail or Microsoft/Outlook account plus any verified WhatsApp number may enter.
 *  Set ACCESS_MODE=allowlist to go back to the ALLOWED_EMAILS list. Admin stays Jay's Gmail + his number only. */
export function openAccess(env) {
  return String(env.ACCESS_MODE || "open").trim().toLowerCase() !== "allowlist";
}
export function emailAllowed(env, email) {
  return openAccess(env) || allowedEmails(env).includes(String(email).toLowerCase());
}
export function allowedEmails(env) {
  return String(env.ALLOWED_EMAILS || DEFAULT_ALLOWED)
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/* ---- Firebase ID token verification (RS256 against Google's public keys) ---- */
const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
let jwksCache = { t: 0, keys: null };
async function getJwks() {
  if (jwksCache.keys && Date.now() - jwksCache.t < 3600e3) return jwksCache.keys;
  const r = await fetch(JWKS_URL);
  if (!r.ok) throw httpError(502, "Could not load Google signing keys.");
  const j = await r.json();
  jwksCache = { t: Date.now(), keys: j.keys };
  return j.keys;
}

export async function verifyFirebaseToken(env, token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw httpError(401, "Sign in again (bad token).");
  let h, p;
  try { h = jdec(parts[0]); p = jdec(parts[1]); } catch { throw httpError(401, "Sign in again (bad token)."); }
  if (h.alg !== "RS256") throw httpError(401, "Sign in again (bad token).");
  const jwk = (await getJwks()).find((k) => k.kid === h.kid);
  if (!jwk) throw httpError(401, "Sign in again (unknown key).");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64u.dec(parts[2]), enc.encode(parts[0] + "." + parts[1]));
  if (!ok) throw httpError(401, "Sign in again (bad signature).");
  const pid = env.FIREBASE_PROJECT_ID || "murugappan190";
  const now = Date.now() / 1000;
  if (p.aud !== pid || p.iss !== "https://securetoken.google.com/" + pid) throw httpError(401, "Token is for another project.");
  if (!p.exp || p.exp < now || (p.iat && p.iat > now + 300)) throw httpError(401, "Sign-in expired. Sign in again.");
  const provider = p.firebase && p.firebase.sign_in_provider;
  if (provider !== "google.com" && provider !== "microsoft.com") throw httpError(403, "Use Google (Gmail) or Microsoft (Outlook).");
  const email = String(p.email || "").toLowerCase();
  if (!email) throw httpError(403, "Your account has no email address.");
  if (p.email_verified !== true) throw httpError(403, "The provider has not confirmed this email address. Try the other sign-in option.");
  if (!emailAllowed(env, email)) throw httpError(403, "This email is not on the access list.");
  return { email, provider, uid: p.sub };
}

/* ---- session cookie ---- */
export async function phoneHash(env, phone) { return (await hmac(secret(env), "ph|" + phone)).slice(0, 24); }
export function adminPhone(raw) {
  const d = String(raw || "").replace(/\D/g, "");
  return d.length === 10 ? "+91" + d : d ? "+" + d : "";
}
/** Admin = Jay's Gmail AND his WhatsApp number, both verified in the same sign-in. ADMIN_PHONE is a GitHub secret (the repo is public). */
export async function isAdmin(env, s) {
  if (!s || s.t || !env.ADMIN_PHONE) return false;
  if (String(s.e).toLowerCase() !== String(env.ADMIN_EMAIL || "jayhasanmurugappan@gmail.com").trim().toLowerCase()) return false;
  return Boolean(s.h) && safeEq(s.h, await phoneHash(env, adminPhone(env.ADMIN_PHONE)));
}
export async function makeSession(env, email, phoneTail, phone) {
  const i = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const payload = jenc({ e: email, p: phoneTail, h: phone ? await phoneHash(env, phone) : "", i, x: Math.floor(Date.now() / 1000) + SESSION_SECONDS });
  return payload + "." + (await hmac(secret(env), "sess|" + payload));
}
/** Short-lived (10 min) voice token, used only when the custom domain blocks a voice call and the page retries on pages.dev. */
export async function makeVoiceToken(env, s) {
  const payload = jenc({ e: s.e, p: s.p, h: s.h, i: s.i, t: 1, x: Math.floor(Date.now() / 1000) + 600 });
  return payload + "." + (await hmac(secret(env), "sess|" + payload));
}
export async function readSession(env, request) {
  let raw = getCookie(request, SESSION_COOKIE);
  let viaToken = false;
  if (!raw) {
    const a = request.headers.get("authorization") || "";
    if (a.startsWith("Bearer ")) { raw = a.slice(7).trim(); viaToken = true; }
  }
  if (!raw) return null;
  const [payload, sig] = raw.split(".");
  if (!payload || !sig) return null;
  const good = await hmac(secret(env), "sess|" + payload);
  if (!safeEq(sig, good)) return null;
  let o;
  try { o = jdec(payload); } catch { return null; }
  if (!o.x || o.x < Date.now() / 1000) return null;
  if (!emailAllowed(env, o.e)) return null;
  if (viaToken && !o.t) return null; // a bearer header only accepts short-lived voice tokens
  if (!viaToken && o.t) return null;
  return o;
}
export function getCookie(request, name) {
  const c = request.headers.get("cookie") || "";
  for (const part of c.split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i) === name) return part.slice(i + 1);
  }
  return "";
}
export function cookieHeader(value, maxAge) {
  return `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

export function normalizePhone(raw) {
  const s = String(raw || "").replace(/[\s\-().]/g, "");
  if (!/^\+[1-9]\d{9,14}$/.test(s)) throw httpError(400, "Enter the number with country code, for example +919876543210.");
  return s;
}

export async function sha256hex(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
