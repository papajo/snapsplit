// Tests the Cloudflare Worker code in Node with a fake Gemini (no network, no key). Run: node tests/worker.mjs
import worker from "../worker/snap-read.js";
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log("  ok  " + n); } else { fail++; console.log("  FAIL " + n); } };
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
let lastCall = null, fakeReply = null, fakeStatus = 200;
globalThis.fetch = async (url, init) => {
  lastCall = { url, init };
  return new Response(JSON.stringify(fakeReply), { status: fakeStatus, headers: { "Content-Type": "application/json" } });
};
const env = { GEMINI_API_KEY: "test-not-a-real-key", GEMINI_MODEL: "gemini-3.8-flash" };
const req = (body, headers) => new Request("https://snap-read.example.workers.dev/", { method: "POST", body, headers: Object.assign({ "X-Device-Id": "device-aaaa-1111" }, headers || {}) });
const gem = text => ({ candidates: [{ content: { parts: [{ text }] } }] });

let r = await worker.fetch(new Request("https://x/", { method: "OPTIONS" }), env);
ok(r.status === 204 && r.headers.get("Access-Control-Allow-Origin") === "*", "CORS (cross-origin) preflight answered");
r = await worker.fetch(req(JPG), {});
ok(r.status === 500 && /not set up/.test((await r.json()).error), "missing key -> 'Reader not set up yet'");
r = await worker.fetch(req(new Uint8Array([1, 2, 3, 4])), env);
ok(r.status === 415, "rejects files that are not JPG/PNG");
r = await worker.fetch(req(new Uint8Array(2 * 1024 * 1024 + 1).fill(0xff)), env);
ok(r.status === 413, "rejects photos over 2 MB");
r = await worker.fetch(req(JPG, { "X-Device-Id": "" }), env);
ok(r.status === 400, "needs a device ID");

fakeReply = gem('```json\n{"restaurant":"Sample Diner","currency":"USD","items":[{"name":"Pie","price":"4.50","confidence":"high"},{"name":"Tea","price":"","confidence":"low"}],"tax":"0.36","tip":null,"total":"6.86"}\n```');
r = await worker.fetch(req(PNG, { "X-Device-Id": "device-bbbb-2222" }), env);
const j = await r.json();
ok(r.status === 200 && j.items.length === 2 && j.items[1].price === "" && j.restaurant === "Sample Diner", "good reply cleaned and passed through; blank price stays blank");
const sent = JSON.parse(lastCall.init.body);
ok(/gemini-3\.8-flash:generateContent$/.test(lastCall.url) && lastCall.init.headers["x-goog-api-key"] === env.GEMINI_API_KEY, "calls Gemini generateContent with key in header (not in URL)");
ok(sent.contents[0].parts[1].inline_data.mime_type === "image/png", "sends the photo as inline PNG data");

fakeReply = gem("I can't help with that"); r = await worker.fetch(req(JPG, { "X-Device-Id": "device-cccc-3333" }), env);
ok(r.status === 502, "unreadable model answer -> plain error");
fakeStatus = 429; fakeReply = {}; r = await worker.fetch(req(JPG, { "X-Device-Id": "device-dddd-4444" }), env);
ok(r.status === 429 && /busy/.test((await r.json()).error), "Gemini free limit hit -> plain 'busy' error");
fakeStatus = 200; fakeReply = gem('{"error":"not a bill"}');
r = await worker.fetch(req(JPG, { "X-Device-Id": "device-eeee-5555" }), env);
ok((await r.json()).error === "not a bill", "not-a-bill passed through");

let last;
for (let i = 0; i < 11; i++) last = await worker.fetch(req(JPG, { "X-Device-Id": "device-ffff-6666" }), env);
ok(last.status === 429, "11th photo in a minute from one device is refused");

console.log("\n" + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
