#!/usr/bin/env python3
# مراقبة نشر commit: ستاتس GitHub + بصمة النسخة الحية على nine — النتيجة في scratch/poll_result.txt
# الاستخدام: python3 poll_deploy_3590d1f.py <sha> <baseline_fingerprint>
import re, subprocess, sys, time, hashlib, json, urllib.request
from pathlib import Path

SHA = sys.argv[1] if len(sys.argv) > 1 else "3590d1f"
BASE = "https://alnokhba-centers-nine.vercel.app"
BASELINE_FP = sys.argv[2] if len(sys.argv) > 2 else "be49d41ea9eac684"
DEADLINE = time.time() + 9.2 * 60
OUT = Path("/home/z/my-project/scratch/poll_result.txt")

def gh_status():
    tok = subprocess.check_output(["git", "remote", "get-url", "origin"], cwd="/home/z/my-project", text=True).strip()
    tok = re.match(r"https://[^:]+:([^@]+)@github\.com", tok).group(1)
    req = urllib.request.Request(f"https://api.github.com/repos/J0e0000/Alnokhba-Centers/commits/{SHA}/status",
                                 headers={"Authorization": f"Bearer {tok}", "Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        d = json.loads(r.read())
    ctx = {s["context"]: s["state"] for s in d.get("statuses", [])}
    return d.get("state"), ctx

def live_fp():
    req = urllib.request.Request(f"{BASE}/login", headers={"User-Agent": "deploy-poll"})
    with urllib.request.urlopen(req, timeout=30) as r:
        html = r.read().decode("utf-8", "replace")
    chunks = sorted(set(re.findall(r"/_next/static/[^\"]+\.js", html)))
    return hashlib.sha256("|".join(chunks).encode()).hexdigest()[:16], len(chunks)

lines = []
last_state = last_ctx = None
updated = False
while time.time() < DEADLINE:
    try:
        state, ctx = gh_status()
        vercel_state = ctx.get("Vercel – alnokhba-centers", "?")
        msg = f"[{time.strftime('%H:%M:%S')}] commit-status: {state} | Vercel ctx: {vercel_state}"
    except Exception as e:
        msg = f"[{time.strftime('%H:%M:%S')}] gh-status error: {e}"
    try:
        fp, n = live_fp()
        msg += f" | nine fp: {fp} ({n} chunks)"
        if fp != BASELINE_FP:
            updated = True
            msg += "  ← النسخة الحية اتحدثت!"
    except Exception as e:
        msg += f" | nine error: {e}"
    print(msg, flush=True)
    lines.append(msg)
    if updated and vercel_state in ("success",):
        break
    if updated:
        break
    time.sleep(45)

result = {"live_updated": updated, "lines": lines}
OUT.write_text(json.dumps(result, ensure_ascii=False, indent=1))
print("\nRESULT:", "LIVE UPDATED ✓" if updated else "لم تتغير البصمة خلال المهلة", flush=True)
