#!/usr/bin/env python3
"""Prepare real AlNokhba screenshots for the showcase PDF.
- Crops browser chrome / taskbar / phone status bars (careful cropping only).
- Blurs personal data (names, phones, tenant IDs) and error toasts.
- Cuts logo assets from the brand sheet.
Output: /home/z/my-project/scripts/showcase/assets/shots/
"""
from PIL import Image, ImageFilter, ImageEnhance
import os

UP = "/home/z/my-project/upload"
OUT = "/home/z/my-project/scripts/showcase/assets/shots"
os.makedirs(OUT, exist_ok=True)

def blur_region(img, box, radius=22, darken=0.0):
    """Blur a region of the image in place (box = l,t,r,b)."""
    l, t, r, b = box
    region = img.crop((l, t, r, b))
    region = region.filter(ImageFilter.GaussianBlur(radius))
    if darken:
        region = ImageEnhance.Brightness(region).enhance(1 - darken)
    img.paste(region, (l, t))

def crop_save(src, dst, crop, blurs=None, radius=22):
    img = Image.open(src).convert("RGB")
    if blurs:
        for b in blurs:
            blur_region(img, b["box"], radius=b.get("radius", radius))
    img = img.crop(crop)
    img.save(dst, "PNG", optimize=True)
    print(f"{os.path.basename(dst)}: {img.size[0]}x{img.size[1]}  {os.path.getsize(dst)//1024}KB")

# ---------- Desktop shots: crop (0,110,1920,1020) removes Chrome UI + taskbar ----------
D = (0, 110, 1920, 1020)

# 1. Dashboard — blur tenant name block + manager chip
crop_save(f"{UP}/pasted_image_1792433180857.png", f"{OUT}/dashboard.png", D, blurs=[
    {"box": (1415, 118, 1678, 182)},   # "QAE1 سنتر الجودة 99 / بوتكال العصر"
    {"box": (452, 120, 658, 180)},     # "QAE1 qae-mgr-99" chip + avatar
])

# 2. Groups / session detail — clean, no blur
crop_save(f"{UP}/pasted_image_1791373622354.png", f"{OUT}/groups.png", D)

# 3. Teacher wallet (فلووسي) — blur odd tenant subtitle "بوتكال العمرس"
crop_save(f"{UP}/pasted_image_1790882890999.png", f"{OUT}/wallet.png", D, blurs=[
    {"box": (1095, 138, 1225, 172)},
])

# 4. Teacher directory (نخبة المدرسين) — public info, clean
crop_save(f"{UP}/pasted_image_1793504597442.png", f"{OUT}/teachers.png", D)

# 5. Registration modal — tight crop on the modal card only; blur phone value
crop_save(f"{UP}/pasted_image_1792050960127.png", f"{OUT}/register.png",
          (641, 216, 1270, 1018), blurs=[
    {"box": (962, 262, 1160, 322)},    # موبايل ولي الأمر value 01014996636
])

# 6. Emergency / backup — blur error toast
crop_save(f"{UP}/pasted_image_1792243453834.png", f"{OUT}/backup.png", D, blurs=[
    {"box": (718, 124, 1194, 214)},
])

# 7. Login — blur error toast + prefilled username
crop_save(f"{UP}/pasted_image_1792125922173.png", f"{OUT}/login.png", D, blurs=[
    {"box": (726, 122, 1200, 220)},    # toast "اسم المستخدم أو كلمة السر غلط"
    {"box": (712, 420, 880, 472)},     # "qae-mgr-99" text inside field
])

# ---------- Mobile shot: remove Android status bar + Chrome UI ----------
crop_save(f"{UP}/Screenshot_20261027-193939.jpg", f"{OUT}/mobile.png", (0, 255, 1080, 2410))

# ---------- Logo cuts from brand sheet (1536x1024) ----------
# Monochrome white tile (navy #0B1B4F bg + white logo) -> seamless on navy pages
crop_save(f"{UP}/AlNokhba Management Brand System.png", f"{OUT}/logo_white.png",
          (556, 650, 737, 748))
# Full-color horizontal primary logo (white bg) -> spare asset
crop_save(f"{UP}/AlNokhba Management Brand System.png", f"{OUT}/logo_color.png",
          (72, 92, 772, 296))

print("DONE")
