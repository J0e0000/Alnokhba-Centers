#!/usr/bin/env python3
"""Compose Ken Burns background frames (2400x1350) for the showcase video."""
from PIL import Image, ImageDraw, ImageFilter
import os

SHOTS = "/home/z/my-project/scripts/showcase/assets/shots"
OUT = "/home/z/my-project/scripts/showcase/video/bg"
os.makedirs(OUT, exist_ok=True)
W, H = 2400, 1350

def rounded_shadow_card(img, radius=36, pad=10, shadow_blur=40, shadow_alpha=70):
    """Add rounded corners + soft drop shadow to an image, return RGBA with margin."""
    m = shadow_blur * 2
    w, h = img.size
    card = Image.new("RGBA", (w + m*2, h + m*2), (0, 0, 0, 0))
    # shadow
    sh = Image.new("RGBA", card.size, (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle([m, m+shadow_blur//2, m+w, m+h+shadow_blur//2],
                                         radius, fill=(11, 27, 79, shadow_alpha))
    sh = sh.filter(ImageFilter.GaussianBlur(shadow_blur))
    card = Image.alpha_composite(card, sh)
    # rounded image
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, w, h], radius, fill=255)
    card.paste(img, (m, m), mask)
    return card

def light_bg():
    bg = Image.new("RGB", (W, H), "#F7F9FD")
    d = ImageDraw.Draw(bg, "RGBA")
    # subtle brand geometry: thin blue frame + soft blue wash top-left
    d.ellipse([-300, -300, 500, 500], fill=(37, 99, 235, 10))
    d.ellipse([W-500, H-500, W+300, H+300], fill=(16, 185, 129, 8))
    d.rectangle([60, 60, W-60, H-60], outline=(37, 99, 235, 45), width=2)
    return bg

def place_fit(bg, img, box_w, box_h, cx, cy):
    """Scale img to fit box, paste centered at (cx, cy)."""
    r = min(box_w / img.width, box_h / img.height)
    nw, nh = int(img.width * r), int(img.height * r)
    im2 = img.resize((nw, nh), Image.LANCZOS)
    card = rounded_shadow_card(im2.convert("RGB"))
    bg.paste(card, (int(cx - card.width/2), int(cy - card.height/2)), card)

def feature_scene(shot, box_w=2000, box_h=960, cy=600):
    bg = light_bg()
    img = Image.open(f"{SHOTS}/{shot}")
    place_fit(bg, img, box_w, box_h, W/2, cy)
    return bg

# --- Feature scenes on light bg (caption zone reserved at bottom) ---
feature_scene("dashboard.png").save(f"{OUT}/s2_dashboard.png")
feature_scene("groups.png").save(f"{OUT}/s3_groups.png")
feature_scene("wallet.png").save(f"{OUT}/s4_wallet.png")
feature_scene("teachers.png").save(f"{OUT}/s5_portal.png")
feature_scene("backup.png").save(f"{OUT}/s8_backup.png")

# register: portrait shot slightly left, caption right side bottom
bg = light_bg()
reg = Image.open(f"{SHOTS}/register.png")
place_fit(bg, reg, 640, 900, W/2 - 40, 580)
bg.save(f"{OUT}/s7_register.png")

# mobile: NAVY bg, phone centered (visual rhythm break)
bg = Image.new("RGB", (W, H), "#0B1B4F")
d = ImageDraw.Draw(bg, "RGBA")
d.ellipse([-350, -350, 550, 550], fill=(37, 99, 235, 26))
d.ellipse([W-550, H-550, W+350, H+350], fill=(16, 185, 129, 18))
d.rectangle([60, 60, W-60, H-60], outline=(37, 99, 235, 90), width=2)
mob = Image.open(f"{SHOTS}/mobile.png")
place_fit(bg, mob, 620, 1120, W/2, 590)
bg.save(f"{OUT}/s6_mobile.png")

print("feature bg frames done")
