#!/usr/bin/env python3
"""بند 6 المعدّل: تفاصيل المدرس — فتح بالضغط على الكارت + الكود بنسخ/توليد (مدير بس) + زر بورتال المدرس."""
P = "/home/z/my-project/src/components/nokhba/teachers.tsx"
s = open(P).read()

# استيراد دايلوج
old = 'import { TeacherEnrollDialog } from "./teacher-enroll";'
assert s.count(old) == 1
s = s.replace(old, 'import { TeacherEnrollDialog } from "./teacher-enroll";\nimport { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";\nimport { Copy, Check as CheckIcon, ExternalLink } from "lucide-react";')

# دايلوج التفاصيل — قبل TeacherCard
old = "function TeacherCard({ tc, isManager, centerName, onPaid, canEnroll = false, onEnroll }: {"
assert s.count(old) == 1
s = s.replace(old, '''/** دايلوج تفاصيل المدرس — بيتفتح بالضغط على الكارت. كود البورتال للمدير بس (الاستقبال عمره ما يشوفه) */
function TeacherDetailDialog({ tc, open, onClose, isManager, onChanged }: {
  tc: TeacherRow;
  open: boolean;
  onClose: () => void;
  isManager: boolean;
  onChanged: () => void;
}) {
  useLang();
  const [copied, setCopied] = useState(false);
  const [regenBusy, setRegenBusy] = useState(false);
  const code = tc.loginCode ?? "";

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      toast.success(t("الكود اتنسخ — استخدمه مع موبايل المدرس في تسجيل الدخول", "Code copied — use it with the teacher's mobile at sign-in"));
      setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error(t("المتصفح منع النسخ، انسخه يدوي", "The browser blocked copying — copy it manually"));
    }
  }

  // إعادة توليد الكود — الكود القديم يبطل فورًا، العملية مسجلة في التدقيق
  async function regen() {
    if (regenBusy) return;
    setRegenBusy(true);
    try {
      const d = await api<{ loginCode?: string }>("/api/academics", {
        method: "PATCH",
        body: { type: "teacher", id: tc.id, regenCode: true },
      });
      if (d?.loginCode) {
        toast.success(`${t("الكود الجديد:", "New code:")} ${d.loginCode}`);
        setCopied(false);
        onChanged();
      }
    } catch { /* toast */ }
    finally { setRegenBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-w-sm rounded-3xl" dir="rtl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5 text-start">
            <span className="w-10 h-10 rounded-xl nk-brand-grad text-white grid place-items-center font-extrabold text-sm shrink-0">
              {tc.name.split(" ").slice(0, 2).map((w) => w[0]).join("")}
            </span>
            <span className="min-w-0">
              <span className="block truncate">{tc.name}</span>
              <span className="block text-[11px] font-bold text-muted-foreground">{t("تفاصيل المدرس", "Teacher details")}</span>
            </span>
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-3">
          {/* معلومات أساسية */}
          <div className="rounded-2xl border border-border bg-muted/30 p-3 grid gap-1.5 text-[12px] font-bold">
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">{t("المواد", "Subjects")}</span>
              <span className="truncate">{tc.subjects.length > 0 ? tc.subjects.join(" · ") : t("لسه ملهوش مجموعات", "No groups yet")}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">{t("المجموعات", "Groups")}</span>
              <span className="nk-num">{tc.groups.length}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">{t("حصص الأسبوع", "Weekly sessions")}</span>
              <span className="nk-num">{tc.weeklySessions}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">{t("طالب نشط", "Active students")}</span>
              <span className="nk-num">{tc.totalStudents}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">{t("الموبايل", "Mobile")}</span>
              <span className="nk-num" dir="ltr">{tc.phone ? tc.phone : t("مفيش رقم مسجل", "No number saved")}</span>
            </div>
          </div>

          {/* كود البورتال — للمدير بس */}
          {isManager && (
            <div className="rounded-2xl border-2 border-[var(--c-primary)] bg-card p-3.5 space-y-2.5">
              <p className="text-[11px] font-extrabold text-muted-foreground m-0">
                {t("كود دخول بورتال المدرس (4 أرقام)", "Teacher portal sign-in code (4 digits)")}
              </p>
              <div className="flex items-center justify-between gap-2">
                <span className="text-2xl font-black nk-num tracking-[0.3em]" dir="ltr">{code || "—"}</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={copyCode}
                    disabled={!code}
                    className="w-9 h-9 rounded-xl nk-brand-bg text-white grid place-items-center active:scale-95 transition disabled:opacity-40"
                    aria-label={t("نسخ الكود", "Copy code")}
                    title={t("نسخ الكود", "Copy code")}
                  >
                    {copied ? <CheckIcon className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={regen}
                    disabled={regenBusy}
                    className="h-9 rounded-xl border-2 border-border bg-card px-3 text-[11px] font-extrabold flex items-center gap-1.5 active:scale-[0.97] transition disabled:opacity-50"
                    title={t("إعادة التوليد، الكود القديم يبطل فورًا", "Regenerate — the old code stops working immediately")}
                  >
                    {regenBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                    {t("كود جديد", "New code")}
                  </button>
                </div>
              </div>
              <a
                href="/teacher"
                target="_blank"
                rel="noopener"
                className="h-10 rounded-xl border-2 border-[var(--c-primary)] nk-brand-text bg-card text-xs font-extrabold flex items-center justify-center gap-2 active:scale-[0.98] transition"
              >
                <ExternalLink className="w-4 h-4" /> {t("افتح بورتال المدرس", "Open teacher portal")}
              </a>
              <p className="text-[10px] font-bold text-muted-foreground leading-relaxed m-0">
                {t("المدرس بيسجل دخول من /teacher بموبايله + الكود ده. الكود للمدير بس — الاستقبال مش شايفه.", "The teacher signs in at /teacher with their mobile + this code. Manager-only — reception never sees it.")}
              </p>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function TeacherCard({ tc, isManager, centerName, onPaid, canEnroll = false, onEnroll }: {''')

