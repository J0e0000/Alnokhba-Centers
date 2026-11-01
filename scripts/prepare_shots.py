#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
تجهيز سكرين شوتات النخبة للبروشور والفيديو (نسخة نهائية):
- قص كروم المتصفح والمناطق الفارغة
- تخفية رقم التليفون الحقيقي في شاشة الطلاب بمكانه الدقيق (OCR verified)
"""
from PIL import Image, ImageFilter
import os

UP = "/home/z/my-project/upload"
OUT = "/home/z/my-project/scripts/showcase_build/images"
os.makedirs(OUT, exist_ok=True)

SRC = {
    "login":      f"{UP}/pasted_image_1792125922173.png",  # صفحة الدخول
    "portal":     f"{UP}/pasted_image_1792433180857.png",  # بورتال الطالب — مسار الحصص + حصص اليوم
    "qr":         f"{UP}/pasted_image_1790925370902.png",  # البطاقة/كود QR
    "wallet":     f"{UP}/pasted_image_1790882890999.png",  # C Wallet
    "groups":     f"{UP}/pasted_image_1791373621945.png",  # جروبات ومواعيد
    "attendance": f"{UP}/pasted_image_1791457135034.png",  # شاشة الحضور
    "students":   f"{UP}/pasted_image_1792050960127.png",  # إدارة الطلاب + مودال (فيه تليفون)
    "site":       f"{UP}/pasted_image_1793504597442.png",  # موقع السنتر — المدرسين
    "enroll":     f"{UP}/pasted_image_1793518678886.png",  # مودال التسجيل أونلاين
}

CROPS = {
    "login":      (0.26, 0.10, 0.76, 0.86),
    "portal":     (0.27, 0.16, 0.79, 0.92),
    "qr":         (0.40, 0.10, 0.84, 0.88),
    "wallet":     (0.25, 0.08, 0.80, 0.70),
    "groups":     (0.16, 0.33, 0.88, 0.63),
    "attendance": (0.30, 0.10, 1.00, 0.62),
    "students":   (0.14, 0.10, 1.00, 0.42),
    "site":       (0.10, 0.10, 0.90, 0.88),
    "enroll":     (0.28, 0.06, 0.74, 0.92),
}

def blur_region(im, box, radius=12):
    region = im.crop(box).filter(ImageFilter.GaussianBlur(radius))
    im.paste(region, box)
    return im

report = {}
for name, path in SRC.items():
    im = Image.open(path).convert("RGB")
    W, H = im.size
    l, t, r, b = CROPS[name]
    crop = im.crop((int(l*W), int(t*H), int(r*W), int(b*H)))

    if name == "students":
        # الرقم 0101469636 — OCR bbox في الصورة الأصلية: (991,286)-(1097,298)
        # القص يبدأ من (0.14W, 0.10H) = (269, 108)
        x0, y0 = int(0.14*W), int(0.10*H)
        pad = 18
        box = (991 - x0 - pad, 286 - y0 - pad*2, 1097 - x0 + pad, 298 - y0 + pad*2)
        box = (max(0, box[0]), max(0, box[1]), min(crop.width, box[2]), min(crop.height, box[3]))
        crop = blur_region(crop, box)
        report[name] = f"{crop.width}x{crop.height} — phone blurred @ {box}"

    crop.save(f"{OUT}/{name}.png")
    report.setdefault(name, f"{crop.width}x{crop.height}")

for k, v in report.items():
    print(k, "→", v)
