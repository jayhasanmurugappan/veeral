// Live check of the voice chain after each deploy. Prints only status codes, timings and short texts (no keys, no emails).
import { makeSession, allowedEmails } from "../functions/lib/util.js";
const base = process.argv[2]; const mode = process.argv[3] || "";
import { readFileSync } from "node:fs";
const env = { SESSION_SECRET: process.env.SESSION_SECRET, ALLOWED_EMAILS: process.env.ALLOWED_EMAILS || "" };
const email = process.env.ADMIN_EMAIL && allowedEmails(env).includes(process.env.ADMIN_EMAIL.toLowerCase()) ? process.env.ADMIN_EMAIL.toLowerCase() : allowedEmails(env)[0];
const cookie = "dtw_session=" + (await makeSession(env, email, "0000", ""));
const note = (m) => console.log("::notice title=voice smoke " + (mode || "pages.dev") + "::" + String(m).replace(/\r?\n/g, " ").slice(0, 900));
async function hit(name, path, init) {
  const t = Date.now();
  let r;
  try { r = await fetch(base + path, { ...init, headers: { cookie, ...(init.headers || {}) } }); }
  catch (e) { note(`${name}: network ${e.message}`); return null; }
  const ct = r.headers.get("content-type") || "";
  const ray = r.headers.get("cf-ray") || "";
  let body = null, txt = "";
  if (ct.includes("audio")) { body = await r.arrayBuffer(); txt = body.byteLength + " audio bytes"; }
  else { txt = await r.text(); try { body = JSON.parse(txt); } catch { body = null; } }
  note(`${name}: HTTP ${r.status} ${ct.split(";")[0]} ${Date.now() - t}ms ray=${ray} :: ${txt.slice(0, 400)}`);
  return { r, body };
}
if (mode.startsWith("file:")) {
  const f = mode.slice(5), t = f.endsWith("mp4") ? "audio/mp4" : "audio/webm;codecs=opus";
  await hit("stt-" + f.split(".").pop(), "/api/stt?lang=ta&secs=3", { method: "POST", headers: { "content-type": t }, body: readFileSync(f) });
  process.exit(0);
}
const sp = await hit("speak", "/api/speak", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "What is the polarity reversal time of the rectifier?" }) });
let audio = sp && sp.body instanceof ArrayBuffer ? sp.body : null;
if (audio) {
  const st = await hit("stt", "/api/stt?lang=en&secs=3", { method: "POST", headers: { "content-type": "audio/mpeg" }, body: audio });
  const q = st && st.body && st.body.transcript ? st.body.transcript : "What is the polarity reversal time?";
  await hit("ask", "/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ transcript: q, lang: "en", secs: 3 }) });
} else {
  await hit("ask-only", "/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ transcript: "What is the polarity reversal time?", lang: "en", secs: 3 }) });
  await hit("stt-silence", "/api/stt?lang=en&secs=2", { method: "POST", headers: { "content-type": "audio/webm" }, body: new Uint8Array(4000) });
}
