#!/usr/bin/env bash
# Read-only look at the i5o.in zone settings that can sit in front of this site. Prints names and modes only.
API=https://api.cloudflare.com/client/v4; H=(-H "Authorization: Bearer $CLOUDFLARE_API_TOKEN")
zid=$(curl -sS "$API/zones?name=$ZONE" "${H[@]}" | jq -r '.result[0].id // empty')
n(){ echo "::notice title=zone::$1"; }
n "workers routes: $(curl -sS "$API/zones/$zid/workers/routes" "${H[@]}" | jq -c '[.result[]? | {pattern, script}]' 2>/dev/null | head -c 700) ok=$(curl -sS "$API/zones/$zid/workers/routes" "${H[@]}" | jq -c '.success,.errors' | tr '\n' ' ')"
for s in security_level browser_check challenge_ttl rocket_loader http2 0rtt; do n "$s: $(curl -sS "$API/zones/$zid/settings/$s" "${H[@]}" | jq -c '.result.value // .errors' )"; done
n "bot management: $(curl -sS "$API/zones/$zid/bot_management" "${H[@]}" | jq -c '.result // .errors' | head -c 400)"
for ph in http_request_firewall_custom http_request_dynamic_redirect http_ratelimit http_request_late_transform http_request_transform http_request_origin; do
  n "$ph: $(curl -sS "$API/zones/$zid/rulesets/phases/$ph/entrypoint" "${H[@]}" | jq -c '[.result.rules[]? | {action, expression: (.expression|.[0:160]), enabled}] // .errors' | head -c 700)"
done
