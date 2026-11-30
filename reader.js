/* SnapSplit — reader reply checks + share-link codec. Pure functions. */
(function (root) {
  "use strict";
  const M = (typeof module !== "undefined" && module.exports) ? require("./split.js") : root.SnapSplitMath;

  // Pull the first JSON object out of a model reply (models sometimes wrap it in ``` fences).
  function extractJson(text) {
    if (text && typeof text === "object") return text;
    const s = String(text || "");
    const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const body = fenced ? fenced[1] : s;
    const a = body.indexOf("{"), b = body.lastIndexOf("}");
    if (a === -1 || b <= a) throw new Error("The reader did not send back a list of items.");
    return JSON.parse(body.slice(a, b + 1));
  }

  const CONF = ["high", "medium", "low"];

  /* Check and clean what the reader sent back.
   * Expected: {restaurant, currency, items:[{name, price, confidence}], tax, tip, total}
   * Returns { ok, bill:{restaurant, currency, items:[{name, cents|null, confidence, needsCheck}], taxCents, tipCents, totalCents}, warnings:[...] }
   * A price we cannot read becomes null ("fill in by hand") — never a guess.
   */
  function validateReaderReply(raw) {
    let obj;
    try { obj = extractJson(raw); } catch (e) { return { ok: false, error: e.message || "Could not read the reply." }; }
    if (!obj || typeof obj !== "object") return { ok: false, error: "The reader sent back something empty." };
    if (obj.error) return { ok: false, error: String(obj.error) };
    if (!Array.isArray(obj.items)) return { ok: false, error: "The reader did not find any items." };
    const warnings = [];
    const items = [];
    obj.items.forEach((it, i) => {
      if (!it || typeof it !== "object") return;
      const name = String(it.name == null ? "" : it.name).replace(/\s+/g, " ").trim().slice(0, 60);
      const cents = (it.price === "" || it.price == null) ? null : M.parseMoney(it.price);
      let confidence = String(it.confidence || "").toLowerCase();
      if (!CONF.includes(confidence)) confidence = "low";
      if (!name && cents == null) return; // empty row
      const row = { name: name || ("Item " + (i + 1)), cents: (cents != null && cents >= 0) ? cents : null, confidence };
      row.needsCheck = row.cents == null || confidence === "low" || !name;
      if (row.cents == null) warnings.push("No price read for \"" + row.name + "\" — fill it in.");
      items.push(row);
    });
    if (items.length === 0) return { ok: false, error: "The reader did not find any items." };
    const money = v => { if (v === "" || v == null) return null; const c = M.parseMoney(v); return c != null && c >= 0 ? c : null; };
    const bill = {
      restaurant: obj.restaurant ? String(obj.restaurant).trim().slice(0, 60) : "",
      currency: /^[A-Z]{3}$/.test(String(obj.currency || "").toUpperCase()) ? String(obj.currency).toUpperCase() : "",
      items,
      taxCents: money(obj.tax),
      tipCents: money(obj.tip),
      totalCents: money(obj.total)
    };
    // Sum check: items + tax (+ tip) should match the printed total.
    if (bill.totalCents != null && items.every(r => r.cents != null)) {
      const food = items.reduce((a, r) => a + r.cents, 0);
      const withTip = food + (bill.taxCents || 0) + (bill.tipCents || 0);
      const noTip = food + (bill.taxCents || 0);
      if (withTip !== bill.totalCents && noTip !== bill.totalCents) {
        warnings.push("Items + tax come to " + M.formatMoney(withTip, bill.currency) + " but the bill says " + M.formatMoney(bill.totalCents, bill.currency) + ". Check the lines.");
      }
    }
    return { ok: true, bill, warnings };
  }

  // ---------- share link: the whole bill lives in the link after "#", no server ----------

  function b64urlEncode(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function b64urlDecode(s) {
    s = String(s).replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    const bin = atob(s);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  // Compact form: v=1, r=restaurant, c=currency, p=people, i=[[name,cents,[claimers]]], t=tax, m=tip mode, x=tip value, d=date
  function encodeBill(bill) {
    const tip = bill.tip || { mode: "none" };
    const o = {
      v: 1, r: bill.restaurant || "", c: bill.currency || "", d: bill.date || "",
      p: bill.people, i: bill.items.map(it => [it.name, it.cents, it.claimedBy]),
      t: bill.taxCents || 0, m: tip.mode === "percent" ? "p" : tip.mode === "amount" ? "a" : "n",
      x: tip.mode === "percent" ? tip.percent : tip.mode === "amount" ? tip.cents : 0
    };
    return b64urlEncode(JSON.stringify(o));
  }
  function decodeBill(code) {
    const o = JSON.parse(b64urlDecode(code));
    if (!o || o.v !== 1 || !Array.isArray(o.p) || !Array.isArray(o.i)) throw new Error("This link is not a SnapSplit bill.");
    return {
      restaurant: String(o.r || ""), currency: String(o.c || ""), date: String(o.d || ""),
      people: o.p.map(String),
      items: o.i.map(a => ({ name: String(a[0]), cents: a[1], claimedBy: a[2] })),
      taxCents: o.t,
      tip: o.m === "p" ? { mode: "percent", percent: o.x } : o.m === "a" ? { mode: "amount", cents: o.x } : { mode: "none" }
    };
  }

  const api = { extractJson, validateReaderReply, encodeBill, decodeBill, b64urlEncode, b64urlDecode };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.SnapSplitReader = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
