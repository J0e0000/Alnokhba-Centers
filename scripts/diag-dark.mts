/** تشخيص الدارك: قيمة data-mode فعليًا + التوكن المحسوب + مصدر الانتصار */
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { startTestServer, type TestServer } from "./spec-tests/harness.mts";
import { chromium } from "playwright";

let srv: TestServer;

async function main(): Promise<void> {
  srv = await startTestServer();
  const client = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });
  const stamp = Date.now().toString(36);
  const center = await client.center.create({ data: { name: "تشخيص", slug: `dd-${stamp}` } });
  const mgr = await client.user.create({ data: { username: `dd-${stamp}`, passwordHash: "x", name: "م", role: "MANAGER", centerId: center.id, isActive: true } });
  const token = randomBytes(32).toString("hex");
  await client.authSession.create({ data: { token, userId: mgr.id, expiresAt: new Date(Date.now() + 3600_000) } });
  await client.$disconnect();

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  await ctx.addCookies([{ name: "nokhba_session", value: token, domain: "127.0.0.1", path: "/", httpOnly: true }]);
  await ctx.addInitScript(() => { try { localStorage.setItem("nk-mode", "dark"); } catch { /* ignore */ } });
  const page = await ctx.newPage();
  await page.goto(`${srv.baseUrl}/app`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1800);
  const diag = await page.evaluate(() => {
    const d = document.documentElement;
    const cs = getComputedStyle(d);
    return {
      dataMode: d.getAttribute("data-mode"),
      dataTheme: d.getAttribute("data-theme"),
      colorScheme: d.style.colorScheme,
      bgVar: cs.getPropertyValue("--background").trim(),
      cardVar: cs.getPropertyValue("--card").trim(),
      pureVar: cs.getPropertyValue("--pure").trim(),
      bodyBg: getComputedStyle(document.body).backgroundColor,
      localStorageMode: (() => { try { return localStorage.getItem("nk-mode"); } catch { return null; } })(),
    };
  });
  console.log(JSON.stringify(diag, null, 2));
  await browser.close();
  await srv.stop();
}

main().catch(async (e) => { console.error("FATAL:", e); try { await srv?.stop(); } catch { /* ignore */ } process.exit(1); });
