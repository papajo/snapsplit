// Run: node tests/run.js   (no packages needed)
"use strict";
const M = require("../split.js");
const R = require("../reader.js");

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log("  ok  " + name); }
  catch (e) { fail++; console.log("  FAIL " + name + "\n       " + e.message); }
}
function eq(a, b, msg) {
  const A = JSON.stringify(a), B = JSON.stringify(b);
  if (A !== B) throw new Error((msg || "not equal") + ": got " + A + " want " + B);
}
function sumCheck(r) {
  const s = r.people.reduce((a, p) => a + p.totalCents, 0);
  eq(s, r.totalCents, "people totals must add up to the bill total");
  eq(r.people.reduce((a, p) => a + p.foodCents, 0), r.foodCents, "food adds up");
  eq(r.people.reduce((a, p) => a + p.taxCents, 0), r.taxCents, "tax adds up");
  eq(r.people.reduce((a, p) => a + p.tipCents, 0), r.tipCents, "tip adds up");
  r.people.forEach(p => eq(p.foodCents + p.taxCents + p.tipCents, p.totalCents, p.name + " food+tax+tip=total"));
}

console.log("money parsing");
t("plain and symbols", () => {
  eq(M.parseMoney("14"), 1400); eq(M.parseMoney("14.5"), 1450); eq(M.parseMoney("$1,234.50"), 123450);
  eq(M.parseMoney("12,50"), 1250); eq(M.parseMoney("€ 9.99"), 999); eq(M.parseMoney("1.234,56"), 123456);
  eq(M.parseMoney(3.1), 310); eq(M.parseMoney(""), null); eq(M.parseMoney("abc"), null); eq(M.parseMoney(null), null);
  eq(M.parseMoney("-2.00"), -200); eq(M.parseMoney("1,000"), 100000);
});
t("format", () => { eq(M.formatMoney(123456, "USD"), "$1,234.56"); eq(M.formatMoney(5, "EUR"), "€0.05"); eq(M.formatMoney(-250, "GBP"), "-£2.50"); });

console.log("allocate (largest remainder)");
t("equal 100 / 3", () => eq(M.allocate(100, [1, 1, 1]), [34, 33, 33]));
t("proportional", () => eq(M.allocate(1000, [1, 3]), [250, 750]));
t("all-zero weights split equally", () => eq(M.allocate(10, [0, 0, 0]), [4, 3, 3]));
t("zero total", () => eq(M.allocate(0, [5, 7]), [0, 0]));
t("random fuzz: always sums exactly", () => {
  for (let k = 0; k < 2000; k++) {
    const n = 1 + Math.floor(Math.random() * 8);
    const w = Array.from({ length: n }, () => Math.floor(Math.random() * 5000));
    const T = Math.floor(Math.random() * 100000);
    const p = M.allocate(T, w);
    if (p.reduce((a, b) => a + b, 0) !== T) throw new Error("sum off for " + T + " " + w);
    if (p.some(x => x < 0)) throw new Error("negative part");
  }
});

