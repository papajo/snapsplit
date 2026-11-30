"""Send the INVENTED sample receipts through a FREE vision model on OpenRouter with the exact
prompt the Worker uses (worker/prompt.js), then score how well it read them.
Uses Muse's registered OpenRouter connection (custom.openrouter); free ':free' models only.
Run: python3 tools/test_reader.py [model-id ...]
"""
import base64, json, os, re, subprocess, sys, time, urllib.request, urllib.error, difflib
sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request, read_json_response

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
PROMPT = re.search(r"READER_PROMPT = `([\s\S]*?)`;", open(os.path.join(ROOT, "worker", "prompt.js")).read()).group(1)
answers = json.load(open(os.path.join(HERE, "samples", "answers.json")))
models = sys.argv[1:] or ["google/gemma-4-31b-it:free"]

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a): raise RuntimeError("redirect refused")

def ask(model, img_path):
    b64 = base64.b64encode(open(img_path, "rb").read()).decode()
    body = {"model": model, "temperature": 0,
            "messages": [{"role": "user", "content": [{"type": "text", "text": PROMPT},
                         {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + b64}}]}]}
    assert model.endswith(":free"), "free models only"
    req = urllib.request.Request("https://openrouter.ai/api/v1/chat/completions", data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"}, method="POST")
    add_surrogate_to_request(req, "custom.openrouter", allowed_hosts=["openrouter.ai"])
    with urllib.request.build_opener(NoRedirect()).open(req, timeout=180) as r:
        return read_json_response(r)

def validate_with_app(text):
    """Run the app's own reader.js check on the model's text (same code the phone runs)."""
    js = ("const R=require(%r);const fs=require('fs');const t=fs.readFileSync(0,'utf8');"
          "console.log(JSON.stringify(R.validateReaderReply(t)))") % os.path.join(ROOT, "reader.js")
    out = subprocess.run(["node", "-e", js], input=text, capture_output=True, text=True, timeout=30)
    return json.loads(out.stdout)

def norm(s): return re.sub(r"[^a-z0-9]", "", s.lower())

def score(ans, v):
    got = v["bill"]["items"] if v.get("ok") else []
    used, name_ok, price_ok = set(), 0, 0
    for want in ans["items"]:
        best, bi = 0, None
        for i, g in enumerate(got):
            if i in used: continue
            r = difflib.SequenceMatcher(None, norm(want["name"]), norm(g["name"])).ratio()
            if r > best: best, bi = r, i
        if bi is not None and best >= 0.6:
            used.add(bi); name_ok += 1
            if got[bi]["cents"] == want["cents"]: price_ok += 1
    extra = [g["name"] for i, g in enumerate(got) if i not in used]
    b = v.get("bill", {})
    return {"items_expected": len(ans["items"]), "items_returned": len(got), "names_matched": name_ok, "prices_exact": price_ok,
            "extra_lines": extra, "tax_ok": b.get("taxCents") == ans["tax"], "tip_ok": b.get("tipCents") == ans["tip"],
            "total_ok": b.get("totalCents") == ans["total"], "currency": b.get("currency"), "warnings": v.get("warnings", [])}

results = []
for model in models:
    for ans in answers:
        t0 = time.time()
        try:
            data = ask(model, os.path.join(HERE, "samples", ans["file"]))
        except urllib.error.HTTPError as e:
            msg = e.read().decode(errors="replace")[:300]
            results.append({"model": model, "file": ans["file"], "error": "HTTP %d %s" % (e.code, msg)})
            print(model, ans["file"], "HTTP", e.code, msg)
            if e.code == 429: print("rate limited - stopping"); json.dump(results, open(os.path.join(HERE, "samples", "reader-results.json"), "w"), indent=1); sys.exit(2)
            continue
        if data.get("error"):
            results.append({"model": model, "file": ans["file"], "error": str(data["error"])[:300]}); print(model, ans["file"], "ERROR", data["error"]); continue
        text = data["choices"][0]["message"].get("content") or ""
        v = validate_with_app(text)
        sc = score(ans, v)
        sc.update({"model": model, "file": ans["file"], "seconds": round(time.time() - t0, 1), "app_check_ok": v.get("ok"), "raw": text[:1500]})
        results.append(sc)
        print(json.dumps({k: sc[k] for k in sc if k != "raw"}))
json.dump(results, open(os.path.join(HERE, "samples", "reader-results.json"), "w"), indent=1)
