#!/usr/bin/env python3
# Add VERCEL_TOKEN as a GitHub Actions secret on J0e0000/Alnokhba-Centers
# (used by .github/workflows/deploy-teachers.yml for auto-deploy of the Teachers copy)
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
    import urllib.request
    req = urllib.request.Request(
        f"https://api.github.com{path}",
        data=json.dumps(body).encode() if body is not None else None,
        method=method,
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
        },
    )
    with urllib.request.urlopen(req) as r:
        data = r.read()
        return r.status, json.loads(data) if data else None

tok = gh_token()
vtok = (ROOT / "scripts/.vercel-token").read_text().strip()

# 1) repo public key
st, pk = gh_req(tok, f"/repos/{REPO}/actions/secrets/public-key")
assert st == 200, f"public-key failed: {st} {pk}"
pk_obj = public.PublicKey(pk["key"].encode(), encoding.Base64Encoder())
sealed = public.SealedBox(pk_obj).encrypt(vtok.encode())
enc = base64.b64encode(sealed).decode()

# 2) put secret
st, out = gh_req(tok, f"/repos/{REPO}/actions/secrets/VERCEL_TOKEN", "PUT", {"encrypted_value": enc})
print("PUT VERCEL_TOKEN:", st)
assert st in (201, 204), f"secret put failed: {st}"

# 3) sanity: list secrets (names only)
st, out = gh_req(tok, f"/repos/{REPO}/actions/secrets")
print("repo secrets:", [s["name"] for s in out.get("secrets", [])])