console.log("split");
t("even split, 2 people, one item each same price", () => {
  const r = M.computeSplit({ people: ["Ana", "Ben"], items: [{ name: "Pizza", cents: 1200, claimedBy: [0] }, { name: "Pasta", cents: 1200, claimedBy: [1] }], taxCents: 200, tip: { mode: "percent", percent: 20 } });
  eq(r.ok, true); eq(r.tipCents, 480); eq(r.totalCents, 3080);
  eq(r.people.map(p => p.totalCents), [1540, 1540]); sumCheck(r);
});
t("shared dish split equally, tax/tip by food", () => {
  const r = M.computeSplit({ people: ["Ana", "Ben"], items: [
    { name: "Steak", cents: 3000, claimedBy: [0] }, { name: "Salad", cents: 900, claimedBy: [1] },
    { name: "Fries", cents: 600, claimedBy: [0, 1] }], taxCents: 315, tip: { mode: "percent", percent: 18 } });
  eq(r.ok, true);
  eq(r.people[0].foodCents, 3300); eq(r.people[1].foodCents, 1200);
  eq(r.tipCents, 810); // 18% of 4500
  // tax 315 * 3300/4500 = 231, 84 ; tip 810 -> 594, 216
  eq([r.people[0].taxCents, r.people[1].taxCents], [231, 84]);
  eq([r.people[0].tipCents, r.people[1].tipCents], [594, 216]);
  sumCheck(r);
});
t("3-way shared odd cents ($10.00 / 3)", () => {
  const r = M.computeSplit({ people: ["A", "B", "C"], items: [{ name: "Nachos", cents: 1000, claimedBy: [0, 1, 2] }], taxCents: 1, tip: { mode: "none" } });
  eq(r.people.map(p => p.foodCents), [334, 333, 333]);
  eq(r.people.map(p => p.taxCents), [1, 0, 0]);
  sumCheck(r);
});
t("person with zero food pays zero tax and tip", () => {
  const r = M.computeSplit({ people: ["A", "B", "C"], items: [{ name: "Burger", cents: 1500, claimedBy: [0] }, { name: "Water", cents: 0, claimedBy: [2] }, { name: "Wings", cents: 1100, claimedBy: [1] }], taxCents: 182, tip: { mode: "percent", percent: 15 } });
  eq(r.ok, true); eq(r.people[2].totalCents, 0); sumCheck(r);
});
t("tip taken from the bill's own service charge", () => {
  const r = M.computeSplit({ people: ["A", "B"], items: [{ name: "X", cents: 2000, claimedBy: [0] }, { name: "Y", cents: 1000, claimedBy: [1] }], taxCents: 0, tip: { mode: "amount", cents: 375 } });
  eq(r.tipCents, 375); eq(r.people.map(p => p.tipCents), [250, 125]); sumCheck(r);
});
t("custom tip percent 12.5", () => {
  const r = M.computeSplit({ people: ["A", "B"], items: [{ name: "X", cents: 1999, claimedBy: [0, 1] }], taxCents: 0, tip: { mode: "percent", percent: 12.5 } });
  eq(r.tipCents, 250); sumCheck(r);
});
t("rounding sum check over 3,000 random bills", () => {
  for (let k = 0; k < 3000; k++) {
    const n = 2 + Math.floor(Math.random() * 7);
    const people = Array.from({ length: n }, (_, i) => "P" + i);
    const items = Array.from({ length: 1 + Math.floor(Math.random() * 12) }, (_, j) => {
      const c = new Set(); const m = 1 + Math.floor(Math.random() * n);
      while (c.size < m) c.add(Math.floor(Math.random() * n));
      return { name: "I" + j, cents: Math.floor(Math.random() * 5000), claimedBy: [...c] };
    });
    const tip = [{ mode: "percent", percent: [15, 18, 20, 17.5][k % 4] }, { mode: "amount", cents: Math.floor(Math.random() * 3000) }, { mode: "none" }][k % 3];
    const r = M.computeSplit({ people, items, taxCents: Math.floor(Math.random() * 2000), tip });
    if (!r.ok) throw new Error(r.errors.join(" "));
    sumCheck(r);
  }
});
t("unclaimed items block results and are named", () => {
  const r = M.computeSplit({ people: ["A", "B"], items: [{ name: "Soup", cents: 500, claimedBy: [0] }, { name: "Cake", cents: 700, claimedBy: [] }], taxCents: 0, tip: { mode: "none" } });
  eq(r.ok, false); eq(r.unclaimed, ["Cake"]);
  if (!r.errors.some(e => e.includes("Cake"))) throw new Error("error must name Cake");
});
t("edge: 1 person, 9 people, missing price, negative price, bad claimer", () => {
  eq(M.computeSplit({ people: ["A"], items: [{ name: "X", cents: 1, claimedBy: [0] }] }).ok, false);
  eq(M.computeSplit({ people: "ABCDEFGHI".split(""), items: [{ name: "X", cents: 1, claimedBy: [0] }] }).ok, false);
  eq(M.computeSplit({ people: ["A", "B"], items: [{ name: "X", cents: null, claimedBy: [0] }] }).ok, false);
  eq(M.computeSplit({ people: ["A", "B"], items: [{ name: "X", cents: -100, claimedBy: [0] }] }).ok, false);
  eq(M.computeSplit({ people: ["A", "B"], items: [{ name: "X", cents: 100, claimedBy: [5] }] }).ok, false);
  eq(M.computeSplit({ people: ["A", ""], items: [{ name: "X", cents: 100, claimedBy: [0] }] }).ok, false);
  eq(M.computeSplit({ people: ["A", "B"], items: [] }).ok, false);
});
t("edge: all items $0 with tax splits tax equally", () => {
  const r = M.computeSplit({ people: ["A", "B"], items: [{ name: "Free", cents: 0, claimedBy: [0, 1] }], taxCents: 3, tip: { mode: "none" } });
  eq(r.people.map(p => p.taxCents), [2, 1]); sumCheck(r);
});
t("check against printed total", () => {
  const r = M.computeSplit({ people: ["A", "B"], items: [{ name: "X", cents: 1000, claimedBy: [0, 1] }], taxCents: 80, tip: { mode: "percent", percent: 20 } });
  eq(M.checkAgainstPrinted(r, 1080, false), { matches: true, diffCents: 0 });
  eq(M.checkAgainstPrinted(r, 1100, false), { matches: false, diffCents: -20 });
});

