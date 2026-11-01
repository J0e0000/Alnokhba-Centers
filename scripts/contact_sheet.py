#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""contact sheets مصغرات معنونة لكل الصور المرفوعة"""
from PIL import Image, ImageDraw, ImageFont
import os, glob

UP = "/home/z/my-project/upload"
OUT = "/tmp/nk-showcase"
os.makedirs(OUT, exist_ok=True)

files = sorted(glob.glob(f"{UP}/pasted_image_*.png") + glob.glob(f"{UP}/Screenshot_*.jpg"))
print("total:", len(files))

TH_W, TH_H, LABEL_H = 620, 350, 34
COLS = 4
PER_SHEET = 12

try:
    font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 22)
except Exception:
    font = ImageFont.load_default()

sheets = []
for i in range(0, len(files), PER_SHEET):
    batch = files[i:i+PER_SHEET]
    rows = (len(batch) + COLS - 1) // COLS
    sheet = Image.new("RGB", (COLS*TH_W, rows*(TH_H+LABEL_H)), "#e8ecf2")
    d = ImageDraw.Draw(sheet)
    for j, f in enumerate(batch):
        col, row = j % COLS, j // COLS
        idx = i + j
        im = Image.open(f).convert("RGB")
        im.thumbnail((TH_W-12, TH_H-12))
        x = col*TH_W + (TH_W-im.width)//2
        y = row*(TH_H+LABEL_H) + (TH_H-im.height)//2
        sheet.paste(im, (x, y))
        d.text((col*TH_W+14, row*(TH_H+LABEL_H)+TH_H+4), f"#{idx}: {os.path.basename(f)[:38]}", fill="#111", font=font)
    name = f"{OUT}/sheet_{len(sheets)+1}.png"
    sheet.save(name)
    sheets.append(name)
    print("saved", name, sheet.size)
