#!/usr/bin/env python3
"""Inventory all image files in the project, grouped by directory, with sizes."""
import json
import os
from collections import defaultdict

ROOT = "/home/z/my-project"
IMG_EXT = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".svg", ".ico", ".avif"}
SKIP_DIRS = {".git", "node_modules", ".next", ".vercel", ".turbo", "dist", ".cache"}

result = []
for dirpath, dirnames, filenames in os.walk(ROOT):
    # skip heavy/irrelevant dirs
    dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
    for fn in filenames:
        ext = os.path.splitext(fn)[1].lower()
        if ext in IMG_EXT:
            p = os.path.join(dirpath, fn)
            try:
                size = os.path.getsize(p)
            except OSError:
                continue
            rel = os.path.relpath(p, ROOT)
            result.append({"path": rel, "size": size})

# group by top-level directory (first path component; 'root' for files at top)
groups = defaultdict(lambda: {"count": 0, "bytes": 0, "files": []})
for r in result:
    top = r["path"].split(os.sep)[0]
    g = groups[top]
    g["count"] += 1
    g["bytes"] += r["size"]
    g["files"].append(r)

def human(n):
    for u in ["B", "KB", "MB", "GB"]:
        if n < 1024:
            return f"{n:.1f}{u}"
        n /= 1024
    return f"{n:.1f}TB"

print(f"TOTAL: {len(result)} images, {human(sum(r['size'] for r in result))}")
print("=" * 72)
for top in sorted(groups, key=lambda t: -groups[t]["bytes"]):
    g = groups[top]
    print(f"\n### {top}  —  {g['count']} files, {human(g['bytes'])}")
    # show largest 12 files per group
    for f in sorted(g["files"], key=lambda x: -x["size"])[:12]:
        print(f"   {human(f['size']):>9}  {f['path']}")
    if g["count"] > 12:
        print(f"   ... and {g['count'] - 12} more")

with open("/home/z/my-project/scripts/image_inventory.json", "w") as fp:
    json.dump(result, fp, indent=1)
print("\nsaved -> scripts/image_inventory.json")
