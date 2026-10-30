// scripts/vercel_device_start.mjs — بدء OAuth Device Flow الرسمي بتاع Vercel CLI
// بيطلع لينك التأكيد — المالك يفتحه ويضغط Confirm، وبعدها scripts/vercel_device_poll.mjs
// بيسحب التوكن ويحفظه في scripts/.vercel-token (chmod 600، gitignored).
const ISSUER = "https://vercel.com";
const CLIENT_ID = "cl_HYyOPBNtFMfHhaUn9L4QPfTZz6TP47bp";
const { writeFileSync } = await import("node:fs");

const disc = await (await fetch(`${ISSUER}/.well-known/openid-configuration`)).json();
console.log("issuer ok — device_auth:", disc.device_authorization_endpoint);

const res = await fetch(disc.device_authorization_endpoint, {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ client_id: CLIENT_ID, scope: "openid offline_access" }),
});
const j = await res.json();
if (!res.ok || !j.user_code || !j.device_code) { console.error("FAIL", JSON.stringify(j).slice(0, 300)); process.exit(1); }

writeFileSync("scripts/.vercel_device.json", JSON.stringify({
  device_code: j.device_code,
  user_code: j.user_code,
  verification_uri: j.verification_uri,
  verification_uri_complete: j.verification_uri_complete,
  token_endpoint: disc.token_endpoint,
  expiresAt: Date.now() + (j.expires_in || 900) * 1000,
  interval: j.interval || 5,
}, null, 2));

console.log("USER_CODE:", j.user_code);
console.log("LINK:", j.verification_uri_complete || j.verification_uri);
console.log("expires in:", j.expires_in, "s");
