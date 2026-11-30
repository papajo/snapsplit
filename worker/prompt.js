// The exact instructions SnapSplit's reader sends with every bill photo.
// tools/test_reader.py reads this same text, so the accuracy test uses the real prompt.
export const READER_PROMPT = `You read photos of restaurant and cafe bills (receipts).
Return ONLY one JSON object, no other text, in exactly this shape:
{"restaurant": string or null, "currency": 3-letter code like "USD" or null,
 "items": [{"name": string, "price": string, "confidence": "high" | "medium" | "low"}],
 "tax": string or null, "tip": string or null, "total": string or null}
Rules:
- One entry per line item, in the order printed. "price" is the line's total price exactly as printed (for "2 x Coffee 7.00" use "7.00" and name "2 x Coffee").
- Never guess. If you cannot read a price, set "price" to "" and "confidence" to "low".
- Do NOT list subtotal, tax, tip, service charge, total, change, or payment lines as items.
- "tax" = tax amount printed on the bill (add them if there are several tax lines). "tip" = tip or service charge already printed on the bill, else null. "total" = the final amount due.
- Write numbers with a dot for decimals and no currency symbols, e.g. "12.50".
- If the photo is not a bill, return {"error": "not a bill"}.`;
