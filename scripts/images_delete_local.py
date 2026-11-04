#!/usr/bin/env python3
"""Delete local images that are backed up on gofile.
KEEP: public/, branding/, .ref-alnokhba/ (system runtime assets — deleting breaks the site).
Everything else in the inventory is deleted."""
import json
import os

ROOT = "/home/z/my-project"
inv = json.load(open("/home/z/my-project/scripts/image_inventory.json"))
KEEP_PREFIX = ("public/", "branding/", ".ref-alnokhba/")

deleted, kept, freed = 0, 0, 0
errors = []
for r in inv:
    p = r["path"]
    if p.startswith(KEEP_PREFIX):
        kept += 1
        continue
    full = os.path.join(ROOT, p)
    try:
        if os.path.exists(full):
            os.remove(full)
            deleted += 1
            freed += r["size"]
        else:
            errors.append(f"missing: {p}")
    except OSError as e:
        errors.append(f"{p}: {e}")

def h(n):
    for u in ["B", "KB", "MB", "GB"]:
        if n < 1024:
            return f"{n:.1f}{u}"
        n /= 1024
    return f"{n:.1f}TB"

print(f"deleted: {deleted} images, freed {h(freed)}")
print(f"kept (system): {kept} images")
if errors:
    print(f"errors: {len(errors)}")
    for e in errors[:10]:
        print(" ", e)
