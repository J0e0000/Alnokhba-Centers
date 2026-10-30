// scripts/vercel_device_poll.mjs — سحب توكن Vercel بعد ما المالك يأكد على لينك الـ device flow
// يحفظ التوكن في scripts/.vercel-token (chmod 600 — gitignored). آمن للتكرار.
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const f = "scripts/.vercel_device.json";
if (!existsSync(f)) { console.error("لا يوجد session — شغّل vercel_device_start.mjs الأول"); process.exit(1); }
const s = JSON.parse(readFileSync(f, "utf8"));
if (Date.now() > s.expiresAt) { console.error("انتهت صلاحية الكود — شغّل vercel_device_start.mjs من جديد"); process.exit(2); }

const attempts = Number(process.argv[2] || 30);
for (let i = 1; i <= attempts; i++) {
  const res = await fetch(s.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: "cl_HYyOPBNtFMfHhaUn9L4QPfTZz6TP47bp",
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      device_code: s.device_code,
    }),
  });
  const j = await res.json();
  if (res.ok && j.access_token) {
    writeFileSync("scripts/.vercel-token", j.access_token, { mode: 0o600 });
    console.log("✅ التوكن اتسحب وحُفظ في scripts/.vercel-token");
    if (j.refresh_token) writeFileSync("scripts/.vercel-refresh", j.refresh_token, { mode: 0o600 });
    process.exit(0);
  }
  const err = j.error || "unknown";
  if (err === "authorization_pending" || err === "slow_down") {
    process.stdout.write(`.`);
    await new Promise(r => setTimeout(r, (s.interval || 5) * 1000));
    continue;
  }
  console.error(`\nفشل: ${err}${j.error_description ? " — " + j.error_description : ""}`);
  process.exit(1);
}
console.error("\nانتهت المحاولات — جرّب تاني بعد التأكيد");
process.exit(1);
