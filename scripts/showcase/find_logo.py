#!/usr/bin/env python3
"""Locate the MONOCHROME (WHITE) logo tile (navy #0B1B4F rounded rect) on the
brand sheet by scanning pixel colors, then re-crop it cleanly."""
from PIL import Image
img = Image.open("/home/z/my-project/upload/AlNokhba Management Brand System.png").convert("RGB")
W, H = img.size
px = img.load()

def is_navy(c, tol=28):
    return abs(c[0]-11) < tol and abs(c[1]-27) < tol and abs(c[2]-79) < tol

# Scan horizontal runs of navy at several y positions in lower half
for y in range(620, 880, 20):
    runs, start = [], None
    for x in range(W):
        if is_navy(px[x, y]):
            if start is None: start = x
        else:
            if start is not None and x-start > 60: runs.append((start, x))
            start = None
    if start is not None and W-start > 60: runs.append((start, W))
    if runs: print(f"y={y}: navy runs {runs}")

