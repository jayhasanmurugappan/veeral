import { cookieHeader } from "../lib/util.js";

export async function onRequest() {
  return new Response(null, { status: 302, headers: { location: "/", "set-cookie": cookieHeader("", 0), "cache-control": "no-store" } });
}
