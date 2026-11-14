#!/usr/bin/env python3
"""Process the official iLearn Facebook emblem (اللوجو الرسمي — صفحة iLearnHelwan)
into the white-label brand asset set for the sold copy (آي ليرن):

  branding/ilearn/logo.png             circular emblem, transparent corners (in-app marks, print)
  branding/ilearn/logo-full.png        same emblem (AlNokhbaMark full variant slot)
  branding/ilearn/logo-mark.png        gold marks only (ring + monogram + text), transparent bg
  branding/ilearn/logo-mark-white.png  white silhouette (dark surfaces: staff screen)
  branding/ilearn/favicon.png          48x48 charcoal square with emblem
  branding/ilearn/apple-touch-icon.png 180x180
  branding/ilearn/icon-192.png         192x192 (PWA)
  branding/ilearn/icon-512.png         512x512 (PWA)
  branding/ilearn/icon-maskable-512.png maskable safe zone (emblem smaller on charcoal)
  branding/ilearn/center-logo-256.png  small optimized copy (DB data URL source)

Source is a circular gold-on-charcoal badge (JPEG 418x418), so instead of the
white-background flood fill used for teachers, we:
  1) detect the gold ring along the center row/column -> circle center + radius
  2) cut to RGBA with alpha ramp at the circle edge
  3) gold->white recolor for the dark-surface silhouette
  4) extract the exact gold/charcoal values for the Center DB colors
"""
from PIL import Image
from collections import deque
import base64
import os

SRC = "/tmp/ilearn_fb_720.png"
OUT = "/home/z/my-project/branding/ilearn"
DBG = "/tmp"

os.makedirs(OUT, exist_ok=True)

img = Image.open(SRC).convert("RGB")
w, h = img.size
px = img.load()


def goldish(p):
    r, g, b = p
    return r > 100 and r >= g > b and (r - b) > 40


# ---------- 1) detect the outer gold ring on center row/col ----------
row = h // 2
col = w // 2
gold_cols = [x for x in range(w) if goldish(px[x, row])]
gold_rows = [y for y in range(h) if goldish(px[col, y])]
if len(gold_cols) < 2 or len(gold_rows) < 2:
    raise SystemExit("ERROR: could not detect the gold ring — aborting")
left, right = min(gold_cols), max(gold_cols)
top, bot = min(gold_rows), max(gold_rows)
cx = (left + right) / 2
cy = (top + bot) / 2
r_out = max(right - left, bot - top) / 2
print(f"ring bbox: x[{left}..{right}] y[{top}..{bot}] -> center ({cx:.0f},{cy:.0f}) r≈{r_out:.0f}")

# ---------- 2) circular RGBA cut with soft edge ----------
r_in = r_out - 1.5  # alpha ramp zone
emblem = Image.new("RGBA", (w, h), (0, 0, 0, 0))
ep = emblem.load()
for y in range(h):
    for x in range(w):
        d = ((x - cx) ** 2 + (y - cy) ** 2) ** 0.5
        if d <= r_in:
            r, g, b = px[x, y]
            ep[x, y] = (r, g, b, 255)
        elif d <= r_out:
            r, g, b = px[x, y]
            a = int(255 * (r_out - d) / max(r_out - r_in, 0.001))
            ep[x, y] = (r, g, b, max(0, min(255, a)))
# tight bbox of the circle
x0, y0 = int(cx - r_out) - 2, int(cy - r_out) - 2
x1, y1 = int(cx + r_out) + 2, int(cy + r_out) + 2
emblem = emblem.crop((x0, y0, x1, y1))
print("emblem cut:", emblem.size)


