#!/usr/bin/env python3
"""Prepare per-category image file lists for gofile backup zips.
Categories: qae, scratch, scripts, upload, download (images only).
Keep dirs excluded: public/, branding/, .ref-alnokhba/ (system assets)."""
import json
import os

inv = json.load(open("/home/z/my-project/scripts/image_inventory.json"))
OUT = "/tmp/img_lists"
os.makedirs(OUT, exist_ok=True)

CATS = {
    "01_qae": "qae",
    "02_scratch": "scratch",
    "03_scripts": "scripts",
    "04_user_uploads": "upload",
    "05_download": "download",
}
KEEP = ("public/", "branding/", ".ref-alnokhba/")

manifest = {}
for cat, prefix in CATS.items():
    files = [r["path"] for r in inv if r["path"].startswith(prefix + "/")]
    assert files, f"no files for {cat}"
    lst = os.path.join(OUT, f"{cat}.txt")
    with open(lst, "w") as fp:
        fp.write("\n".join(files) + "\n")
    manifest[cat] = {"count": len(files), "bytes": sum(r["size"] for r in inv if r["path"].startswith(prefix + "/"))}
    print(f"{cat}: {len(files)} files")

with open(os.path.join(OUT, "manifest.json"), "w") as fp:
    json.dump(manifest, fp)
total = sum(m["count"] for m in manifest.values())
print(f"TOTAL to backup+delete: {total} images")
