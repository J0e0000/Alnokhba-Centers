#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""قصاصات عالية الدقة للشاشات الحرجة — للفحص والبيانات الحساسة"""
from PIL import Image, ImageDraw, ImageFont
import os

UP = "/home/z/my-project/upload"
OUT = "/tmp/nk-showcase"
os.makedirs(OUT, exist_ok=True)

F = {
    "9": f"{UP}/pasted_image_1791385338533.png",   # تقرير غياب
    "23": f"{UP}/pasted_image_1792243453834.png",  # admin groups light
    "14": f"{UP}/pasted_image_1792050960127.png",  # dark schedule board
    "25": f"{UP}/pasted_image_1793504597442.png",  # لجنة المراجعة
    "4": f"{UP}/pasted_image_1790882890999.png",   # wallet balance
    "6": f"{UP}/pasted_image_1791053852607.png",   # شحن رصيد
    "7": f"{UP}/pasted_image_1791373621945.png",   # transactions
    "8": f"{UP}/pasted_image_1791373622354.png",   # بطاقة رقمية
    "24": f"{UP}/pasted_image_1792433180857.png",  # portal home
}

# (key, crop box l,t,r,b normalized 0-1)
CROPS_A = [
    ("9", (0.0, 0.0, 1.0, 0.55)),
    ("23", (0.0, 0.0, 1.0, 0.55)),
    ("14", (0.0, 0.0, 1.0, 0.55)),
    ("25", (0.0, 0.0, 1.0, 0.55)),
]
CROPS_B = [
    ("4", (0.25, 0.10, 0.80, 0.95)),
    ("6", (0.25, 0.10, 0.80, 0.95)),
    ("7", (0.25, 0.10, 0.80, 0.95)),
    ("8", (0.30, 0.08, 0.75, 0.95)),
    ("24", (0.28, 0.10, 0.75, 0.95)),
]

W = 1500
try:
    font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 24)
except Exception:
    font = ImageFont.load_default()

def build(crops, name):
    imgs = []
    for k, (l, t, r, b) in crops:
        im = Image.open(F[k]).convert("RGB")
        w, h = im.size
        c = im.crop((int(l*w), int(t*h), int(r*w), int(b*h)))
        scale = W / c.width
        c = c.resize((W, int(c.height*scale)))
        imgs.append((k, c))
    total_h = sum(c.height + 40 for _, c in imgs)
    sheet = Image.new("RGB", (W, total_h), "#dde3ea")
    d = ImageDraw.Draw(sheet)
    y = 0
    for k, c in imgs:
        d.rectangle([0, y, W, y+34], fill="#0f1e3d")
        d.text((12, y+4), f"#{k}", fill="#fff", font=font)
        sheet.paste(c, (0, y+36))
        y += c.height + 40
    sheet.save(f"{OUT}/{name}")
    print("saved", name, sheet.size)

build(CROPS_A, "crops_A.png")
build(CROPS_B, "crops_B.png")
