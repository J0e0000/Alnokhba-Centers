#!/usr/bin/env python3
"""بنود operator: 3a (زر الداكن) + 6a (لوجو /teacher) + 6b (كود المدرس للمدير) + 7 (فتح بورتال الطالب) + مدخل whats-new."""

# ============ 6b-1: API — loginCode للمدير بس ============
P = "/home/z/my-project/src/app/api/teachers/route.ts"
s = open(P).read()
old = '''    return {
      id: t.id,
      name: t.name,
      phone: t.phone,
      isActive: t.isActive,'''
assert s.count(old) == 1
s = s.replace(old, '''    return {
      id: t.id,
      name: t.name,
      phone: t.phone,
      // كود بورتال المدرس — للمدير بس (بيصرف وأكواد الدخول بيانات حساسة)
      ...(isManager ? { loginCode: t.loginCode } : {}),
      isActive: t.isActive,''')
open(P, "w").write(s)
print("teachers API ok")

# ============ 6b-2: teachers.tsx — الكود + إعادة توليد + زر الاسم ============
P = "/home/z/my-project/src/components/nokhba/teachers.tsx"
s = open(P).read()
pairs = [
    ('type TeacherRow = {\n  id: string; name: string; phone: string | null; isActive: boolean;',
     'type TeacherRow = {\n  id: string; name: string; phone: string | null; isActive: boolean;\n  /** كود بورتال المدرس — للمدير بس */\n  loginCode?: string;'),
    # زر الاسم: لما مفيش تسجيل تلاميذ يفضل زرار معطّل — خليه عنصر عادي
    ('''        <button
          type="button"
          onClick={canEnroll ? onEnroll : undefined}
          disabled={!canEnroll}
          className={cn(
            "flex items-center gap-3 min-w-0 text-start rounded-xl",
            canEnroll && "cursor-pointer hover:bg-muted/40 -mx-1.5 px-1.5 py-1 transition",
          )}
          aria-label={canEnroll ? `${t("سجّل تلاميذ مع", "Enroll students with")} ${tc.name}` : tc.name}
        >''',
     '''        {canEnroll ? (
        <button
          type="button"
          onClick={onEnroll}
          className="flex items-center gap-3 min-w-0 text-start rounded-xl cursor-pointer hover:bg-muted/40 -mx-1.5 px-1.5 py-1 transition"
          aria-label={`${t("سجّل تلاميذ مع", "Enroll students with")} ${tc.name}`}
        >'''),
    ('''            <p className="text-[11px] text-muted-foreground font-bold truncate">
              {tc.subjects.length > 0 ? tc.subjects.join(" · ") : t("لسه ملهوش مجموعات", "No groups yet")}
            </p>
          </div>
        </button>''',
     '''            <p className="text-[11px] text-muted-foreground font-bold truncate">
              {tc.subjects.length > 0 ? tc.subjects.join(" · ") : t("لسه ملهوش مجموعات", "No groups yet")}
            </p>
          </div>
        </button>
        ) : (
        <div className="flex items-center gap-3 min-w-0 text-start">
          <span className="w-11 h-11 rounded-xl nk-brand-grad text-white grid place-items-center font-extrabold text-sm shrink-0">
            {initials}
          </span>
          <div className="min-w-0">
            <h3 className="font-extrabold truncate">{tc.name}</h3>
            <p className="text-[11px] text-muted-foreground font-bold truncate">
              {tc.subjects.length > 0 ? tc.subjects.join(" · ") : t("لسه ملهوش مجموعات", "No groups yet")}
            </p>
          </div>
        </div>
        )}'''),
]
applied = 0
for old, new in pairs:
    c = s.count(old)
    if c != 1:
        print(f"SKIP-teachers (x{c}): {old[:60]!r}")
        continue
    s = s.replace(old, new); applied += 1

# كود البورتال + إعادة توليد — للمدير، في صف المستحقات
old = '''        <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/30 px-3 py-2.5">
          <span className="text-[12px] font-bold">
        {t("له", "Due")} <b className="nk-num">{fmt(payable)}</b> {t("ج", "EGP")}'''
