// MurugappanAI gateway (api.murugappaai.com). When MAI_SITE_TOKEN is set, voice and WhatsApp go through it, so this site holds no Anthropic, ElevenLabs or WhatsApp keys.
export const SITE = "veeral";
export const gwOn = (env) => Boolean(env.MAI_SITE_TOKEN);
export const gwUrl = (env, path) => String(env.MAI_GATEWAY_URL || "https://api.murugappaai.com").replace(/\/$/, "") + path;
export const gwHeaders = (env, extra = {}) => ({ "x-site": SITE, authorization: "Bearer " + env.MAI_SITE_TOKEN, ...extra });
