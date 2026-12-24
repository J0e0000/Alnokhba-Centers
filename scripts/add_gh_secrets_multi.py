#!/usr/bin/env python3
# رفع secrets لـGitHub Actions باسم معين — نفس نمط add_gh_secret.py، من غير طباعة قيم
import base64, json, re, subprocess, sys
from pathlib import Path
from nacl import encoding, public

ROOT = Path("/home/z/my-project")
REPO = "J0e0000/Alnokhba-Centers"

def gh_token() -> str:
    url = subprocess.check_output(["git", "remote", "get-url", "origin"], cwd=ROOT, text=True).strip()
    m = re.match(r"https://[^:]+:([^@]+)@github\.com", url)
    if not m:
        sys.exit("no token in remote url")
    return m.group(1)

def gh_req(token: str, path: str, method: str = "GET", body: dict | None = None):
    import urllib.request, urllib.error
    req = urllib.request.Request(
        f"https://api.github.com{path}",
        data=json.dumps(body).encode() if body is not None else None,
        method=method,
        headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"},
    )
    try:
        with urllib.request.urlopen(req) as r:
            data = r.read()
            return r.status, json.loads(data) if data else None
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace")[:200]

tok = gh_token()
st, pk = gh_req(tok, f"/repos/{REPO}/actions/secrets/public-key")
assert st == 200, f"public-key failed: {st} {pk}"
pk_obj = public.PublicKey(pk["key"].encode(), encoding.Base64Encoder())
sealed = public.SealedBox(pk_obj)

pairs = [
    ("SETUP_ZAI_API_KEY", ROOT / "scratch/zai_api_key.txt"),
    ("SETUP_ZAI_TOKEN", ROOT / "scratch/zai_token.txt"),
    ("SETUP_ZAI_BASE_URL", ROOT / "scratch/zai_base_url.txt"),
]
for name, path in pairs:
    val = path.read_text().strip()
    enc = base64.b64encode(sealed.encrypt(val.encode())).decode()
    st, _ = gh_req(tok, f"/repos/{REPO}/actions/secrets/{name}", "PUT", {"encrypted_value": enc})
    print(f"PUT {name}: {st}")
    assert st in (201, 204), f"secret put failed: {st} {name}"

st, out = gh_req(tok, f"/repos/{REPO}/actions/secrets")
print("repo secrets:", sorted(s["name"] for s in (out or {}).get("secrets", [])))
