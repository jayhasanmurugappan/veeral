// Everything a visitor does is recorded in D1 table "events" for the admin page. City comes from Cloudflare and is only approximate.
export function clientInfo(request) {
  const cf = request.cf || {};
  return { ip: request.headers.get("cf-connecting-ip") || "", city: cf.city || "", region: cf.region || "", country: cf.country || "", ua: String(request.headers.get("user-agent") || "").slice(0, 160) };
}
export async function track(env, request, kind, o = {}) {
  if (!env.DB) return;
  try {
    const c = clientInfo(request);
    await env.DB.prepare("INSERT INTO events (ts,kind,email,phone,sid,ip,city,region,country,ua,units,extra) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(Date.now(), kind, o.email || null, o.phone || null, o.sid || null, c.ip, c.city, c.region, c.country, c.ua, o.units == null ? null : o.units, o.extra || null).run();
  } catch { console.log("track failed", kind); }
}
export function claimedEmail(idToken) {
  try { const p = JSON.parse(atob(String(idToken).split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); return String(p.email || "").slice(0, 120); } catch { return ""; }
}
