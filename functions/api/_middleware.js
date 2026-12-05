// CORS only for the three voice calls, only from the site's own custom domain (used by the backup route on pages.dev).
const ORIGIN = "https://prt-dtwin-veeral-101.i5o.in";
const VOICE = /^\/api\/(stt|ask|speak)$/;
export async function onRequest(ctx) {
  const p = new URL(ctx.request.url).pathname;
  if (!VOICE.test(p) || ctx.request.headers.get("origin") !== ORIGIN) return ctx.next();
  const cors = { "access-control-allow-origin": ORIGIN, "access-control-allow-headers": "content-type, authorization", "access-control-allow-methods": "POST, OPTIONS", "access-control-max-age": "600", vary: "origin" };
  if (ctx.request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const r = await ctx.next();
  const out = new Response(r.body, r);
  for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
  return out;
}
