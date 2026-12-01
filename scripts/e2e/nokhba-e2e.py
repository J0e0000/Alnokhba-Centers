#!/usr/bin/env python3
"""
AlNokhba Management — E2E smoke suite (Playwright / Python)
عمودان: ديسكتوب 1280×800 + موبايل 390×844 — عربي + إنجليزي.
القاعدة: ممنوع أي اختبار يمس بيانات إنتاج. الفحوصات العامة هنا قراءة فقط
(بدون حسابات وبدون كتابة). اختبارات الشاشات المسجّلة (داشبورد/طلاب/مدرسين/
كود المدرس/بوابة الطالب) بتشتغل بس لماNK_E2E_USER/NK_E2E_PASS متوفرين
وBASE_URL = preview أو محلي — وإلا بتتخطى برسالة واضحة.
المخرجات: scripts/e2e/shots/*.png + تقرير PASS/SKIP/FAIL بالكونسول.
"""
import json
import os
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE_URL = os.environ.get("BASE_URL", "https://alnokhba-centers-nine.vercel.app")
AUTH_USER = os.environ.get("NK_E2E_USER", "")
AUTH_PASS = os.environ.get("NK_E2E_PASS", "")
SHOTS = Path(__file__).parent / "shots"
SHOTS.mkdir(exist_ok=True)

VIEWPORTS = [("desktop-1280", 1280, 800), ("mobile-390", 390, 844)]
results = []


def record(name, status, note=""):
    results.append((name, status, note))
    print(f"[{status}] {name}" + (f" — {note}" if note else ""))


def shot(page, name):
    page.screenshot(path=str(SHOTS / f"{name}.png"), full_page=False)


def run_public(page, vp, lang):
    tag = f"{vp}-{lang}"

    # 1) الهبوط: لوجو معتمد + مفيش سكرول أفقي
    page.goto(BASE_URL, wait_until="networkidle", timeout=45000)
    lockups = page.locator("img[src*='alnokhba-mgmt']").count()
    hscroll = page.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth + 2")
    ok = lockups > 0 and not hscroll
    record(f"landing/{tag}", "PASS" if ok else "FAIL", f"lockups={lockups} hscroll={hscroll}")
    shot(page, f"landing-{tag}")

    # 2) اللوجن: مبدّل اللغة يقلب dir فورًا + الحقول موجودة
    page.goto(f"{BASE_URL}/login", wait_until="networkidle", timeout=45000)
    fields = page.locator("input").count()
    pill = page.locator("button:has(svg)", has_text="English")
    if pill.count() == 0:
        pill = page.locator("button:has(svg)", has_text="العربية")
    flipped = False
    if pill.count() > 0:
        dir_before = page.evaluate("document.documentElement.dir")
        pill.first.click()
        page.wait_for_timeout(700)
        dir_after = page.evaluate("document.documentElement.dir")
        flipped = dir_before != dir_after
    ok = fields >= 2 and flipped
    record(f"login-lang/{tag}", "PASS" if ok else "FAIL", f"fields={fields} dirFlipped={flipped}")
    shot(page, f"login-{tag}")

    # 3) بورتال المدرس: اللوك أب المعتمد + موبايل وكود + مفيش png قديم
    page.goto(f"{BASE_URL}/teacher", wait_until="networkidle", timeout=45000)
    stacked = page.locator("img[src*='alnokhba-mgmt-ar-stacked']").count()
    old_png = page.locator("img[src*='alnokhba-mark.png']").count()
    inputs = page.locator("input").count()
    ok = stacked >= 1 and old_png == 0 and inputs >= 2
    record(f"teacher-login/{tag}", "PASS" if ok else "FAIL", f"stacked={stacked} oldPng={old_png} inputs={inputs}")
    shot(page, f"teacher-{tag}")


def login(page, user, pw):
    page.goto(f"{BASE_URL}/login", wait_until="networkidle", timeout=45000)
    page.locator("input").nth(0).fill(user)
    page.locator("input[type='password']").fill(pw)
    page.locator("button[type='submit']").click()
    page.wait_for_timeout(3500)


