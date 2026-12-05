import { fail, json, readSession } from "../lib/util.js";
import { track } from "../lib/track.js";

// Time on site: the page pings every 30 s while it is visible. A ping counts 30 s, at most one per 20 s per session.
export async function onRequestPost({ request, env }) {
  try {
    const s = await readSession(env, request).catch(() => null);
    if (!s) return json({ ok: false }, 401);
    const b = await request.json().catch(() => ({}));
    const sid = s.i || s.e;
    if (b.capture === "screenshot" || b.capture === "video") { await track(env, request, b.capture, { email: s.e, sid, units: 1 }); return json({ ok: true }); }
    if (b.capture === "client_error") { await track(env, request, "client_error", { email: s.e, sid, units: 1, extra: String(b.detail || "").slice(0, 300) }); return json({ ok: true }); }
    if (b.start) { await track(env, request, "pageview", { email: s.e, sid, units: 0 }); return json({ ok: true }); }
    if (env.DB) {
      const last = await env.DB.prepare("SELECT MAX(ts) AS t FROM events WHERE kind = 'ping' AND sid = ?").bind(sid).first();
      if (last && last.t && Date.now() - last.t < 20000) return json({ ok: true, skipped: true });
    }
    await track(env, request, "ping", { email: s.e, sid, units: 30 });
    return json({ ok: true });
  } catch (e) { return fail(e); }
}
