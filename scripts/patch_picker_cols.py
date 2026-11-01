#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""عمود واحد في الشاشات الأصغر من 420px عشان أسماء المدرسين ما تتقطعش"""
import io

PATH = "/home/z/my-project/src/components/nokhba/center-enroll.tsx"
src = io.open(PATH, encoding="utf-8").read()

old = '<div className={`grid gap-2 ${cols === 3 ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2"}`}>'
new = '<div className={`grid gap-2 ${cols === 3 ? "grid-cols-1 min-[420px]:grid-cols-2 sm:grid-cols-3" : "grid-cols-1 min-[420px]:grid-cols-2"}`}>'
assert old in src, "grid line not found"
src = src.replace(old, new, 1)

io.open(PATH, "w", encoding="utf-8").write(src)
print("OK — grid: 1 col below 420px")
