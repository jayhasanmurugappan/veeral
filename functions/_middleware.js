import { readSession } from "./lib/util.js";

// Everything under /app needs a session that has passed BOTH email and WhatsApp verification.
export async function onRequest(context) {
  const url = new URL(context.request.url);
  const p = url.pathname;
  if (p === "/app" || p.startsWith("/app/")) {
    let session = null;
    try { session = await readSession(context.env, context.request); } catch { session = null; }
    if (!session) {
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