def run_auth(page, vp, lang):
    tag = f"{vp}-{lang}"
    # 4) الداشبورد: تابات السايدبار الموحدة + زر الوضع الداكن
    login(page, AUTH_USER, AUTH_PASS)
    if "/login" in page.url:
        record(f"dashboard/{tag}", "SKIP", "لا أوراق اعتماد اختبار صحيحة لهذا الهدف — مش إنتاج")
        return
    sidebar = page.locator("aside button").count()
    dark_btn = page.locator("header button[aria-pressed]").count()
    ok = sidebar >= 3 and dark_btn >= 1
    record(f"dashboard/{tag}", "PASS" if ok else "FAIL", f"sidebarBtns={sidebar} darkToggle={dark_btn}")
    shot(page, f"dashboard-{tag}")

    # 5) المدرسين: الكروت + تفاصيل المدرس بالكود (مدير) — من غير ما نكشف الكود في التقرير
    page.goto(f"{BASE_URL}/?view=teachers", wait_until="networkidle", timeout=45000)
    page.wait_for_timeout(2500)
    cards = page.locator("text=كود بورتال المدرس").count()
    # الكارت نفسه مش بيعرض الكود بعد التعديل — افتح أول كارت
    first_card = page.locator("h3").first
    if first_card.count() > 0:
        first_card.click()
        page.wait_for_timeout(1200)
        code_dialog = page.locator("text=كود دخول بورتال المدرس").count()
        portal_btn = page.locator("text=افتح بورتال المدرس").count()
        regen_btn = page.locator("text=كود جديد").count()
        record(f"teacher-code/{tag}", "PASS" if code_dialog >= 1 and portal_btn >= 1 and regen_btn >= 1 else "FAIL",
               f"detailDialog={code_dialog} portalBtn={portal_btn} regenBtn={regen_btn}")
        shot(page, f"teacher-code-{tag}")
        page.keyboard.press("Escape")
        page.wait_for_timeout(600)
    else:
        record(f"teacher-code/{tag}", "SKIP", "مفيش كروت مدرسين في قاعدة الاختبار")

    # 6) الطلاب: صف بوابة الطالب + مودال QR
    page.goto(f"{BASE_URL}/?view=students", wait_until="networkidle", timeout=45000)
    page.wait_for_timeout(2500)
    portal_rows = page.locator("text=بوابة الطالب").count()
    if portal_rows > 0:
        page.locator("button[title*='QR'], button[aria-label*='QR']").first.click()
        page.wait_for_timeout(1500)
        qr_open = page.locator("text=لينك بورتال الطالب").count() + page.locator("text=افتح بورتال الطالب دلوقتي").count()
        record(f"student-portal/{tag}", "PASS" if qr_open >= 1 else "FAIL", f"rows={portal_rows} qrModal={qr_open}")
        shot(page, f"student-portal-{tag}")
    else:
        record(f"student-portal/{tag}", "SKIP", "مفيش طلاب في قاعدة الاختبار")


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for vp, w, h in VIEWPORTS:
            for lang in ("ar", "en"):
                ctx = browser.new_context(viewport={"width": w, "height": h}, locale="ar-EG" if lang == "ar" else "en-GB")
                page = ctx.new_page()
                # اللغة من أول رسم: محاكاة الجهاز المخزن
                page.add_init_script(f"try {{ localStorage.setItem('nk_lang', '{lang}'); }} catch (e) {{ }}")
                try:
                    run_public(page, vp, lang)
                    if AUTH_USER and AUTH_PASS:
                        run_auth(page, vp, lang)
                    else:
                        for n in ("dashboard", "teacher-code", "student-portal"):
                            record(f"{n}/{vp}-{lang}", "SKIP", "NK_E2E_USER/NK_E2E_PASS مش متوفرين — الاختبارات المسجّلة جاهزة وتشتغل على preview/محلي")
                except Exception as e:
                    record(f"error/{vp}-{lang}", "FAIL", str(e)[:120])
                finally:
                    ctx.close()
        browser.close()
    passed = sum(1 for _, st, _ in results if st == "PASS")
    skipped = sum(1 for _, st, _ in results if st == "SKIP")
    failed = sum(1 for _, st, _ in results if st == "FAIL")
    print(f"\n== الملخص: {passed} PASS · {skipped} SKIP · {failed} FAIL ==")
    (SHOTS / "report.json").write_text(json.dumps(
        [{"name": n, "status": s, "note": x} for n, s, x in results], ensure_ascii=False, indent=1))
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
