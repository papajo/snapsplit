/* SnapSplit — split maths. Pure functions, no browser needed.
 * All money is whole cents (integers). Nothing here is ever rounded twice:
 * every share is allocated with the largest-remainder method, so the
 * per-person totals always add up to the bill total exactly, to the cent.
 */
(function (root) {
  "use strict";

  // ---------- money helpers ----------

  // "14", "14.5", "$1,234.50", "12,50" (comma decimal), "€ 9.99" -> cents (integer) or null
  function parseMoney(input) {
    if (typeof input === "number") {
      if (!isFinite(input)) return null;
      return Math.round(input * 100);
    }
    if (input == null) return null;
    let s = String(input).trim();
    if (!s) return null;
    let neg = false;
    if (/^\(.*\)$/.test(s) || /^-/.test(s.replace(/[^\d.,()-]/g, ""))) neg = true;
    s = s.replace(/[^\d.,]/g, "");
    if (!s) return null;
    const lastDot = s.lastIndexOf("."), lastComma = s.lastIndexOf(",");
    let intPart, frac = "";
    if (lastDot === -1 && lastComma === -1) {
      intPart = s;
    } else {
      // the right-most separator is the decimal mark only if 1–2 digits follow it
      const sepIdx = Math.max(lastDot, lastComma);
      const after = s.slice(sepIdx + 1);
      if (after.length >= 1 && after.length <= 2) {
        intPart = s.slice(0, sepIdx).replace(/[.,]/g, "");
        frac = after;
      } else {
        intPart = s.replace(/[.,]/g, ""); // thousands separators only
      }
    }
    if (!intPart) intPart = "0";
    if (!/^\d+$/.test(intPart) || (frac && !/^\d+$/.test(frac))) return null;
    const cents = parseInt(intPart, 10) * 100 + (frac ? parseInt(frac.padEnd(2, "0"), 10) : 0);
    return neg ? -cents : cents;
  }

  function formatMoney(cents, currency) {
    const sign = cents < 0 ? "-" : "";
    const abs = Math.abs(cents);
    const body = Math.floor(abs / 100).toLocaleString("en-US") + "." + String(abs % 100).padStart(2, "0");
    const sym = { USD: "$", EUR: "€", GBP: "£", INR: "₹", JPY: "¥", CAD: "$", AUD: "$", NGN: "₦" }[currency || "USD"];
    return sign + (sym != null ? sym : (currency ? currency + " " : "")) + body;
  }

  // ---------- largest-remainder allocation ----------

  // Split `total` cents across `weights` (non-negative numbers) so the parts
  // are integers summing exactly to `total`. Ties go to the lower index.
  // If every weight is 0, the split is equal.
  function allocate(total, weights) {
    const n = weights.length;
    if (n === 0) return [];
    if (!Number.isInteger(total)) throw new Error("allocate: total must be whole cents");
    let w = weights.map(x => (x > 0 ? x : 0));
    let sumW = w.reduce((a, b) => a + b, 0);
    if (sumW === 0) { w = w.map(() => 1); sumW = n; }
    const sign = total < 0 ? -1 : 1;
    const T = Math.abs(total);
    // exact integer maths: share_i = T * w_i / sumW  (weights are integers here)
    const parts = new Array(n), rems = new Array(n);
    let given = 0;
    for (let i = 0; i < n; i++) {
      const num = T * w[i];
      parts[i] = Math.floor(num / sumW);
      rems[i] = num - parts[i] * sumW;
      given += parts[i];
    }
    let left = T - given;
    const order = rems.map((r, i) => i).sort((a, b) => rems[b] - rems[a] || a - b);
    for (let k = 0; k < left; k++) parts[order[k % n]] += 1;
    return parts.map(p => p * sign);
  }

  // ---------- the split ----------

  /*
   * bill = {
   *   people: ["Ana", "Ben", ...]            // 2–8 first names
   *   items:  [{ name, cents, claimedBy: [personIndex, ...] }]
   *   taxCents: integer >= 0
   *   tip: { mode: "percent", percent: 18 }   // % of the food subtotal (before tax)
   *      | { mode: "amount", cents: 1234 }    // the bill's own service charge / tip line
   *      | { mode: "none" }
   * }
   * returns { ok: true, foodCents, taxCents, tipCents, totalCents, people: [{name, items:[{name, cents, shareCents, sharedWith}], foodCents, taxCents, tipCents, totalCents}] }
   *      or { ok: false, errors: [plain sentences], unclaimed: [item names] }
   */
  function computeSplit(bill) {
    const errors = [];
    const people = (bill && bill.people) || [];
    const items = (bill && bill.items) || [];
    if (people.length < 2) errors.push("Add at least 2 people.");
    if (people.length > 8) errors.push("Version 1 handles up to 8 people.");
    people.forEach((p, i) => { if (!String(p || "").trim()) errors.push("Person " + (i + 1) + " needs a name."); });
    if (items.length === 0) errors.push("Add at least one item.");
    const unclaimed = [];
    items.forEach((it, i) => {
      const label = (it && it.name ? it.name : "Item " + (i + 1));
      if (!it || !Number.isInteger(it.cents)) { errors.push("\"" + label + "\" needs a price."); return; }
      if (it.cents < 0) errors.push("\"" + label + "\" has a negative price. Discounts are not supported yet — lower an item's price instead.");
      const cb = Array.isArray(it.claimedBy) ? it.claimedBy : [];
      if (cb.some(ix => !Number.isInteger(ix) || ix < 0 || ix >= people.length)) errors.push("\"" + label + "\" is claimed by someone who is not at the table.");
      if (new Set(cb).size !== cb.length) errors.push("\"" + label + "\" lists the same person twice.");
      if (cb.length === 0) unclaimed.push(label);
    });
    if (unclaimed.length) errors.push("Nobody has claimed: " + unclaimed.join(", ") + ".");
    const taxCents = bill && bill.taxCents != null ? bill.taxCents : 0;
    if (!Number.isInteger(taxCents) || taxCents < 0) errors.push("Tax must be zero or more.");
    const tip = (bill && bill.tip) || { mode: "none" };
    if (tip.mode === "percent" && !(typeof tip.percent === "number" && tip.percent >= 0 && tip.percent <= 100)) errors.push("Tip percent must be between 0 and 100.");
    if (tip.mode === "amount" && !(Number.isInteger(tip.cents) && tip.cents >= 0)) errors.push("Tip amount must be zero or more.");
    if (errors.length) return { ok: false, errors, unclaimed };

    const n = people.length;
    const out = people.map(name => ({ name: String(name).trim(), items: [], foodCents: 0, taxCents: 0, tipCents: 0, totalCents: 0 }));
    let foodCents = 0;
    items.forEach(it => {
      foodCents += it.cents;
      const shares = allocate(it.cents, it.claimedBy.map(() => 1)); // equal split, odd cents to first claimers
      it.claimedBy.forEach((pi, k) => {
        out[pi].foodCents += shares[k];
        out[pi].items.push({ name: it.name, cents: it.cents, shareCents: shares[k], sharedWith: it.claimedBy.length });
      });
    });

    let tipCents = 0;
    if (tip.mode === "percent") tipCents = Math.round(foodCents * tip.percent / 100);
    else if (tip.mode === "amount") tipCents = tip.cents;

    const weights = out.map(p => p.foodCents);
    const taxShares = allocate(taxCents, weights);
    const tipShares = allocate(tipCents, weights);
    out.forEach((p, i) => {
      p.taxCents = taxShares[i];
      p.tipCents = tipShares[i];
      p.totalCents = p.foodCents + p.taxCents + p.tipCents;
    });
    const totalCents = foodCents + taxCents + tipCents;
    return { ok: true, foodCents, taxCents, tipCents, totalCents, tipMode: tip.mode, tipPercent: tip.percent, people: out };
  }

  // Compare our total with the total printed on the bill (if the reader found one).
  function checkAgainstPrinted(result, printedTotalCents, printedTipIncluded) {
    if (!result || !result.ok || !Number.isInteger(printedTotalCents)) return null;
    const ours = printedTipIncluded ? result.totalCents : result.foodCents + result.taxCents;
    const diff = ours - printedTotalCents;
    return { matches: diff === 0, diffCents: diff };
  }

  const api = { parseMoney, formatMoney, allocate, computeSplit, checkAgainstPrinted };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.SnapSplitMath = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