# حالة الدايلوج داخل الكارت + فتح بالضغط على الهيدر
old = '''  useLang();
  const [regenBusy, setRegenBusy] = useState(false);
  const initials = tc.name.split(" ").slice(0, 2).map((w) => w[0]).join("");'''
assert s.count(old) == 1
s = s.replace(old, '''  useLang();
  const [detailOpen, setDetailOpen] = useState(false);
  const [regenBusy, setRegenBusy] = useState(false);
  const initials = tc.name.split(" ").slice(0, 2).map((w) => w[0]).join("");''')

# زر الاسم يفتح التفاصيل دايمًا (التسجيل ليه زراره المستقل تحت)
old = '''        {canEnroll ? (
        <button
          type="button"
          onClick={onEnroll}
          className="flex items-center gap-3 min-w-0 text-start rounded-xl cursor-pointer hover:bg-muted/40 -mx-1.5 px-1.5 py-1 transition"
          aria-label={`${t("سجّل تلاميذ مع", "Enroll students with")} ${tc.name}`}
        >'''
assert s.count(old) == 1
s = s.replace(old, '''        <button
          type="button"
          onClick={() => setDetailOpen(true)}
          className="flex items-center gap-3 min-w-0 text-start rounded-xl cursor-pointer hover:bg-muted/40 -mx-1.5 px-1.5 py-1 transition"
          aria-label={`${t("تفاصيل", "Details:")} ${tc.name}`}
        >''')
old = '''            </p>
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
        )}'''
assert s.count(old) == 1
s = s.replace(old, '''            </p>
          </div>
        </button>''')

# تركيب الدايلوج في نهاية الكارت — قبل إغلاق الـdiv الرئيسي
old = '''      ) : (
        <div className="flex items-center gap-2 pt-1">
          <span className="text-[11px] font-bold text-muted-foreground">{t("مفيش رقم موبايل مسجل، ضيفه من المجموعات", "No mobile number saved — add one from groups")}</span>
        </div>
      )}
    </div>
  );
}'''
c = s.count(old)
if c == 1:
    s = s.replace(old, '''      ) : (
        <div className="flex items-center gap-2 pt-1">
          <span className="text-[11px] font-bold text-muted-foreground">{t("مفيش رقم موبايل مسجل، ضيفه من المجموعات", "No mobile number saved — add one from groups")}</span>
        </div>
      )}
      <TeacherDetailDialog tc={tc} open={detailOpen} onClose={() => setDetailOpen(false)} isManager={isManager} onChanged={onPaid} />
    </div>
  );
}''')
    print("dialog mounted at card end")
else:
    print(f"SKIP-mount (x{c}) — need exact card end")

open(P, "w").write(s)
print("teacher detail done")
