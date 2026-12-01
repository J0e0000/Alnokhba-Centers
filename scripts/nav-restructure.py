#!/usr/bin/env python3
"""بند 1: إكمال إعادة هيكلة التنقل — nova-shell يبني من tabsForRole (TABS الجديدة)
+ بند 2: شيل «قريبًا» من منتقي اللغة في الإعدادات."""
AP = "/home/z/my-project/src/components/nokhba/shell.tsx"
AS = "/home/z/my-project/src/components/nokhba/settings.tsx"
AN = "/home/z/my-project/src/components/nokhba/nova/nova-shell.tsx"

# ===== shell.tsx: ليفلات التابات مترجمة =====
s = open(AP).read()
old = '''export function tabOfView(view: ViewId, role: "MANAGER" | "RECEPTIONIST" | "TEACHER"): TabDef | null {
  return tabsForRole(role).find((t) => t.subs.includes(view)) ?? null;
}'''
assert s.count(old) == 1
s = s.replace(old, old + '''

/** ليفل التاب بالكامل — تقييم وقت الرسم (اللغة بتتغير من غير reload) */
export function navTabLabel(id: TabId): string {
  const en: Record<TabId, string> = {
    dashboard: "Home", today: "Today", classes: "Sessions", people: "People",
    finance: "Finance", teachers: "Teachers", settings: "Settings",
  };
  const ar = TABS.find((t) => t.id === id)?.label ?? id;
  return t(ar, en[id] ?? ar);
}

/** ليفل التاب القصير لناف الموبايل */
export function navTabShort(id: TabId): string {
  const en: Record<TabId, string> = {
    dashboard: "Home", today: "Today", classes: "Sessions", people: "People",
    finance: "Finance", teachers: "Teachers", settings: "Settings",
  };
  return t(TAB_SHORT_LABELS[id] ?? id, en[id] ?? id);
}''')
# t متاحة في shell.tsx؟
if 'from "@/lib/lang"' not in s:
    old_imp = 'import { cn } from "@/lib/utils";'
    assert s.count(old_imp) >= 1
    s = s.replace(old_imp, old_imp + '\nimport { t } from "@/lib/lang";', 1)
open(AP, "w").write(s)
print("shell.tsx ok")

# ===== settings.tsx: شيل قريبًا =====
s = open(AS).read()
old = '<option value="en">English (قريبًا)</option>'
assert s.count(old) == 1
s = s.replace(old, '<option value="en">English</option>')
open(AS, "w").write(s)
print("settings.tsx ok")

