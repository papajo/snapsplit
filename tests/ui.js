// Headless page test with jsdom (a browser simulator for Node). Run from the project folder:
//   NODE_PATH=/path/to/node_modules node tests/ui.js
"use strict";
const { JSDOM } = require("jsdom");
const path = require("path");
const fs = require("fs");
const root = path.resolve(__dirname, "..");
// inline split.js + reader.js so the page can run at a normal https address (needed for localStorage)
const html = fs.readFileSync(path.join(root, "index.html"), "utf8")
  .replace('<script src="split.js"></script>', () => "<script>" + fs.readFileSync(path.join(root, "split.js"), "utf8") + "</script>")
  .replace('<script src="reader.js"></script>', () => "<script>" + fs.readFileSync(path.join(root, "reader.js"), "utf8") + "</script>");
let pass = 0, fail = 0;
function ok(cond, name) { if (cond) { pass++; console.log("  ok  " + name); } else { fail++; console.log("  FAIL " + name); } }

function open(hash) {
  return new Promise(res => {
    const dom = new JSDOM(html, { url: "https://snapsplit.test/index.html" + (hash || ""), runScripts: "dangerously", beforeParse(win) { win.TextEncoder = require("util").TextEncoder; win.TextDecoder = require("util").TextDecoder; }, // jsdom lacks these; every real browser has them
      pretendToBeVisual: true });
    dom.window.HTMLElement.prototype.scrollIntoView = function () {};
    dom.window.scrollTo = function () {};
    const errs = [];
    dom.window.addEventListener("error", e => errs.push(e.message));
    dom.window.addEventListener("load", () => res({ dom, w: dom.window, d: dom.window.document, errs }));
  });
}
const tick = () => new Promise(r => setTimeout(r, 5));
function setVal(w, el, v) { el.value = v; el.dispatchEvent(new w.Event("change", { bubbles: true })); }

(async () => {
  console.log("editor flow");
  const { w, d, errs } = await open("");
  ok(errs.length === 0, "page loads with no script errors " + (errs.join("; ")));
  const $ = id => d.getElementById(id);
  ok(/No items yet/.test($("items").textContent), "starts empty");

  // add 3 items by hand
  const items = [["Steak", "30.00"], ["Salad", "9.00"], ["Fries", "6.00"]];
  for (const [n, p] of items) {
    $("btnAddItem").click();
    const names = $("items").querySelectorAll('input[data-f="name"]');
    setVal(w, names[names.length - 1], n);
    const prices = $("items").querySelectorAll('input[data-f="price"]');
    setVal(w, prices[prices.length - 1], p);
  }
  ok($("items").querySelectorAll(".item").length === 3, "3 items added by hand");
  ok(/Food: \$45\.00/.test($("foodLine").textContent), "food total shows $45.00");
  setVal(w, $("tax"), "3.15");

  // people
  for (const n of ["Ana", "Ben"]) { $("personName").value = n; $("btnAddPerson").click(); }
  ok($("people").querySelectorAll(".chip").length === 2, "2 people added");

  // results blocked while unclaimed
  $("btnResults").click(); await tick();
  ok(/Nobody has claimed: Steak, Salad, Fries/.test($("results").textContent), "unclaimed items block results and are named");

  // claim: Ana = steak + fries ; Ben = salad + fries
  const claimBtn = i => $("claimItems").querySelectorAll("[data-claim]")[i];
  $("claimPeople").querySelectorAll("[data-act]")[0].click();
  claimBtn(0).click(); claimBtn(2).click();
  $("claimPeople").querySelectorAll("[data-act]")[1].click();
  claimBtn(1).click(); claimBtn(2).click();
  ok(/shared 2/.test($("claimItems").textContent), "fries shows as shared by 2");
  ok(/Ana: \$33\.00/.test($("runningTotals").textContent) && /Ben: \$12\.00/.test($("runningTotals").textContent), "running food totals 33.00 / 12.00");

  // tip 18%
  d.querySelector('[data-tip="18"]').click();
  $("btnResults").click(); await tick();
  const txt = $("results").textContent;
  ok(/Ana\$41\.25/.test(txt.replace(/\s+/g, "")), "Ana owes $41.25 (33.00 + 2.31 + 5.94)");
  ok(/Ben\$15\.00/.test(txt.replace(/\s+/g, "")), "Ben owes $15.00 (12.00 + 0.84 + 2.16)");
  ok(/Billtotal\$56\.25/.test(txt.replace(/\s+/g, "")), "bill total $56.25 = 45 + 3.15 + 8.10");

  // printed total check
  setVal(w, $("printedTotal"), "48.15"); $("btnResults").click(); await tick();
  ok(/Matches the total printed/.test($("results").textContent), "matches printed total (food + tax)");
  setVal(w, $("printedTotal"), "50.00"); $("btnResults").click(); await tick();
  ok(/but the bill says \$50\.00/.test($("results").textContent), "warns when printed total differs");

  // paid tick + history
  const box = $("results").querySelector('[data-paid="0"]');
  box.checked = true; box.dispatchEvent(new w.Event("change", { bubbles: true }));
  const hist = JSON.parse(w.localStorage.getItem("snapsplit.history.v1"));
  ok(hist.length === 1 && hist[0].paid[0] === true && hist[0].totalCents === 5625, "bill saved to history on this device with Paid tick");

  // share link
  const url = w.__snapsplit.shareUrl();
  ok(/#b=[A-Za-z0-9_-]+$/.test(url), "share link has the bill in the # part");
  ok(url.length < 2000, "share link is short enough for chat apps (" + url.length + " chars)");

  // reader not set up
  const f = new w.File(["x"], "bill.jpg", { type: "image/jpeg" });
  Object.defineProperty($("filePick"), "files", { value: [f], configurable: true });
  $("filePick").dispatchEvent(new w.Event("change"));
  await tick();
  ok(/Reader not set up yet/.test($("readerStatus").textContent), "no reader address: says 'Reader not set up yet', manual entry still works");

  // remove a person re-indexes claims
  $("people").querySelector('[data-rmp="0"]').click();
  ok(w.__snapsplit.state().items[2].claimedBy.join() === "0", "removing a person keeps the others' claims right");

  console.log("shared link view");
  const s = await open(url.slice(url.indexOf("#")));
  ok(s.errs.length === 0, "shared page loads with no script errors");
  ok(!s.d.getElementById("shared").classList.contains("hidden") && s.d.getElementById("editor").classList.contains("hidden"), "shows the read-only breakdown, editor hidden");
  const st = s.d.getElementById("shared").textContent.replace(/\s+/g, "");
  ok(/Ana\$41\.25/.test(st) && /Ben\$15\.00/.test(st), "shared view shows the same amounts");
  const bad = await open("#b=not-a-bill");
  ok(/broken or not a SnapSplit bill/.test(bad.d.getElementById("shared").textContent), "broken link shows a plain error");

  console.log("\n" + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})();
