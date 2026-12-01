#!/usr/bin/env python3
"""إثبات نشر: ندور على «بوابة الطالب» في chunks الإنتاج الفعلية (لعيب d)."""
import json
import re
import urllib.request

BASE = "https://alnokhba-centers-nine.vercel.app"
UA = {"User-Agent": "Mozilla/5.0 (bundle-check)"}


def fetch(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("utf-8", "ignore")


html = fetch(f"{BASE}/login")
m = re.search(r'"buildId":"([^"]+)"', html)
print("buildId:", m.group(1) if m else "NOT FOUND")
chunks = set(re.findall(r'/_next/static/[^"\\]+?\.js', html))
print(f"chunks from /login HTML: {len(chunks)}")

if m:
    bm_url = f"{BASE}/_next/static/{m.group(1)}/_buildManifest.js"
    try:
        bm = fetch(bm_url)
        chunks |= set("/_next/static/" + p for p in re.findall(r'static/(?:chunks|css)/[^"\']+?\.js', bm))
        print("chunks after buildManifest:", len(chunks))
    except Exception as e:
        print("buildManifest fetch failed:", e)

found_portal = found_greeting = 0
label_old = 0
# زحف عودي: الـchunks بتاعة اللوجن بتحمل روابط chunk صفحة التطبيق نفسها
seen = set()
queue = sorted(chunks)
scanned = 0
while queue and scanned < 80:
    c = queue.pop(0)
    if c in seen:
        continue
    seen.add(c)
    try:
        js = fetch(BASE + c)
    except Exception:
        continue
    scanned += 1
    for more in re.findall(r'/_next/static/[^"\\]+?\.js', js):
        if more not in seen:
            queue.append(more)
    if "بوابة الطالب" in js:
        found_portal += 1
        print("FOUND بوابة الطالب in:", c)
    if "أهلاً يا" in js:
        found_greeting += 1
    if "لينك QR" in js:
        label_old += 1
        print("OLD label لينك QR still in:", c)

print(json.dumps({
    "portalRowInBundle": found_portal,
    "greetingInBundle": found_greeting,
    "oldQrLabelChunks": label_old,
    "totalChunksScanned": scanned,
}, ensure_ascii=False))
