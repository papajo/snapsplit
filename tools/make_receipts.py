"""Make INVENTED sample receipts for testing the reader. Nothing here is a real restaurant or real bill.
Run: python3 tools/make_receipts.py   -> writes tools/samples/*.jpg and tools/samples/answers.json
"""
import json, os, random
from PIL import Image, ImageDraw, ImageFont, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "samples")
os.makedirs(OUT, exist_ok=True)
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"
BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf"

SAMPLES = [
    {   # 1: clean, US style
        "file": "sample-1-diner.jpg", "restaurant": "SAMPLE DINER", "currency": "USD", "sym": "$", "comma": False,
        "lines": [("Cheeseburger", 1250), ("Caesar Salad", 975), ("Fish Tacos", 1395), ("Fries", 495),
                  ("Iced Tea", 325), ("Lemonade", 350), ("Apple Pie", 650)],
        "tax_label": "Sales Tax 7%", "tax": 381, "tip": None, "noise": False, "angle": 0,
    },
    {   # 2: harder: euro comma decimals, a quantity line, service charge, slight tilt + blur
        "file": "sample-2-cafe.jpg", "restaurant": "CAFE EXEMPLO", "currency": "EUR", "sym": "€", "comma": True,
        "lines": [("2 x Espresso", 520), ("Croissant", 280), ("Tosta Mista", 650), ("Pastel de Nata", 190),
                  ("Sumo Laranja", 375), ("Agua 0.5L", 150), ("Bolo Chocolate", 425), ("Galao", 210)],
        "tax_label": "IVA 13%", "tax": 364, "tip": ("Servico 10%", 280), "noise": True, "angle": 1.6,
    },
]

def money(c, s):
    v = f"{c // 100}.{c % 100:02d}"
    return (v.replace(".", ",") if s["comma"] else v)

def draw(s):
    W = 620
    f = ImageFont.truetype(FONT, 24); fb = ImageFont.truetype(BOLD, 30); fs = ImageFont.truetype(FONT, 18)
    rows = len(s["lines"]) + 10
    H = 230 + rows * 38
    img = Image.new("RGB", (W, H), (250, 248, 240)); d = ImageDraw.Draw(img)
    y = 30
    d.text((W // 2, y), s["restaurant"], font=fb, fill=(20, 20, 20), anchor="mt"); y += 44
    d.text((W // 2, y), "Table 12  -  30/11/2026  19:42", font=fs, fill=(40, 40, 40), anchor="mt"); y += 40
    d.line((30, y, W - 30, y), fill=(60, 60, 60), width=2); y += 18
    def row(left, right, font=f):
        nonlocal y
        d.text((40, y), left, font=font, fill=(15, 15, 15)); d.text((W - 40, y), right, font=font, fill=(15, 15, 15), anchor="ra"); y += 38
    for name, c in s["lines"]:
        row(name, money(c, s))
    d.line((30, y + 4, W - 30, y + 4), fill=(60, 60, 60), width=1); y += 16
    sub = sum(c for _, c in s["lines"])
    row("Subtotal", money(sub, s))
    row(s["tax_label"], money(s["tax"], s))
    total = sub + s["tax"]
    if s["tip"]:
        row(s["tip"][0], money(s["tip"][1], s)); total += s["tip"][1]
    row("TOTAL " + s["currency"], money(total, s), font=fb)
    y += 6
    row("Card", money(total, s), font=fs)
    y += 10
    d.text((W // 2, y), "Thank you!", font=fs, fill=(40, 40, 40), anchor="mt"); y += 30
    d.text((W // 2, y), "INVENTED SAMPLE - not a real bill", font=fs, fill=(90, 90, 90), anchor="mt")
    if s["angle"]:
        img = img.rotate(s["angle"], expand=True, fillcolor=(120, 110, 100))
    if s["noise"]:
        img = img.filter(ImageFilter.GaussianBlur(0.9))
        px = img.load(); rnd = random.Random(7)
        for _ in range(9000):
            x, yy = rnd.randrange(img.width), rnd.randrange(img.height)
            g = rnd.randrange(150, 230); px[x, yy] = (g, g, g)
    img.save(os.path.join(OUT, s["file"]), "JPEG", quality=82)
    return {"file": s["file"], "currency": s["currency"], "items": [{"name": n, "cents": c} for n, c in s["lines"]],
            "tax": s["tax"], "tip": s["tip"][1] if s["tip"] else None, "total": total}

answers = [draw(s) for s in SAMPLES]
json.dump(answers, open(os.path.join(OUT, "answers.json"), "w"), indent=1)
print("wrote", [a["file"] for a in answers])