if s.count(old) == 1:
    s = s.replace(old, '''        {tc.loginCode ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/30 px-3 py-2">
            <span className="text-[11.5px] font-bold text-muted-foreground">
              {t("كود بورتال المدرس:", "Teacher portal code:")}{" "}
              <b className="nk-num text-foreground tracking-widest">{tc.loginCode}</b>
            </span>
            <button
              type="button"
              onClick={regenCode}
              disabled={regenBusy}
              className="shrink-0 rounded-lg border border-border bg-card px-2.5 py-1 text-[10.5px] font-extrabold flex items-center gap-1 active:scale-[0.97] transition disabled:opacity-50"
              title={t("إعادة توليد الكود، الكود القديم يبطل فورًا", "Regenerate the code — the old one stops working immediately")}
            >
              {regenBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCcw className="w-3 h-3" />}
              {t("كود جديد", "New code")}
            </button>
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/30 px-3 py-2.5">
          <span className="text-[12px] font-bold">
        {t("له", "Due")} <b className="nk-num">{fmt(payable)}</b> {t("ج", "EGP")}''')
    applied += 1
else:
    print(f"SKIP-payable-row (x{s.count(old)})")

# منطق إعادة التوليد داخل TeacherCard
old = '''  useLang();
  const initials = tc.name.split(" ").slice(0, 2).map((w) => w[0]).join("");'''
assert s.count(old) == 1
s = s.replace(old, '''  useLang();
  const [regenBusy, setRegenBusy] = useState(false);
  const initials = tc.name.split(" ").slice(0, 2).map((w) => w[0]).join("");

  // إعادة توليد كود بورتال المدرس — للمدير بس، السيرفر بيسجّلها في التدقيق
  async function regenCode() {
    if (regenBusy) return;
    setRegenBusy(true);
    try {
      const d = await api<{ loginCode?: string }>("/api/academics", {
        method: "PATCH",
        body: { type: "teacher", id: tc.id, regenCode: true },
      });
      if (d?.loginCode) {
        toast.success(`${t("الكود الجديد:", "New code:")} ${d.loginCode} — ${t("بعته للمدرس على موبايله أو استخدمه في تسجيل الدخول", "send it to the teacher or use it at sign-in")}`);
        onPaid();
      }
    } catch { /* toast */ }
    finally { setRegenBusy(false); }
  }''')
open(P, "w").write(s)
print(f"teachers.tsx applied {applied}/2")

# ============ 6a: teacher-portal.tsx — اللوجو المعتمد ============
P = "/home/z/my-project/src/components/nokhba/teacher/teacher-portal.tsx"
s = open(P).read()
pairs = [
    ('import { AlNokhbaMark } from "../shared";', 'import { AlNokhbaMark, BrandLockup } from "../shared";'),
    # لوجن المدرس: اللوك أب المعتمد (نفس لوجن السنتر)
    ('''        <div className="flex flex-col items-center gap-3 mb-6 text-center">
          <AlNokhbaMark size={56} />''',
     '''        <div className="flex flex-col items-center gap-3 mb-6 text-center">
          <BrandLockup kind="ar-stacked" size={52} />'''),
    # سبلاش التحميل
    ('''        <div className="flex flex-col items-center gap-4">
          <AlNokhbaMark size={52} />''',
     '''        <div className="flex flex-col items-center gap-4">
          <BrandLockup kind="ar-horizontal" size={40} />'''),
    # شاشة النت واقع
    ('''          <AlNokhbaMark size={44} />
          <h1 className="text-lg font-extrabold nk-brand-text">''',
     '''          <BrandLockup kind="ar-horizontal" size={40} />
          <h1 className="text-lg font-extrabold nk-brand-text">'''),
    # فallback لوجو السنتر القديم png → الأيقونة المعتمدة
    ('<img src="/logo.png?v=2" alt="" className="w-full h-full object-contain p-[6%]" draggable={false} />',
     '<img src="/brand/alnokhba-mgmt-icon-tile.svg" alt="" className="w-full h-full object-contain p-[6%]" draggable={false} />'),
    # كو-براند: لوجو النخبة القديم png → الأيقونة المعتمدة
    ('<img src="/alnokhba-mark.png?v=1" alt="AlNokhba" className="w-8 h-8 rounded-lg object-contain bg-card border border-border p-[5%]" draggable={false} />',
     '<img src="/brand/alnokhba-mgmt-icon-tile.svg" alt="AlNokhba" className="w-8 h-8 rounded-lg object-contain bg-card border border-border p-[5%]" draggable={false} />'),
]
applied = 0
for old, new in pairs:
    c = s.count(old)
    if c != 1:
        print(f"SKIP-portal (x{c}): {old[:60]!r}")
        continue
    s = s.replace(old, new); applied += 1
open(P, "w").write(s)
print(f"teacher-portal applied {applied}/{len(pairs)}")

