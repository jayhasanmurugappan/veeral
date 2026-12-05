import { fail, httpError, isAdmin, json, readSession } from "../../lib/util.js";
import { track } from "../../lib/track.js";
import { gwHeaders, gwOn, gwUrl } from "../../lib/gw.js";

// Admin only (Jay's Gmail + WhatsApp number). Returns users, sign-in log, and usage with IP and approximate city.
export async function onRequestGet({ request, env }) {
  try {
    const s = await readSession(env, request).catch(() => null);
    if (!(await isAdmin(env, s))) throw httpError(404, "Not found");
    if (!env.DB) throw httpError(503, "Database is not connected.");
    const days = Math.min(365, Math.max(1, parseInt(new URL(request.url).searchParams.get("days") || "30", 10) || 30));
    const since = Date.now() - days * 86400e3;
    const all = async (sql, ...a) => (await env.DB.prepare(sql).bind(...a).all()).results || [];
    const users = await all(`SELECT email,
        SUM(kind='login_ok') AS logins, SUM(kind='code_wrong') AS wrong_codes,
        SUM(CASE WHEN kind='ping' THEN units ELSE 0 END) AS secs_on_site,
        SUM(kind='stt_secs') AS questions, SUM(CASE WHEN kind='stt_secs' THEN units ELSE 0 END) AS stt_secs,
        SUM(CASE WHEN kind='tts_chars' THEN units ELSE 0 END) AS tts_chars,
        SUM(CASE WHEN kind='llm_tokens' THEN units ELSE 0 END) AS tokens,
        MIN(ts) AS first_seen, MAX(ts) AS last_seen, COUNT(DISTINCT ip) AS ips,
        (SELECT ip FROM events e2 WHERE e2.email = events.email AND e2.ip <> '' ORDER BY ts DESC LIMIT 1) AS last_ip,
        (SELECT TRIM(e3.city || ', ' || e3.region || ', ' || e3.country, ', ') FROM events e3 WHERE e3.email = events.email AND e3.country <> '' ORDER BY ts DESC LIMIT 1) AS last_city
      FROM events WHERE email IS NOT NULL AND ts > ? GROUP BY email ORDER BY last_seen DESC`, since);
    const signins = await all(`SELECT ts, kind, email, phone, ip, city, region, country, ua, extra FROM events
      WHERE kind IN ('login_ok','code_wrong','otp_sent','denied') AND ts > ? ORDER BY ts DESC LIMIT 400`, since);
    const usage = await all(`SELECT ts, kind, email, ip, city, country, units, extra FROM events
      WHERE kind IN ('stt_secs','tts_chars','llm_tokens','voice_error','client_error','login_error','screenshot','video') AND ts > ? ORDER BY ts DESC LIMIT 400`, since);
    const totals = (await all(`SELECT SUM(kind='login_ok') AS logins, SUM(kind='denied') AS denied, SUM(CASE WHEN kind='ping' THEN units ELSE 0 END) AS secs_on_site,
        SUM(kind='stt_secs') AS questions, SUM(CASE WHEN kind='stt_secs' THEN units ELSE 0 END) AS stt_secs,
        SUM(CASE WHEN kind='tts_chars' THEN units ELSE 0 END) AS tts_chars, SUM(CASE WHEN kind='llm_tokens' THEN units ELSE 0 END) AS tokens
      FROM events WHERE ts > ?`, since))[0] || {};
    // Account-level ElevenLabs balance (live), straight from ElevenLabs or through the gateway.
    let account = null;
    try {
      if (gwOn(env)) { const r = await fetch(gwUrl(env, "/v1/account"), { headers: gwHeaders(env), signal: AbortSignal.timeout(8000) }); if (r.ok) account = await r.json(); }
      else if (env.ELEVENLABS_API_KEY) {
        const r = await fetch("https://api.elevenlabs.io/v1/user/subscription", { headers: { "xi-api-key": env.ELEVENLABS_API_KEY }, signal: AbortSignal.timeout(8000) });
        if (r.ok) { const j = await r.json(); account = { elevenlabs: { tier: j.tier, character_count: j.character_count, character_limit: j.character_limit, next_reset: j.next_character_count_reset_unix } }; }
      }
    } catch { account = null; }
    await track(env, request, "admin_view", { email: s.e, sid: s.i || s.e });
    return json({ ok: true, days, generated: Date.now(), totals, users, signins, usage, account });
  } catch (e) { return fail(e); }
}
