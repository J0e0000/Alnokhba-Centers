#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
أصول الفيديو: كروت البراند + كابشنز عربية شفافة (1920×1080 RGBA) بخط IBM Plex Sans Arabic
"""
from PIL import Image, ImageDraw, ImageFont
import os

F = "/tmp/nkvideo/fonts"
OUT = "/tmp/nkvideo/assets"
os.makedirs(OUT, exist_ok=True)

NAVY = (13, 24, 48)
NAVY2 = (16, 30, 58)
BLUE = (42, 82, 152)
BLUE_L = (74, 122, 199)
LIGHT = (220, 230, 245)
WHITE = (255, 255, 255)
GREY = (150, 165, 190)

f_ar_700_84 = ImageFont.truetype(f"{F}/plex-ar-700.ttf", 84)
f_ar_700_64 = ImageFont.truetype(f"{F}/plex-ar-700.ttf", 64)
f_ar_700_52 = ImageFont.truetype(f"{F}/plex-ar-700.ttf", 52)
f_ar_500_44 = ImageFont.truetype(f"{F}/plex-ar-500.ttf", 44)
f_ar_700_120 = ImageFont.truetype(f"{F}/plex-ar-700.ttf", 120)
f_lt_700_150 = ImageFont.truetype(f"{F}/plex-lt-700.ttf", 150)
f_lt_700_40 = ImageFont.truetype(f"{F}/plex-lt-700.ttf", 40)
f_ar_500_30 = ImageFont.truetype(f"{F}/plex-ar-500.ttf", 30)

W, H = 1920, 1080

def grad_bg():
    """خلفية كحلية متدرجة + خطوط شبكة خفيفة"""
    im = Image.new("RGB", (W, H), NAVY)
    d = ImageDraw.Draw(im, "RGBA")
    for y in range(H):
        t = y / H
        r = int(NAVY[0] + (NAVY2[0]-NAVY[0]) * t)
        g = int(NAVY[1] + (NAVY2[1]-NAVY[1]) * t)
        b = int(NAVY[2] + (NAVY2[2]-NAVY[1] if False else NAVY2[2]-NAVY[2]) * t)
        d.line([(0, y), (W, y)], fill=(r, g, b))
    # شبكة خفيفة
    for x in range(0, W, 96):
        d.line([(x, 0), (x, H)], fill=(255, 255, 255, 7), width=1)
    for y in range(0, H, 96):
        d.line([(0, y), (W, y)], fill=(255, 255, 255, 7), width=1)
    # توهج زاوية
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([W-700, -300, W+300, 500], fill=(42, 82, 152, 60))
    gd.ellipse([-350, H-420, 450, H+380], fill=(74, 122, 199, 42))
    im = Image.alpha_composite(im.convert("RGBA"), glow).convert("RGB")
    return im

def center_text(d, xy, text, font, fill, anchor="mm"):
    d.text(xy, text, font=font, fill=fill, anchor=anchor, direction="rtl" if any('\u0600' <= c <= '\u06FF' for c in text) else "ltr")

# ============ 1) كرت الافتتاح ============
im = grad_bg()
d = ImageDraw.Draw(im)
d.text((W//2, 380), "ALNOKHBA", font=f_lt_700_150, fill=WHITE, anchor="mm", direction="ltr")
d.text((W//2, 530), "SYSTEM", font=f_lt_700_150, fill=BLUE_L, anchor="mm", direction="ltr")
d.line([(W//2-260, 640), (W//2+260, 640)], fill=BLUE, width=3)
center_text(d, (W//2, 740), "منظومة إدارة سنترات التعليم", f_ar_500_44, LIGHT)
center_text(d, (W//2, 950), "ALNOKHBA MANAGEMENT · 2026", f_lt_700_40, GREY)
im.save(f"{OUT}/brand_open.png")

# ============ 2) كرت الختام ============
im = grad_bg()
d = ImageDraw.Draw(im)
center_text(d, (W//2, 400), "نظام عملي وبسيط", f_ar_700_84, WHITE)
center_text(d, (W//2, 510), "لإدارة السنتر — من أول تسجيل الطالب لآخر جنيه", f_ar_700_64, LIGHT)
d.line([(W//2-260, 620), (W//2+260, 620)], fill=BLUE, width=3)
d.text((W//2, 760), "ALNOKHBA  SYSTEM", font=f_lt_700_40, fill=BLUE_L, anchor="mm", direction="ltr")
im.save(f"{OUT}/brand_close.png")

# ============ 3) كابشنز شفافة (فوق الشوتات) ============
CAPTIONS = {
    "cap_login":      "كل شغل سنترك — في مكان واحد",
    "cap_portal":     "الطالب بيتابع يومه وحصصه من بورتاله",
    "cap_wallet":     "C Wallet — حساب كل طالب بالمللي",
    "cap_groups":     "كل جروب بموعده وقاعته ومدرسه",
    "cap_attendance": "الحضور في ثواني — QR أو كود",
    "cap_students":   "طالب جديد جاهز في دقيقة",
    "cap_site":       "سنترك على النت — والطالب بيسجل نفسه",
}
for name, txt in CAPTIONS.items():
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    fnt = f_ar_700_64 if len(txt) < 34 else f_ar_700_52
    # شريط سفلي شبه شفاف
    bar_h = 170
    d.rectangle([0, H-bar_h, W, H], fill=(10, 18, 38, 175))
    d.line([(0, H-bar_h), (W, H-bar_h)], fill=(74, 122, 199, 220), width=3)
    # نقطة زرقاء + النص
    d.ellipse([W-1240, H-bar_h//2-9, W-1222, H-bar_h//2+9], fill=(74, 122, 199, 255)) if False else None
    d.text((W//2, H-bar_h//2-4), txt, font=fnt, fill=WHITE, anchor="mm", direction="rtl")
    layer.save(f"{OUT}/{name}.png")

print("assets done:", sorted(os.listdir(OUT)))