# ============ 3a: nova-shell — زر الوضع الداكن في الهيدر ============
P = "/home/z/my-project/src/components/nokhba/nova/nova-shell.tsx"
s = open(P).read()
old = 'import { LogOut, MoreHorizontal, Search, LifeBuoy, X, UserPlus, } from "lucide-react";'
assert s.count(old) == 1
s = s.replace(old, 'import { LogOut, MoreHorizontal, Search, LifeBuoy, X, UserPlus, Moon, Sun } from "lucide-react";')
old = 'import { api, applyCenterBranding, prefetchApi, userCan, type SessionUser } from "../lib";'
assert s.count(old) == 1
s = s.replace(old, 'import { api, applyCenterBranding, prefetchApi, userCan, type SessionUser } from "../lib";\nimport { useNkMode } from "../shared";')
old = '  const role = user.role === "MANAGER" ? "MANAGER" : user.role === "TEACHER" ? "TEACHER" : "RECEPTIONIST";\n  const center = user.center!;'
assert s.count(old) == 1
s = s.replace(old, old + '\n  const { mode, toggle } = useNkMode();')
old = '''            <UndoRedoButtons />
            <StaffNotificationsBell variant="center" />
            {/* ثيم Orbit داكن دايمًا، مبدّل الوضع/التصميم ملهمش وجود هنا */}
            <span className="hidden md:flex items-center gap-2 rounded-full border bg-card px-2.5 py-1 text-xs font-bold">'''
assert s.count(old) == 1
s = s.replace(old, '''            <UndoRedoButtons />
            <StaffNotificationsBell variant="center" />
            {/* مبدّل الوضع الداكن/الفاتح — لكل جهاز، نفس مبدّل بورتال الأدمن */}
            <button
              type="button"
              onClick={toggle}
              className="nv-icon-btn"
              aria-label={mode === "dark" ? t("الوضع الفاتح", "Light mode") : t("الوضع الداكن", "Dark mode")}
              aria-pressed={mode === "dark"}
              title={mode === "dark" ? t("الوضع الفاتح", "Light mode") : t("الوضع الداكن", "Dark mode")}
            >
              {mode === "dark" ? <Sun className="w-4.5 h-4.5" /> : <Moon className="w-4.5 h-4.5" />}
            </button>
            <span className="hidden md:flex items-center gap-2 rounded-full border bg-card px-2.5 py-1 text-xs font-bold">''')
open(P, "w").write(s)
print("nova-shell dark toggle ok")

# ============ 7: student-qr-link.tsx — زر فتح البورتال ============
P = "/home/z/my-project/src/components/nokhba/student-qr-link.tsx"
s = open(P).read()
old = '''            <button
              onClick={downloadQr}
              disabled={!qrDataUrl}
              className="h-11 rounded-xl border-2 border-border bg-card font-extrabold text-xs flex flex-col items-center justify-center gap-0.5 active:scale-[0.98] transition disabled:opacity-40"
            >
              <Download className="w-4 h-4" /> حفظ الكود
            </button>
          </div>'''
assert s.count(old) == 1
s = s.replace(old, '''            <button
              onClick={downloadQr}
              disabled={!qrDataUrl}
              className="h-11 rounded-xl border-2 border-border bg-card font-extrabold text-xs flex flex-col items-center justify-center gap-0.5 active:scale-[0.98] transition disabled:opacity-40"
            >
              <Download className="w-4 h-4" /> حفظ الكود
            </button>
          </div>

          {/* معاينة فورية: افتح بورتال الطالب من هنا — نفس اللينك اللي بيوصله */}
          <button
            onClick={() => { if (portalLink) window.open(portalLink, "_blank", "noopener"); }}
            disabled={!portalLink}
            className="h-11 rounded-xl border-2 border-[var(--c-primary)] nk-brand-text bg-card font-extrabold text-xs flex items-center justify-center gap-2 active:scale-[0.98] transition disabled:opacity-40"
          >
            <ExternalLink className="w-4 h-4" /> افتح بورتال الطالب دلوقتي
          </button>''')
if "ExternalLink" not in s.split("\n")[0:30].__str__():
    old_imp = 'import { QrCode, Copy, Check, Download, MessageCircle, Loader2, ShieldCheck'
    if old_imp in s and "ExternalLink" not in old_imp:
        s = s.replace(old_imp, old_imp + ", ExternalLink", 1)
    else:
        # احتياط: أضف سطر استيراد جديد بعد أول استيراد lucide
        import re
        m = re.search(r'import \{([^}]+)\} from "lucide-react";', s)
        assert m, "lucide import not found"
        if "ExternalLink" not in m.group(1):
            s = s.replace(m.group(0), 'import {' + m.group(1).rstrip() + ', ExternalLink } from "lucide-react";', 1)
open(P, "w").write(s)
print("student-qr-link portal open ok")
