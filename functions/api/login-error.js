import { json } from "../lib/util.js";
import { track } from "../lib/track.js";

// Records a failed Google/Microsoft sign-in (provider + error text only) so the cause shows in Admin.
export async function onRequestPost({ request, env }) {
  try {
    const b = await request.json().catch(() => ({}));
    const m = String(b.m || "").replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]").slice(0, 400);
    await track(env, request, "login_error", { units: 1, extra: String(b.p || "").slice(0, 20) + " " + m });
  } catch { /* best effort */ }
  return json({ ok: true });
}
