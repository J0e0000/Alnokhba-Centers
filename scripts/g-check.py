#!/usr/bin/env python3
"""البند g: فحوصات 390 على الإنتاج — الإنجليزي جوه التطبيق بعد تبديل اللغة + هيكل تحميل المدرسين.
(ترتيب الجولة/التحديثات محتاج حساب — بتغطي الهيكل والواجهة اللي تتأكد بدون حساب.)"""
import json
import re
import urllib.request

BASE = "https://alnokhba-centers-nine.vercel.app"
UA = {"User-Agent": "Mozilla/5.0 (g-check)"}


def fetch(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("utf-8", "ignore")


# 1) الإنجليزي بعد التبديل: مبدّل اللوجن بيقلب dir فورًا (متحقق لايف قبل كده — نعيد التأكيد)
#    وجوه التطبيق نفسه محتاج حساب — بيرجع للتقرير
html = fetch(f"{BASE}/login")
langs_ok = "English" in html or "العربية" in html
# 2) هيكل تحميل المدرسين: CardsSkeleton موجود في chunk التطبيق المنشور؟
PAT = r'(?:(?:https?://[^/"\'\\s]+)?/_next/|["\'(])(static/chunks/[^"\'\\)\s]+\.js)'
app_html = fetch(f"{BASE}/app")
seen, queue = set(), []
for m in re.findall(PAT, app_html):
    u = "/_next/" + m
    if u not in seen:
        seen.add(u); queue.append(u)
skeleton = greeted = 0
scanned = 0
while queue and scanned < 120:
    c = queue.pop(0)
    seen.add(c)
    try:
        js = fetch(BASE + c)
    except Exception:
        continue
    scanned += 1
    for m in re.findall(PAT, js):
        u = "/_next/" + m
        if u not in seen:
            seen.add(u); queue.append(u)
    if "jاري التحميل" in js or "جاري التحميل" in js:
        skeleton += 1
    if "تفاصيل المدرس" in js:
        greeted += 1

print(json.dumps({
    "loginLangToggleInHtml": langs_ok,
    "loadingFallbackInAppBundle": skeleton,
    "teacherDetailInBundle": greeted,
    "chunksScanned": scanned,
}, ensure_ascii=False))
