#!/usr/bin/env bash
# فحص UI بمتصفح حقيقي (agent-browser) على سيرفر جلسة الاختبار — Part 9
# الاستخدام: bash scripts/dev/browser-checks.sh  (بعد إقلاع browser-session.mts)
set -u
source /tmp/browser-session.env
AB="agent-browser"
PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); echo "  ✅ $1"; }
bad()  { FAIL=$((FAIL+1)); echo "  ❌ $1 ${2:-}"; }
check(){ if [ "$2" = "1" ]; then ok "$1"; else bad "$1" "(${3:-})"; fi }

echo "━━━ 1) صفحة الدخول ━━━"
$AB cookies clear >/dev/null 2>&1
$AB open "$BROWSER_URL/login" >/dev/null 2>&1
$AB wait --load networkidle >/dev/null 2>&1
TITLE=$($AB get title 2>/dev/null)
check "صفحة الدخول بتفتح (title: $TITLE)" "$([ -n "$TITLE" ] && echo 1 || echo 0)"
$AB snapshot -i -c > /tmp/ab-login.txt 2>/dev/null
check "فورم الدخول ظاهر (اسم مستخدم + كلمة سر)" "$(grep -qiE 'textbox|password' /tmp/ab-login.txt && echo 1 || echo 0)" "$(head -3 /tmp/ab-login.txt)"

echo "━━━ 2) تسجيل دخول حقيقي ━━━"
# حقول الاسم والسر + زر الدخول من السنابشوت
USER_REF=$(grep -oE '@e[0-9]+' /tmp/ab-login.txt | head -1)
$AB find label "اسم المستخدم" fill "$BROWSER_USER" >/dev/null 2>&1 || $AB find text "اسم المستخدم" click >/dev/null 2>&1
$AB find label "كلمة السر" fill "$BROWSER_PASS" >/dev/null 2>&1
$AB press Enter >/dev/null 2>&1
$AB wait --load networkidle >/dev/null 2>&1
sleep 2
URL=$($AB get url 2>/dev/null)
check "اتجاه بعد الدخول غيّر (URL: $URL)" "$([ "$URL" != "$BROWSER_URL/login" ] && echo 1 || echo 0)"

echo "━━━ 3) لوحة التشغيل ━━━"
$AB snapshot -i -c > /tmp/ab-dash.txt 2>/dev/null
check "لوحة التشغيل فيها محتوى" "$([ -s /tmp/ab-dash.txt ] && echo 1 || echo 0)"
grep -m3 "الرئيسية\|الحصص\|الطلاب\|المالية" /tmp/ab-dash.txt | head -3

echo "━━━ 4) شاشة الطلاب + البحث ━━━"
$AB find text "الطلاب" click >/dev/null 2>&1
$AB wait --text "أحمد فتحي" >/dev/null 2>&1
sleep 1
$AB snapshot -i -c > /tmp/ab-students.txt 2>/dev/null
check "قائمة الطلاب فيها الطلاب المبذورين" "$(grep -q "أحمد فتحي\|سلمى نبيل" /tmp/ab-students.txt && echo 1 || echo 0)"

echo "━━━ 5) إعدادات + dialog كلمة السر الموحّد ━━━"
$AB find text "الإعدادات" click >/dev/null 2>&1
sleep 2
$AB snapshot -i -c > /tmp/ab-settings.txt 2>/dev/null
check "شاشة الإعدادات فتحت" "$([ -s /tmp/ab-settings.txt ] && echo 1 || echo 0)"
grep -m2 "كلمة السر\|تغيير الباسورد" /tmp/ab-settings.txt | head -2

echo "━━━ 6) موبايل 375px ━━━"
$AB set viewport 375 812 >/dev/null 2>&1
sleep 1
$AB screenshot /tmp/render/browser-mobile.png >/dev/null 2>&1
check "سكرين موبايل اتاخد" "$([ -s /tmp/render/browser-mobile.png ] && echo 1 || echo 0)"
$AB set viewport 1440 900 >/dev/null 2>&1

echo "━━━ 7) أخطاء الكونسول ━━━"
$AB console > /tmp/ab-console.txt 2>/dev/null
$AB errors > /tmp/ab-errors.txt 2>/dev/null
CRIT=$(grep -ciE "error|uncaught|failed" /tmp/ab-errors.txt 2>/dev/null)
CRIT=${CRIT:-0}
check "مفيش أخطاء صفحة حرجة ($CRIT)" "$([ "$CRIT" = "0" ] && echo 1 || echo 0)" "$(head -3 /tmp/ab-errors.txt)"
echo "── console tail:"; tail -4 /tmp/ab-console.txt 2>/dev/null

echo "━━━ النتيجة: $PASS PASS / $FAIL FAIL ━━━"
[ "$FAIL" = "0" ] || exit 1
