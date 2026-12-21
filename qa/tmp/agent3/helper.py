"""Shared helper for Agent 3 manager QA. Reads credentials, logs in, wraps API calls."""
import json, sys, io
import urllib.request, urllib.error, http.cookiejar

BASE = "http://127.0.0.1:4311"
CREDS = json.load(open("/home/z/my-project/qa/staging-credentials.json"))

class Client:
    def __init__(self, username, password, label=""):
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))
        self.label = label or username
        self.username = username
        self.csrf = None
        r = self.call("POST", "/api/auth", {"username": username, "password": password})
        self.login_status = r["status"]
        self.login_body = r["body"]
        # try to extract csrf token if present
        b = r["body"]
        if isinstance(b, dict):
            self.csrf = b.get("csrfToken") or b.get("csrf") or b.get("token")

    def call(self, method, path, data=None, headers=None, raw=False):
        url = BASE + path
        hdrs = {"Content-Type": "application/json", "Accept": "application/json"}
        if headers:
            hdrs.update(headers)
        body = None
        if data is not None:
            body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(url, data=body, method=method, headers=hdrs)
        try:
            resp = self.opener.open(req, timeout=30)
            status = resp.status
            payload = resp.read()
        except urllib.error.HTTPError as e:
            status = e.code
            payload = e.read()
        except Exception as e:
            return {"status": 0, "body": {"error": str(e)}, "text": str(e)}
        if raw:
            return {"status": status, "raw": payload, "headers": dict(resp.headers) if status else {}}
        try:
            parsed = json.loads(payload.decode("utf-8"))
        except Exception:
            parsed = {"_nonjson": payload.decode("utf-8", "replace")[:500]}
        return {"status": status, "body": parsed}

def mgr():
    u = [x for x in CREDS["users"] if x["username"].startswith("qa-mgr-")][0]
    return Client(u["username"], u["password"], "MANAGER-main")

def mgr2():
    u = [x for x in CREDS["users"] if x["username"].startswith("qa-mgr2-")][0]
    return Client(u["username"], u["password"], "MANAGER-second")

def rec_rich():
    u = [x for x in CREDS["users"] if x["username"].startswith("qa-rec-rich-")][0]
    return Client(u["username"], u["password"], "REC-rich")

def rec_poor():
    u = [x for x in CREDS["users"] if x["username"].startswith("qa-rec-poor-")][0]
    return Client(u["username"], u["password"], "REC-poor")

def teacher(n=1):
    u = [x for x in CREDS["users"] if x["username"].startswith(f"qa-teach-{n}-")][0]
    return Client(u["username"], u["password"], f"TEACHER-{n}")

def pp(obj, maxlen=900):
    s = json.dumps(obj, ensure_ascii=False)
    return s[:maxlen]