# ---------- palette extraction (for Center DB colors) ----------
def avg_color(pred):
    rs = gs = bs = n = 0
    for y in range(0, emblem.height, 2):
        for x in range(0, emblem.width, 2):
            r, g, b, a = ep0[x, y] if (ep0 := emblem.load()) else (0, 0, 0, 0)
            if a > 200 and pred(r, g, b):
                rs += r; gs += g; bs += b; n += 1
    return (rs // n, gs // n, bs // n) if n else (0, 0, 0)


gold_avg = avg_color(lambda r, g, b: goldish((r, g, b)))
dark_avg = avg_color(lambda r, g, b: not goldish((r, g, b)) and r < 90)
hexify = lambda t: "#%02X%02X%02X" % t
print(f"palette: gold={hexify(gold_avg)} charcoal={hexify(dark_avg)}")

# brighter UI gold (brand gold tends to be ~#B49A54 — for buttons/links lift lightness)
gold_ui = tuple(min(255, int(c * 1.18)) for c in gold_avg)
print(f"ui gold suggestion: {hexify(gold_ui)}")

# ---------- 3) gold->white recolor + gold-only marks ----------
white = Image.new("RGBA", emblem.size, (0, 0, 0, 0))
goldonly = Image.new("RGBA", emblem.size, (0, 0, 0, 0))
wp, gp = white.load(), goldonly.load()
epx = emblem.load()
for y in range(emblem.height):
    for x in range(emblem.width):
        r, g, b, a = epx[x, y]
        if not a:
            continue
        if goldish((r, g, b)):
            wp[x, y] = (255, 255, 255, a)
            gp[x, y] = (r, g, b, a)


# ---------- variants ----------
def fit(im, max_dim):
    ratio = min(max_dim / im.width, max_dim / im.height, 1.0)
    return im.resize((max(1, int(im.width * ratio)), max(1, int(im.height * ratio))), Image.LANCZOS)


def save_opt(im, path, colors=255):
    q = im.quantize(colors=colors, method=Image.FASTOCTREE, dither=Image.FLOYDSTEINBERG)
    q.save(path, optimize=True)


logo = fit(emblem, 560)
save_opt(logo, f"{OUT}/logo.png")
save_opt(logo, f"{OUT}/logo-full.png")
save_opt(fit(goldonly, 560), f"{OUT}/logo-mark.png")
save_opt(fit(white, 560), f"{OUT}/logo-mark-white.png")

CHARCOAL = (30, 31, 34, 255) if dark_avg[0] < 40 else tuple(dark_avg) + (255,)


def square(size, im, fill_ratio, bg_rgb):
    canvas = Image.new("RGBA", (size, size), bg_rgb)
    avail = int(size * fill_ratio)
    ratio = min(avail / im.width, avail / im.height)
    nw, nh = max(1, int(im.width * ratio)), max(1, int(im.height * ratio))
    im2 = im.resize((nw, nh), Image.LANCZOS)
    canvas.alpha_composite(im2, ((size - nw) // 2, (size - nh) // 2))
    return canvas


square(48, emblem, 0.90, CHARCOAL).convert("RGB").save(f"{OUT}/favicon.png", optimize=True)
square(180, emblem, 0.86, CHARCOAL).convert("RGB").save(f"{OUT}/apple-touch-icon.png", optimize=True)
square(192, emblem, 0.84, CHARCOAL).convert("RGB").save(f"{OUT}/icon-192.png", optimize=True)
square(512, emblem, 0.84, CHARCOAL).convert("RGB").save(f"{OUT}/icon-512.png", optimize=True)
square(512, emblem, 0.62, CHARCOAL).convert("RGB").save(f"{OUT}/icon-maskable-512.png", optimize=True)

# small optimized copy for the DB data URL (login/portal/shell inline logo)
small = fit(emblem, 256)
pal = small.quantize(colors=255, method=Image.FASTOCTREE, dither=Image.FLOYDSTEINBERG)
pal.save(f"{OUT}/center-logo-256.png", optimize=True)

with open(f"{OUT}/center-logo-256.png", "rb") as f:
    data_url = "data:image/png;base64," + base64.b64encode(f.read()).decode()
with open("/home/z/my-project/scripts/ilearn-logo.json", "w") as f:
    f.write('{"dataUrl": "' + data_url + '"}\n')
print("scripts/ilearn-logo.json written (data URL for the seed)")

# dark/light composites for the visual check
for name, bgc in (("dark", (11, 27, 79)), ("charcoal", dark_avg), ("light", (255, 255, 255))):
    comp = Image.new("RGB", (500, 190), bgc)
    comp.paste(fit(emblem, 170), (8, 10), fit(emblem, 170))
    comp.paste(fit(white, 170), (186, 10), fit(white, 170))
    comp.paste(fit(goldonly, 170), (322, 10), fit(goldonly, 170))
    comp.save(f"{DBG}/ilearn_brand_check_{name}.png")
print("debug composites: /tmp/ilearn_brand_check_*.png")

print("\nsaved:")
for f in sorted(os.listdir(OUT)):
    print(f"  {f:28s} {os.path.getsize(os.path.join(OUT, f)):>8,} bytes")

print("\nCenter colors for the seed:")
print(f"  primaryColor   = {hexify(gold_ui)}  (UI gold)")
print(f"  secondaryColor = {hexify(dark_avg)}  (charcoal from the emblem)")