console.log("reader reply checks");
t("good reply with fences", () => {
  const v = R.validateReaderReply("```json\n{\"restaurant\":\"Sample Diner\",\"currency\":\"usd\",\"items\":[{\"name\":\"Pie\",\"price\":\"4.50\",\"confidence\":\"high\"},{\"name\":\"Tea\",\"price\":2,\"confidence\":\"medium\"}],\"tax\":\"0.52\",\"tip\":null,\"total\":\"7.02\"}\n```");
  eq(v.ok, true); eq(v.bill.currency, "USD"); eq(v.bill.items.map(i => i.cents), [450, 200]); eq(v.bill.taxCents, 52); eq(v.bill.totalCents, 702); eq(v.warnings, []);
});
t("blank price stays blank (never guessed) and is flagged", () => {
  const v = R.validateReaderReply({ items: [{ name: "Soup", price: "", confidence: "low" }, { name: "Bread", price: "3.00", confidence: "high" }], total: "9.00" });
  eq(v.ok, true); eq(v.bill.items[0].cents, null); eq(v.bill.items[0].needsCheck, true);
  if (!v.warnings.some(w => w.includes("Soup"))) throw new Error("should warn about Soup");
});
t("sum mismatch warns", () => {
  const v = R.validateReaderReply({ items: [{ name: "A", price: "5.00", confidence: "high" }], tax: "0.40", total: "9.99" });
  eq(v.ok, true); if (!v.warnings.length) throw new Error("expected warning");
});
t("bad replies rejected plainly", () => {
  eq(R.validateReaderReply("sorry I cannot").ok, false);
  eq(R.validateReaderReply({ items: [] }).ok, false);
  eq(R.validateReaderReply({ error: "Not a receipt" }).ok, false);
  eq(R.validateReaderReply({ foo: 1 }).ok, false);
});
t("unknown confidence becomes low", () => {
  const v = R.validateReaderReply({ items: [{ name: "A", price: "1.00", confidence: "sure!" }] });
  eq(v.bill.items[0].confidence, "low");
});

console.log("share link");
t("encode/decode round-trip incl. accents and emoji", () => {
  const bill = { restaurant: "Café Ñandú 🍕", currency: "EUR", date: "2026-11-30", people: ["José", "Zoë", "李"],
    items: [{ name: "Crème brûlée", cents: 750, claimedBy: [0, 2] }, { name: "Wine", cents: 2400, claimedBy: [1] }],
    taxCents: 315, tip: { mode: "percent", percent: 18 } };
  const code = R.encodeBill(bill);
  if (/[+/=]/.test(code)) throw new Error("not URL-safe");
  eq(R.decodeBill(code), bill);
});
t("round-trip keeps amount tip", () => {
  const bill = { restaurant: "", currency: "USD", date: "", people: ["A", "B"], items: [{ name: "X", cents: 100, claimedBy: [0, 1] }], taxCents: 0, tip: { mode: "amount", cents: 50 } };
  eq(R.decodeBill(R.encodeBill(bill)), bill);
});
t("garbage link rejected", () => {
  let threw = false; try { R.decodeBill("bm90LWEtYmlsbA"); } catch (e) { threw = true; } eq(threw, true);
});

console.log("\n" + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
