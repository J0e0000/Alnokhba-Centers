#!/usr/bin/env python3
# تجهيز قيم متغيرات زكي للبيئة — بيكتب ملفات chmod 600 في scratch/ ومن غير ما يطبع أي قيمة
import json, os
from pathlib import Path

ROOT = Path("/home/z/my-project")
SCRATCH = ROOT / "scratch"

def read_env_local_key(name: str) -> str:
    txt = (ROOT / ".env.local").read_text()
    for line in txt.splitlines():
        if line.startswith(f"{name}="):
            val = line.split("=", 1)[1].strip().strip('"').strip("'")
            if val:
                return val
    raise SystemExit(f"{name} مش موجود في .env.local")

api_key = read_env_local_key("ZAI_API_KEY")
cfg = json.loads(Path("/etc/.z-ai-config").read_text())
token = cfg.get("token")
if not token:
    raise SystemExit("token مش موجود في /etc/.z-ai-config")
base_url = cfg.get("baseUrl") or "https://internal-api.z.ai/v1"

for name, val in [("zai_api_key.txt", api_key), ("zai_token.txt", token), ("zai_base_url.txt", base_url)]:
    p = SCRATCH / name
    p.write_text(val.strip())
    os.chmod(p, 0o600)
    print(f"{name}: متخزنة (طول {len(val.strip())})")
