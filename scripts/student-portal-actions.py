#!/usr/bin/env python3
"""بند 7 المعدّل: أكشنز «بوابة الطالب» في كارت الطالب — QR + نسخ اللينك."""
P = "/home/z/my-project/src/components/nokhba/students.tsx"
s = open(P).read()
pairs = [
    # النوع
    ('type StudentRow = {\n  id: string; code: string; name: string; phone: string | null; parentPhone: string | null;\n  grade: string | null; status: string; subjects: string[]; balance: number;\n};',
     'type StudentRow = {\n  id: string; code: string; name: string; phone: string | null; parentPhone: string | null;\n  grade: string | null; status: string; subjects: string[]; balance: number;\n  /** توكن بورتال الطالب — اللينك بيفتح البورتال من غير تسجيل دخول */\n  qrToken?: string;\n};'),
    # استيراد المودال + Link2
    ('import { StudentCardPrint } from "./cards";',
     'import { StudentCardPrint } from "./cards";\nimport { StudentQrLinkModal } from "./student-qr-link";'),
    ('  QrCode, PartyPopper, ShieldCheck, RotateCcw, Info,',
     '  QrCode, PartyPopper, ShieldCheck, RotateCcw, Info, Link2,'),
    # الحالة داخل StudentsView
    ('  const [cardIds, setCardIds] = useState<string[] | null>(null);',
     '  const [cardIds, setCardIds] = useState<string[] | null>(null);\n  // بوابة الطالب: مودال QR/اللينك من كارت الطالب مباشرة\n  const [qrStudent, setQrStudent] = useState<StudentRow | null>(null);'),
]
applied = 0
for old, new in pairs:
    c = s.count(old)
    if c != 1:
        print(f"SKIP (x{c}): {old[:60]!r}")
        continue
    s = s.replace(old, new); applied += 1

# صف بوابة الطالب في الكارت — بعد صف التواصل المباشر
old = '''                {s.subjects.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {s.subjects.slice(0, 3).map((sub, i) => (
                      <Chip key={i} className="bg-muted/70 border-border text-muted-foreground">{sub}</Chip>
                    ))}'''
assert s.count(old) == 1
s = s.replace(old, '''                {/* بوابة الطالب: QR + نسخ اللينك — اللينك بيفتح البورتال مسجّل من غير دخول */}
                {s.qrToken && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="flex items-center justify-between gap-2 border-t border-border/50 pt-2"
                  >
                    <span className="text-[10px] font-bold text-muted-foreground">{t("بوابة الطالب", "Student portal")}</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => setQrStudent(s)}
                        title={t("لينك البورتال + QR", "Portal link + QR")}
                        aria-label={t("لينك البورتال + QR", "Portal link + QR")}
                        className="w-8 h-8 rounded-lg border border-border bg-card grid place-items-center text-muted-foreground hover:nk-brand-text active:scale-95 transition"
                      >
                        <QrCode className="w-4 h-4" />
                      </button>
                      <button
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(`${window.location.origin}/portal?qr=${s.qrToken}`);
                            toast.success(`${t("لينك", "Link for")} ${s.name.split(/\\s+/)[0]} ${t("اتنسخ — بيفتح البورتال من غير تسجيل دخول", "copied — opens the portal without sign-in")}`);
                          } catch {
                            toast.error(t("المتصفح منع النسخ، استخدم زر QR", "The browser blocked copying — use the QR button"));
                          }
                        }}
                        title={t("نسخ لينك البورتال", "Copy portal link")}
                        aria-label={t("نسخ لينك البورتال", "Copy portal link")}
                        className="w-8 h-8 rounded-lg border border-border bg-card grid place-items-center text-muted-foreground hover:nk-brand-text active:scale-95 transition"
                      >
                        <Link2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}
                {s.subjects.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {s.subjects.slice(0, 3).map((sub, i) => (
                      <Chip key={i} className="bg-muted/70 border-border text-muted-foreground">{sub}</Chip>
                    ))}''')
applied += 1

# تركيب المودال — جنب StudentCardPrint
old = '''      <StudentCardPrint open={!!cardIds} onClose={() => setCardIds(null)} studentIds={cardIds ?? []} center={user.center} />'''
assert s.count(old) == 1
s = s.replace(old, old + '''

      {/* مودال بوابة الطالب من كارت القايمة */}
      {qrStudent && (
        <StudentQrLinkModal
          open
          onOpenChange={(v) => { if (!v) setQrStudent(null); }}
          student={{
            name: qrStudent.name, code: qrStudent.code,
            phone: qrStudent.phone, parentPhone: qrStudent.parentPhone,
            qrToken: qrStudent.qrToken ?? "",
          }}
          centerName={user.center?.name ?? ""}
        />
      )}''')
applied += 1
open(P, "w").write(s)
print(f"applied {applied}")