# ===== nova-shell.tsx: البنية الجديدة في السايدبار والشريط السفلي =====
n = open(AN).read()
pairs = [
    ('''import {
  NAV_ICONS, NAV_LABELS, VIEW_TO_MODULE, VIEW_TO_PERM,
  tabsForRole, type ViewId,
} from "../shell";''',
     '''import {
  NAV_ICONS, VIEW_TO_MODULE, VIEW_TO_PERM,
  tabsForRole, navLabel, navTabLabel, navTabShort,
  type ViewId,
} from "../shell";
import { t, useLang } from "@/lib/lang";'''),
    # شيل IA القديمة
    ('''/** IA الجديدة، تقسيم تعليمي/إداري بدل التابات المسطحة */
const NOVA_GROUPS: { label: string; views: ViewId[] }[] = [
  { label: "التشغيل", views: ["home", "today", "scan", "schedule", "myschedule", "emergency"] },
  { label: "الأشخاص", views: ["teachers", "teachrequests", "students", "groups"] },
  { label: "المالية", views: ["payments", "accounting", "books"] },
  { label: "التواصل", views: ["messages", "approvals"] },
  { label: "النظام", views: ["settings"] },
];

/** أولوية الناف السفلي في الموبايل، أهم شاشات تشغيلية + المزيد */
const MOBILE_PRIORITY: ViewId[] = ["home", "today", "scan", "payments", "students"];

''', ''),
    # المجموعات من tabsForRole — نفس فلترة الأقسام والصلاحيات
    ('''  /* فلترة الشاشات، أدوار + صلاحيات دقيقة + أقسام الحساب */
  const groups = useMemo(() => {
    const allowed = new Set(tabsForRole(role).flatMap((t) => t.subs));
    return NOVA_GROUPS
      .map((g) => ({
        ...g,
        views: g.views.filter((v) => {
          if (!allowed.has(v)) return false;
          const perm = VIEW_TO_PERM[v];
          if (perm && !userCan(user, perm)) return false;
          const mod = VIEW_TO_MODULE[v];
          return !mod || userModules?.[mod]?.enabled !== false;
        }),
      }))
      .filter((g) => g.views.length > 0);
  }, [role, userModules, user]);''',
     '''  useLang();
  /* التابات الجديدة (IA موحدة من shell.tsx) + فلترة صلاحيات دقيقة + أقسام الحساب */
  const roleTabs = useMemo(() => tabsForRole(role), [role]);
  const groups = useMemo(() => {
    return roleTabs
      .map((tab) => ({
        id: tab.id,
        icon: tab.icon,
        views: tab.subs.filter((v) => {
          const perm = VIEW_TO_PERM[v];
          if (perm && !userCan(user, perm)) return false;
          const mod = VIEW_TO_MODULE[v];
          return !mod || userModules?.[mod]?.enabled !== false;
        }),
      }))
      .filter((g) => g.views.length > 0);
  }, [roleTabs, userModules, user]);'''),
    # currentLabel بلغة فعّالة
    ('  const currentLabel = NAV_LABELS[view] ?? "";', '  const currentLabel = navLabel(view);'),
    # ليفلات ناف العناصر بالإنجليزي برضه
    ('      <span className="shrink-0 [&>svg]:w-[18px] [&>svg]:h-[18px]">{NAV_ICONS[v]}</span>\n      <span className="truncate">{NAV_LABELS[v]}</span>',
     '      <span className="shrink-0 [&>svg]:w-[18px] [&>svg]:h-[18px]">{NAV_ICONS[v]}</span>\n      <span className="truncate">{navLabel(v)}</span>'),
    # الشريط السفلي: تابات موحدة + المزيد grouped
    ('''  /* عناصر الناف السفلي: الأهم أولاً + الباقي في «المزيد» */
  const mobileMain = useMemo(() => MOBILE_PRIORITY.filter((v) => flatViews.includes(v)).slice(0, 4), [flatViews]);
  const mobileRest = useMemo(() => flatViews.filter((v) => !mobileMain.includes(v)), [flatViews, mobileMain]);''',
     '''  /* الشريط السفلي: أول 4 تابات من نفس بنية السايدبار + «المزيد» بالباقي مقسّم */
  const mobileTabs = useMemo(() => groups.slice(0, 4), [groups]);
  const moreTabs = useMemo(() => groups.slice(4), [groups]);'''),
    ('''        <div className="grid grid-cols-5">
          {mobileMain.map((v) => (
            <button
              key={v}
              className="nv-mobile-item"
              data-active={view === v}
              data-tour={`nav-${v}`}
              onClick={() => go(v)}
              aria-current={view === v ? "page" : undefined}
            >
              <span className="grid place-items-center shrink-0 [&>svg]:w-5 [&>svg]:h-5">{NAV_ICONS[v]}</span>
              <span className="leading-none whitespace-nowrap">{NAV_LABELS[v]}</span>
              <span className="nv-mob-dot" aria-hidden />
            </button>
          ))}
          <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
            <SheetTrigger
              className={cn(
                "nv-mobile-item",
                mobileRest.includes(view) && "text-foreground font-extrabold",
              )}
            >
              <MoreHorizontal className="w-5 h-5 shrink-0" />
              <span className="leading-none">المزيد</span>
              <span className="nv-mob-dot" aria-hidden />
            </SheetTrigger>
            <SheetContent side="bottom" className="rounded-t-3xl px-4 pb-8 pt-3">
              <div className="flex items-center justify-between mb-2">
                <SheetTitle className="text-start">كل الشاشات</SheetTitle>
                <button onClick={() => setMoreOpen(false)} className="nv-icon-btn !w-8 !h-8" aria-label="إغلاق">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid gap-2 max-h-[60vh] overflow-y-auto nk-scroll">
                {mobileRest.map((v) => <NavItem key={v} v={v} compact />)}
              </div>
            </SheetContent>
          </Sheet>
        </div>''',
     '''        <div className="grid grid-cols-5">
          {mobileTabs.map((g) => (
            <button
              key={g.id}
              className="nv-mobile-item"
              data-active={g.views.includes(view)}
              data-tour={`nav-${g.views[0]}`}
              onClick={() => go(g.views[0])}
              aria-current={g.views.includes(view) ? "page" : undefined}
            >
              <span className="grid place-items-center shrink-0 [&>svg]:w-5 [&>svg]:h-5">{g.icon}</span>
              <span className="leading-none whitespace-nowrap">{navTabShort(g.id)}</span>
              <span className="nv-mob-dot" aria-hidden />
            </button>
          ))}
          <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
            <SheetTrigger
              className={cn(
                "nv-mobile-item",
                moreTabs.some((g) => g.views.includes(view)) && "text-foreground font-extrabold",
              )}
            >
              <MoreHorizontal className="w-5 h-5 shrink-0" />
              <span className="leading-none">{t("المزيد", "More")}</span>
              <span className="nv-mob-dot" aria-hidden />
            </SheetTrigger>
            <SheetContent side="bottom" className="rounded-t-3px px-4 pb-8 pt-3 rounded-t-3xl">
              <div className="flex items-center justify-between mb-2">
                <SheetTitle className="text-start">{t("كل الشاشات", "All screens")}</SheetTitle>
                <button onClick={() => setMoreOpen(false)} className="nv-icon-btn !w-8 !h-8" aria-label={t("إغلاق", "Close")}>
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid gap-2 max-h-[60vh] overflow-y-auto nk-scroll">
                {moreTabs.map((g) => (
                  <div key={g.id} className="grid gap-0.5">
                    <span className="nv-nav-group px-2 pb-0.5">{navTabLabel(g.id)}</span>
                    {g.views.map((v) => <NavItem key={v} v={v} compact />)}
                  </div>
                ))}
              </div>
            </SheetContent>
          </Sheet>
        </div>'''),
]
applied = 0
for old, new in pairs:
    c = n.count(old)
    if c != 1:
        print(f"SKIP (x{c}): {old[:64]!r}")
        continue
    n = n.replace(old, new); applied += 1
open(AN, "w").write(n)
print(f"nova-shell applied {applied}/{len(pairs)}")
