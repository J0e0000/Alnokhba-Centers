#!/usr/bin/env python3
"""إرسال رسالة نصية طويلة لقناة Relay عبر المتصفح (نص من ملف أو stdin)."""
import json, subprocess, sys, textwrap

# النص من ملف (وسيط أول) أو stdin
if len(sys.argv) > 1:
    msg = open(sys.argv[1], encoding="utf-8").read().strip()
else:
    msg = sys.stdin.read().strip()

js = """
(() => {
  const t = document.querySelector('textarea[name=message]');
  if (!t) return 'NO_TEXTAREA';
  const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
  set.call(t, %s);
  t.dispatchEvent(new Event('input', {bubbles:true}));
  const btn = [...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Send');
  btn.click();
  return 'sent';
})()
""" % json.dumps(msg, ensure_ascii=False)

r = subprocess.run(["agent-browser", "eval", js], capture_output=True, text=True, timeout=90)
print(r.stdout.strip()[-300:] or r.stderr.strip()[-300:])
