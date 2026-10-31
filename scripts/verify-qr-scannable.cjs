/* Verify QR generation is valid & scannable — mirrors the exact options used
   by the new QrGenerator components (margin 4, EC level M, size variants).
   Generates a PNG dataURL (like the apps) then decodes it back with jsqr. */
const path = require("path");
process.chdir(path.join(__dirname, ".."));

(async () => {
  const QRCode = require("qrcode");
  const jsQR = require("jsqr");
  const { PNG } = require("pngjs");

  const cases = [
    "https://teacherscenter-xi.vercel.app",
    "https://example.com/some/long/path?with=query&params=true",
    "http://192.168.1.5:3000/session/open?id=abc123",
  ];
  let fail = 0;
  for (const url of cases) {
    for (const size of [256, 512, 768]) {
      const dataUrl = await QRCode.toDataURL(url, {
        width: size, margin: 4, errorCorrectionLevel: "M",
        color: { dark: "#000000", light: "#ffffff" },
      });
      const buf = Buffer.from(dataUrl.split(",")[1], "base64");
      const png = PNG.sync.read(buf);
      const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
      const ok = decoded && decoded.data === url;
      console.log(`${ok ? "PASS" : "FAIL"} ${size}px ${url.slice(0, 45)}${ok ? "" : " → got: " + (decoded && decoded.data)}`);
      if (!ok) fail++;
    }
  }
  // SVG structural check
  const svg = await QRCode.toString("https://example.com", { type: "svg", margin: 4, errorCorrectionLevel: "M" });
  const svgOk = svg.includes("<svg") && svg.includes("viewBox") && svg.includes("<path");
  console.log(`${svgOk ? "PASS" : "FAIL"} svg-structure`);
  if (!svgOk) fail++;
  process.exit(fail ? 1 : 0);
})();
