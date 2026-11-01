#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""تحويل woff2 → ttf لاستخدامها في PIL"""
from fontTools.ttLib import TTFont
import os

SRC = "/home/z/my-project/scripts/showcase_build/images"
OUT = "/tmp/nkvideo/fonts"
os.makedirs(OUT, exist_ok=True)

pairs = [
    ("plex-ar-400.woff2", "plex-ar-400.ttf"),
    ("plex-ar-500.woff2", "plex-ar-500.ttf"),
    ("plex-ar-700.woff2", "plex-ar-700.ttf"),
    ("plex-lt-400.woff2", "plex-lt-400.ttf"),
    ("plex-lt-700.woff2", "plex-lt-700.ttf"),
]
for src, dst in pairs:
    f = TTFont(f"{SRC}/{src}")
    f.flavor = None
    f.save(f"{OUT}/{dst}")
    print("converted", dst)
