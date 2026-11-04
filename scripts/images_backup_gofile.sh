#!/usr/bin/env bash
# Zip per-category image lists and upload to a gofile folder.
set -uo pipefail
TOKEN="xEz43iQXep7vrhXL45MUdUCMDFpdHF6I"
ROOTFOLDER="ca33b05d-20c1-4e2f-997f-4d0d16fc0df7"
ROOT="/home/z/my-project"
LISTS="/tmp/img_lists"
ZDIR="/tmp/img_zips"
RES="/tmp/gofile_results"
mkdir -p "$ZDIR" "$RES"

echo "== 1) zip categories (store mode: images do not compress) =="
for cat in 01_qae 02_scratch 03_scripts 04_user_uploads 05_download; do
  ZIP="$ZDIR/${cat}.zip"
  [ -s "$ZIP" ] && { echo "  $cat.zip exists, skip"; continue; }
  rm -f "$ZIP"
  (cd "$ROOT" && zip -0 -q "$ZIP" -@ < "$LISTS/$cat.txt") || { echo "ZIP FAILED: $cat"; exit 1; }
  SZ=$(du -m "$ZIP" | cut -f1)
  echo "  $cat.zip  ${SZ}MB"
done

echo "== 2) pick gofile server (with retries) =="
SRV=""
for i in 1 2 3 4 5 6; do
  SRV=$(curl -s -m 20 --retry 3 --retry-delay 2 --retry-all-errors https://api.gofile.io/servers | python3 -c "import sys,json;d=json.load(sys.stdin);print(d['data']['servers'][0]['name'])" 2>/dev/null)
  [ -n "$SRV" ] && break
  echo "  retry $i ..."
  sleep 3
done
echo "  server: $SRV"
[ -z "$SRV" ] && { echo "NO SERVER"; exit 1; }

echo "== 3) skip folder (guest accounts reject createfolder) — upload to root =="
FID=""

echo "== 4) upload zips =="
for cat in 01_qae 02_scratch 03_scripts 04_user_uploads 05_download; do
  ZIP="$ZDIR/${cat}.zip"
  echo "  uploading $cat.zip ..."
  UP=$(curl -s -m 900 --retry 2 --retry-delay 5 --speed-time 120 --speed-limit 10000 \
    -X POST "https://${SRV}.gofile.io/contents/uploadfile" \
    -F "token=$TOKEN" \
    -F "file=@${ZIP};filename=${cat}.zip")
  echo "$UP" > "$RES/${cat}.json"
  DP=$(echo "$UP" | python3 -c "import sys,json;d=json.load(sys.stdin);print(d['data']['downloadPage'])" 2>/dev/null)
  ST=$(echo "$UP" | python3 -c "import sys,json;d=json.load(sys.stdin);print(d.get('status'))" 2>/dev/null)
  echo "    status=$ST  page=$DP"
done

echo "== 5) summary =="
python3 - <<'PY'
import json, glob, os
if os.path.exists("/tmp/gofile_results/folder.json"):
    try:
        print("folder:", json.load(open("/tmp/gofile_results/folder.json"))["data"]["downloadPage"])
    except Exception:
        pass
for f in sorted(glob.glob("/tmp/gofile_results/0*.json")):
    try:
        d = json.load(open(f))["data"]
        print(f.split("/")[-1], "->", d.get("downloadPage"))
    except Exception as e:
        print(f, "ERR", e)
PY
echo "DONE"
