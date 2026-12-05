import { isAdmin, readSession } from "./lib/util.js";

// /app needs a session that passed BOTH email and WhatsApp verification. /admini (the admin page) and /api/admin additionally need Jay's Gmail + his WhatsApp number.
export async function onRequest(context) {
  const url = new URL(context.request.url);
  const p = url.pathname;
  const isApp = p === "/app" || p.startsWith("/app/");
  const isAdm = p === "/admini" || p.startsWith("/admini/") || p.startsWith("/api/admin");
  if (isApp || isAdm) {
    let session = null;
    try { session = await readSession(context.env, context.request); } catch { session = null; }
    if (isAdm) {
      if (!(await isAdmin(context.env, session))) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
    } else if (!session) {
      return new Response(null, { status: 302, headers: { location: "/?next=" + encodeURIComponent(p), "cache-control": "no-store" } });
    }
    const res = await context.next();
    const out = new Response(res.body, res);
    out.headers.set("cache-control", "private, no-store");
    out.headers.set("x-robots-tag", "noindex, nofollow, noarchive, noai, noimageai");
    return out;
  }
  return context.next();
}
