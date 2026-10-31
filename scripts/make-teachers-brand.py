#!/usr/bin/env python3
"""Process the Teachers Center logo (upload/teachers logo.jpg) into the
white-label brand asset set for the sold copy (سنتر تيتشرز):

  branding/teachers/logo.png            transparent full emblem (in-app marks, print)
  branding/teachers/logo-full.png       same emblem (AlNokhbaMark full variant slot)
  branding/teachers/logo-mark-white.png white silhouette (dark surfaces: staff screen)
  branding/teachers/favicon.png         48x48 solid white square
  branding/teachers/apple-touch-icon.png 180x180 solid white square
  branding/teachers/icon-192.png        192x192 (PWA)
  branding/teachers/icon-512.png        512x512 (PWA)
  branding/teachers/icon-maskable-512.png maskable safe zone
  branding/teachers/center-logo-256.png small optimized copy (DB data URL)

Strategy: flood-fill the white background from the 4 edges (same approach as
apply-logo.py for the AlNokhba logo) -> content bbox -> variants.
"""
from PIL import Image
from collections import deque
import os, sys

SRC = "/home/z/my-project/upload/teachers logo.jpg"
OUT = "/home/z/my-project/branding/teachers"
DBG = "/tmp"

os.makedirs(OUT, exist_ok=True)

img = Image.open(SRC).convert("RGB")
w, h = img.size
px = img.load()

# ---------- 1) flood fill white background from the edges ----------
def bg_like(p):
    r, g, b = p
    return r >= 242 and g >= 242 and b >= 242 and abs(r - g) < 14 and abs(g - b) < 14

bg = [[False] * w for _ in range(h)]
dq = deque()
for x in range(w):
    for y in (0, h - 1):
        if bg_like(px[x, y]) and not bg[y][x]:
            bg[y][x] = True; dq.append((x, y))
for y in range(h):
    for x in (0, w - 1):
        if bg_like(px[x, y]) and not bg[y][x]:
            bg[y][x] = True; dq.append((x, y))
while dq:
    x, y = dq.popleft()
    for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
        if 0 <= nx < w and 0 <= ny < h and not bg[ny][nx] and bg_like(px[nx, ny]):
            bg[ny][nx] = True; dq.append((nx, ny))

content = sum(1 for y in range(h) for x in range(w) if not bg[y][x])
print(f"image {w}x{h} — background flood-filled, content pixels: {content} ({100*content/(w*h):.1f}%)")
if content < w * h * 0.05:
    print("ERROR: background ate too much — aborting"); sys.exit(1)

# ---------- 2) content bbox ----------
rows = [sum(1 for x in range(w) if not bg[y][x]) for y in range(h)]
cols = [sum(1 for y in range(h) if not bg[y][x]) for x in range(w)]
ys = [y for y in range(h) if rows[y] > 2]
xs = [x for x in range(w) if cols[x] > 2]
top, bot, left, right = min(ys), max(ys), min(xs), max(xs)
print(f"content bbox: x[{left}..{right}] y[{top}..{bot}] ({right-left+1}x{bot-top+1})")

# ---------- 3) cut to RGBA with soft edge on near-white boundary pixels ----------
def cut(x0, y0, x1, y1, pad=2):
    cw, ch = x1 - x0 + 1, y1 - y0 + 1
    out = Image.new("RGBA", (cw + 2 * pad, ch + 2 * pad), (0, 0, 0, 0))
    op = out.load()
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            if bg[y][x]:
                continue
            r, g, b = px[x, y]
            # soften the halo: opaque pixel touching transparency that is near-white
            near_edge = (
                (x > 0 and bg[y][x - 1]) or (x < w - 1 and bg[y][x + 1])
                or (y > 0 and bg[y - 1][x]) or (y < h - 1 and bg[y + 1][x])
            )
            a = 150 if (near_edge and r >= 235 and g >= 235 and b >= 235) else 255
            op[x - x0 + pad, y - y0 + pad] = (r, g, b, a)
    return out

emblem = cut(left, top, right, bot)
print("emblem cut:", emblem.size)

# ---------- 4) variants ----------
def fit(im, max_dim):
    r = min(max_dim / im.width, max_dim / im.height, 1.0)
    return im.resize((max(1, int(im.width * r)), max(1, int(im.height * r))), Image.LANCZOS)

def save_opt(im, path, colors=255):
    """palette-quantized PNG with alpha — ~3x smaller, visually identical at UI sizes"""
    q = im.quantize(colors=colors, method=Image.FASTOCTREE, dither=Image.FLOYDSTEINBERG)
    q.save(path, optimize=True)

logo = fit(emblem, 560)
save_opt(logo, f"{OUT}/logo.png")
save_opt(logo, f"{OUT}/logo-full.png")

# white silhouette for dark surfaces
white = Image.new("RGBA", emblem.size, (0, 0, 0, 0))
wp = white.load(); ep = emblem.load()
for y in range(emblem.height):
    for x in range(emblem.width):
        r, g, b, a = ep[x, y]
        if a:
            wp[x, y] = (255, 255, 255, a)
save_opt(fit(white, 560), f"{OUT}/logo-mark-white.png")

def square(size, im, fill_ratio, bg_rgb=(255, 255, 255, 255)):
    canvas = Image.new("RGBA", (size, size), bg_rgb)
    avail = int(size * fill_ratio)
    r = min(avail / im.width, avail / im.height)
    nw, nh = max(1, int(im.width * r)), max(1, int(im.height * r))
    im2 = im.resize((nw, nh), Image.LANCZOS)
    canvas.alpha_composite(im2, ((size - nw) // 2, (size - nh) // 2))
    return canvas

square(48, emblem, 0.86).convert("RGB").save(f"{OUT}/favicon.png", optimize=True)
square(180, emblem, 0.80).convert("RGB").save(f"{OUT}/apple-touch-icon.png", optimize=True)
square(192, emblem, 0.78).convert("RGB").save(f"{OUT}/icon-192.png", optimize=True)
square(512, emblem, 0.78).convert("RGB").save(f"{OUT}/icon-512.png", optimize=True)
square(512, emblem, 0.56).convert("RGB").save(f"{OUT}/icon-maskable-512.png", optimize=True)

# small optimized copy for the DB data URL (login/portal/shell inline logo)
small = fit(emblem, 256)
pal = small.quantize(colors=255, method=Image.FASTOCTREE, dither=Image.FLOYDSTEINBERG)
pal.save(f"{OUT}/center-logo-256.png", optimize=True)

print("\nsaved:")
for f in sorted(os.listdir(OUT)):
    print(f"  {f:28s} {os.path.getsize(os.path.join(OUT, f)):>8,} bytes")

# ---------- 5) debug composites for visual check ----------
for name, bgc in (("dark", (11, 27, 79)), ("light", (255, 255, 255))):
    comp = Image.new("RGB", (340, 170), bgc)
    a = fit(emblem, 150)
    comp.paste(a, (10, 10), a)
    wv = fit(white, 150)
    comp.paste(wv, (175, 10), wv)
    comp.save(f"{DBG}/brand_check_{name}.png")
print("debug composites: /tmp/brand_check_dark.png /tmp/brand_check_light.png")
