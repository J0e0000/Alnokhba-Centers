#!/usr/bin/env python3
"""تجهيز أصول اللوجو المعتمد — نسخ الـSVG إلى public/brand وتوليد الأيقونات من الـtile."""
import shutil, os
from PIL import Image

ROOT = "/home/z/my-project"
SRC = f"{ROOT}/scratch/logo-set/set"
BRAND = f"{ROOT}/public/brand"
os.makedirs(BRAND, exist_ok=True)

# 1) كل الـSVGs للبراند (متجهات = المصدر الأول)
for f in os.listdir(f"{SRC}/svg"):
    if f.endswith(".svg"):
        shutil.copy(f"{SRC}/svg/{f}", f"{BRAND}/{f}")
print("svg copied:", sorted(os.listdir(BRAND)))

# 2) الأيقونات من الـtile (1024×1024) — نفس التسميات القديمة مع bump نسخة
tile = Image.open(f"{SRC}/png/alnokhba-mgmt-icon-tile.png").convert("RGBA")
def save(im, name):
    im.save(f"{ROOT}/public/{name}", optimize=True)
    print(name, im.size, os.path.getsize(f'{ROOT}/public/{name}')//1024, "KB")

save(tile.resize((512, 512), Image.LANCZOS), "icon-512.png")
save(tile.resize((512, 512), Image.LANCZOS), "icon-maskable-512.png")  # tile كامل الهوامش آمن للماسك
save(tile.resize((192, 192), Image.LANCZOS), "icon-192.png")
save(tile.resize((180, 180), Image.LANCZOS), "apple-touch-icon.png")
save(tile.resize((64, 64), Image.LANCZOS), "favicon.png")
print("done")
