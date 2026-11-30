// SnapSplit reader — a tiny Cloudflare Worker (a small program that runs on Cloudflare's servers).
// The app sends one bill photo; this Worker asks Google's Gemini AI (artificial intelligence)
// to read it and sends back only the items, prices, tax, tip and total.
// The Gemini key lives ONLY here, as a Worker secret named GEMINI_API_KEY. It never ships in the app.
// The photo is not stored anywhere: it is passed to Gemini and then dropped.
import { READER_PROMPT } from "./prompt.js";

const MAX_BYTES = 2 * 1024 * 1024;      // 2 MB
const PER_MINUTE = 10;                   // requests per device per minute
const hits = new Map();                  // deviceId -> [timestamps]  (best effort: per Worker copy, resets when Cloudflare restarts it)

function cors(env, extra) {
  return Object.assign({
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Device-Id",
    "Content-Type": "application/json; charset=utf-8"
  }, extra || {});
}
const reply = (env, status, obj) => new Response(JSON.stringify(obj), { status, headers: cors(env) });

function isJpeg(b) { return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff; }
function isPng(b) { return b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47; }

function toBase64(bytes) {
  let s = "";
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(s);
}

function rateLimited(id) {
  const now = Date.now();
  const list = (hits.get(id) || []).filter(t => now - t < 60000);
  if (list.length >= PER_MINUTE) { hits.set(id, list); return true; }
  list.push(now); hits.set(id, list);
  if (hits.size > 5000) hits.clear();
  return false;
}

// Keep only the fields the app expects; never invent a price.
function clean(obj) {
  if (!obj || typeof obj !== "object") return { error: "The reader sent back nothing usable." };
  if (obj.error) return { error: String(obj.error).slice(0, 100) };
  if (!Array.isArray(obj.items)) return { error: "No items found on this photo." };
  const str = v => (v == null ? null : String(v).slice(0, 20));
  return {
    restaurant: obj.restaurant ? String(obj.restaurant).slice(0, 60) : null,
    currency: obj.currency ? String(obj.currency).slice(0, 3).toUpperCase() : null,
    items: obj.items.slice(0, 60).map(it => ({
      name: String((it && it.name) || "").slice(0, 60),
      price: it && it.price != null ? String(it.price).slice(0, 20) : "",
      confidence: ["high", "medium", "low"].includes(it && it.confidence) ? it.confidence : "low"
    })),
    tax: str(obj.tax), tip: str(obj.tip), total: str(obj.total)
  };
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(env) });
    if (request.method !== "POST") return reply(env, 405, { error: "Send the bill photo with POST." });
    if (!env.GEMINI_API_KEY) return reply(env, 500, { error: "Reader not set up yet: the Gemini key is missing." });

    const deviceId = (request.headers.get("X-Device-Id") || "").slice(0, 64);
    if (!/^[A-Za-z0-9-]{8,64}$/.test(deviceId)) return reply(env, 400, { error: "Missing device ID." });
    if (rateLimited(deviceId)) return reply(env, 429, { error: "Too many photos this minute. Wait a moment and try again." });

    const len = Number(request.headers.get("Content-Length") || 0);
    if (len > MAX_BYTES) return reply(env, 413, { error: "Photo is over 2 MB." });
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.length === 0) return reply(env, 400, { error: "No photo received." });
    if (bytes.length > MAX_BYTES) return reply(env, 413, { error: "Photo is over 2 MB." });
    const mime = isJpeg(bytes) ? "image/jpeg" : isPng(bytes) ? "image/png" : null;
    if (!mime) return reply(env, 415, { error: "Only JPG or PNG photos." });

    const model = env.GEMINI_MODEL || "gemini-3.8-flash";
    const url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent";
    const body = {
      contents: [{ role: "user", parts: [{ text: READER_PROMPT }, { inline_data: { mime_type: mime, data: toBase64(bytes) } }] }],
      generationConfig: { temperature: 0, responseMimeType: "application/json" }
    };
    let g;
    try {
      g = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY }, body: JSON.stringify(body) });
    } catch (e) {
      return reply(env, 502, { error: "Could not reach the reader. Try again." });
    }
    if (g.status === 429) return reply(env, 429, { error: "The free reader is busy (daily or per-minute limit). Try later or add items by hand." });
    if (!g.ok) return reply(env, 502, { error: "The reader had a problem (" + g.status + "). Try again or add items by hand." });
    const data = await g.json().catch(() => null);
    const text = data && data.candidates && data.candidates[0] && data.candidates[0].content &&
      data.candidates[0].content.parts && data.candidates[0].content.parts.map(p => p.text || "").join("");
    if (!text) return reply(env, 502, { error: "The reader sent back nothing. Try a clearer photo." });
    let obj;
    try {
      const s = text.replace(/^```(?:json)?/i, "").replace(/```\s*$/, "");
      obj = JSON.parse(s.slice(s.indexOf("{"), s.lastIndexOf("}") + 1));
    } catch (e) {
      return reply(env, 502, { error: "The reader's answer was not readable. Try again." });
    }
    return reply(env, 200, clean(obj));
  }
};
