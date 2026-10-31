"use client";

/* ============================================================
   تسجيل تلاميذ من كارت المدرس — فايدة نسخ السنترات المباعة بس
   ------------------------------------------------------------
   تدوس على المدرس (أو زرار «تسجيل تلاميذ معه» في كارته) → فورم
   تلميذ واحد أو أكتر → التلاميذ بيتسجلوا في الداتابيز جوه معاملة
   واحدة (كل الفورم أو ولا حاجة) → الكاشير (الاستقبال) والمدير
   بيوصلكم إشعار لحظي يكمّل معاهم إجراءات القبض/الكارت.
   نفس فلسفة الإضافة السريعة: رقم واحد كفاية، واسم ولي الأمر
   بيتستنتج لوحده، والمرحلة بتتورث من المجموعة.
============================================================ */

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { GraduationCap, Loader2, Plus, Trash2, UserPlus, MessageCircle, Copy, CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { api, normalizeDigits, type SessionUser } from "./lib";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SmartPhoneInput } from "./smart-phone-input";
import { buildWaUrl, openWhatsAppHandoff } from "./wa";

type EnrollTeacher = { id: string; name: string };

type GroupOpt = {
  id: string; name: string; subject: string; grade: string; price: number;
};

type RowState = {
  key: number; name: string; phone: string; parentName: string; parentPhone: string; groupId: string;
};

type CreatedStudent = { id: string; name: string; code: string; qrToken: string; phone: string };

const inputCls = (hasError: boolean) =>
  cn(
    "h-11 w-full rounded-xl border bg-card px-3.5 font-bold text-sm outline-none transition placeholder:text-muted-foreground/50",
    hasError ? "border-rose-400 ring-2 ring-rose-100" : "border-border focus:border-[var(--c-primary)]",
  );

let rowKeySeq = 1;
function newRow(groupId = ""): RowState {
  return { key: rowKeySeq++, name: "", phone: "", parentName: "", parentPhone: "", groupId };
}

export function TeacherEnrollDialog({ open, teacher, user, onClose, onDone }: {
  open: boolean;
  teacher: EnrollTeacher | null;
  user: SessionUser;
  onClose: () => void;
  /** بينادي أول ما التسجيل ينجح — قائمة المدرسين بتتحدث في الخلفية */
  onDone: () => void;
}) {
  const [step, setStep] = useState<"form" | "done">("form");
  const [groups, setGroups] = useState<GroupOpt[] | null>(null);
  const [rows, setRows] = useState<RowState[]>([newRow()]);
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<CreatedStudent[]>([]);
  const [copied, setCopied] = useState<string | null>(null);

  const centerName = user.center?.name ?? "السنتر";

  // مجموعات المدرس من مرجع الأكاديميات (بيتقري مرة واحدة على فتح الديالوج)
  useEffect(() => {
    if (!open || !teacher) return;
    setStep("form");
    setCreated([]);
    setRowErrors({});
    setRows([newRow()]);
    setGroups(null);
    api<{ groups: Array<GroupOpt & { teacherId: string | null }> }>("/api/academics", { silent: true })
      .then((d) => {
        const mine = d.groups
          .filter((g) => g.teacherId === teacher.id)
          .map((g) => ({ id: g.id, name: g.name, subject: g.subject, grade: g.grade, price: g.price }));
        setGroups(mine);
        if (mine.length > 0) {
          // كل الصفوف الجديدة بتبدأ على أول مجموعة للمدرس (الأقدم)
          setRows((rs) => rs.map((r) => ({ ...r, groupId: mine[0].id })));
        }
      })
      .catch(() => setGroups([]));
  }, [open, teacher]);

  const groupName = useMemo(() => {
    const map = new Map((groups ?? []).map((g) => [g.id, g]));
    return (gid: string) => map.get(gid);
  }, [groups]);

  function setRow(key: number, patch: Partial<RowState>) {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  function addRow() {
    if (rows.length >= 10) {
      toast.error("الحد الأقصى 10 تلاميذ في الفورم الواحد — سجّل الدفعة دي الأول.");
      return;
    }
    // المجموعة بتورث من آخر صف (الاستقبال غالبًا بيسجل دفعة في نفس المجموعة)
    setRows((rs) => [...rs, newRow(rs[rs.length - 1]?.groupId ?? "")]);
  }

  function removeRow(key: number) {
    setRows((rs) => (rs.length > 1 ? rs.filter((r) => r.key !== key) : rs));
  }

  /** فحص العميل — نفس قواعد السيرفر بالظبط عشان الخطأ يبان قبل الإرسال */
  function validate(): RowState[] | null {
    const errs: Record<number, string> = {};
    const seenPhone = new Map<string, number>();
    const seenNameParent = new Map<string, number>();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const rowNo = i + 1;
      const name = normalizeDigits(r.name).replace(/\s+/g, " ").trim();
      if (name.length < 5) { errs[rowNo] = "الاسم كامل مطلوب (3 أسماء على الأقل)"; continue; }
      const phone = normalizeDigits(r.phone).replace(/\D/g, "");
      const parentPhone = normalizeDigits(r.parentPhone).replace(/\D/g, "");
      if (!phone && !parentPhone) { errs[rowNo] = "اكتب رقم موبايل واحد على الأقل (طالب أو ولي أمر)"; continue; }
      if (phone && !/^01[0125]\d{8}$/.test(phone)) { errs[rowNo] = "موبايل الطالب مش رقم مصري صح (01x… 11 رقم)"; continue; }
      if (parentPhone && !/^01[0125]\d{8}$/.test(parentPhone)) { errs[rowNo] = "موبايل ولي الأمر مش رقم مصري صح (01x… 11 رقم)"; continue; }
      if (!r.groupId) { errs[rowNo] = "اختار مجموعة المدرس"; continue; }
      const normPhone = phone || parentPhone;
      const normParent = parentPhone || phone;
      if (seenPhone.has(normPhone)) { errs[rowNo] = `نفس الموبايل متكرر (تلميذ ${seenPhone.get(normPhone)})`; continue; }
      const np = `${name}|${normParent}`;
      if (seenNameParent.has(np)) { errs[rowNo] = `نفس التلميذ متكرر (تلميذ ${seenNameParent.get(np)})`; continue; }
      seenPhone.set(normPhone, rowNo);
      seenNameParent.set(np, rowNo);
    }
    setRowErrors(errs);
    return Object.keys(errs).length === 0 ? rows : null;
  }

  async function save() {
    if (!teacher || !groups || groups.length === 0) return;
    if (!validate()) return;
    setBusy(true);
    try {
      const res = await api<{ created: number; students: CreatedStudent[] }>("/api/teachers/enroll", {
        method: "POST",
        body: {
          teacherId: teacher.id,
          students: rows.map((r) => ({
            name: r.name, phone: r.phone, parentName: r.parentName, parentPhone: r.parentPhone, groupId: r.groupId,
          })),
        },
      });
      setCreated(res.students ?? []);
      setStep("done");
      onDone();
      toast.success(`تم تسجيل ${res.created} تلميذ مع أ/ ${teacher.name} — والكاشير اتبعت له إشعار.`);
    } catch (err) {
      // أخطاء الصفوف من السيرفر (422) → رجوع للتعديل مع تمييز التلميذ نفسه بالأحمر
      const data = (err as Error & { data?: { errors?: { row: number; message: string }[]; error?: string } }).data;
      if (data?.errors?.length) {
        const e: Record<number, string> = {};
        for (const re of data.errors) e[re.row] = re.message;
        setRowErrors(e);
        toast.error(data.error ?? "الفورم فيه مشاكل — عدّل الحقول المظلورة.");
      } else {
        toast.error((err as Error).message || "حصل خطأ — جرب تاني.");
      }
    } finally {
      setBusy(false);
    }
  }

  function portalLink(s: CreatedStudent) {
    return `${window.location.origin}/portal?qr=${s.qrToken}`;
  }

  async function copyPortal(s: CreatedStudent) {
    const link = portalLink(s);
    try {
      await navigator.clipboard.writeText(link);
      setCopied(s.id);
      setTimeout(() => setCopied(null), 1600);
    } catch {
      toast.error("انسخ اللينك يدويًا");
    }
  }

  function sendWa(s: CreatedStudent) {
    const msg = `تم تسجيل ${s.name} في ${centerName} — كود الطالب: ${s.code}.\nلينك بوابة الطالب: ${portalLink(s)}`;
    if (!s.phone) return;
    openWhatsAppHandoff(buildWaUrl(s.phone, msg));
  }

  if (!teacher) return null;

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto nk-scroll">
        {step === "form" ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-lg">
                <span className="w-9 h-9 rounded-xl nk-brand-grad text-white grid place-items-center shrink-0">
                  <GraduationCap className="w-5 h-5" />
                </span>
                تسجيل تلاميذ مع أ/ {teacher.name}
              </DialogTitle>
            </DialogHeader>

            {groups === null ? (
              <div className="py-10 grid place-items-center text-muted-foreground">
                <Loader2 className="w-6 h-6 animate-spin" />
              </div>
            ) : groups.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm font-bold text-muted-foreground">
                أ/ {teacher.name} ملوش مجموعات شغالة — اعمل له مجموعة من تاب المجموعات الأول واربطها بيه.
              </div>
            ) : (
              <div className="space-y-3.5">
                <p className="text-[12px] font-bold text-muted-foreground leading-relaxed">
                  اكتب بيانات كل تلميذ في سطر — تقدر تضيف أكتر من تلميذ مرة واحدة، والمجموعة هي اللي بتحدد المرحلة.
                  بعد الحفظ الكاشير هيوصل له إشعار يكمل معاهم الإجراءات.
                </p>

                {rows.map((r, i) => {
                  const rowNo = i + 1;
                  const err = rowErrors[rowNo];
                  const g = groupName(r.groupId);
                  return (
                    <div key={r.key} className={cn("rounded-2xl border-2 p-3.5 space-y-2.5", err ? "border-rose-300 bg-rose-50/40 dark:bg-rose-950/20" : "border-border bg-card")}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-extrabold text-xs text-muted-foreground flex items-center gap-1.5">
                          <UserPlus className="w-3.5 h-3.5" /> تلميذ <span className="nk-num">{rowNo}</span>
                        </span>
                        {rows.length > 1 && (
                          <button onClick={() => removeRow(r.key)} disabled={busy}
                            className="w-7 h-7 rounded-lg border border-border grid place-items-center text-muted-foreground hover:text-rose-500 hover:border-rose-300 transition"
                            aria-label="شيل التلميذ ده">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <input
                        className={inputCls(!!err)}
                        value={r.name}
                        onChange={(e) => setRow(r.key, { name: e.target.value })}
                        placeholder="اسم التلميذ بالكامل (أحمد محمد علي)"
                      />

                      <div className="grid sm:grid-cols-2 gap-2.5">
                        <SmartPhoneInput value={r.phone} onChange={(v) => setRow(r.key, { phone: v })} placeholder="موبايل التلميذ (اختياري)" hasError={!!err} />
                        <SmartPhoneInput value={r.parentPhone} onChange={(v) => setRow(r.key, { parentPhone: v })} placeholder="موبايل ولي الأمر" hasError={!!err} />
                      </div>

                      <div className="grid sm:grid-cols-2 gap-2.5">
                        <input
                          className={inputCls(false)}
                          value={r.parentName}
                          onChange={(e) => setRow(r.key, { parentName: e.target.value })}
                          placeholder="اسم ولي الأمر (اختياري — بيتستنتج)"
                        />
                        <select
                          className={inputCls(false)}
                          value={r.groupId}
                          onChange={(e) => setRow(r.key, { groupId: e.target.value })}
                        >
                          {groups.map((g2) => (
                            <option key={g2.id} value={g2.id}>
                              {g2.subject} · {g2.grade} · {g2.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      {err ? (
                        <p className="text-[11.5px] font-extrabold text-rose-500">{err}</p>
                      ) : g ? (
                        <p className="text-[11px] font-bold text-muted-foreground">حصة {g.subject}، المرحلة: {g.grade} — سعر الحصة <span className="nk-num">{(g.price / 100).toFixed(0)}</span> ج</p>
                      ) : null}
                    </div>
                  );
                })}

                <button onClick={addRow} disabled={busy}
                  className="w-full h-10 rounded-xl border-2 border-dashed border-border font-extrabold text-sm text-muted-foreground hover:text-foreground hover:border-muted-foreground/40 flex items-center justify-center gap-1.5 transition">
                  <Plus className="w-4 h-4" /> ضيف تلميذ تاني
                </button>

                <div className="flex gap-2 pt-1">
                  <button onClick={save} disabled={busy}
                    className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl py-3.5 shadow active:scale-[0.99] disabled:opacity-60 flex items-center justify-center gap-2">
                    {busy ? <Loader2 className="w-4.5 h-4.5 animate-spin" /> : <UserPlus className="w-4.5 h-4.5" />}
                    سجّل {rows.length > 1 ? <>التلاميذ (<span className="nk-num">{rows.length}</span>)</> : "التلميذ"}
                  </button>
                  <button onClick={onClose} disabled={busy} className="rounded-xl border border-border bg-card font-bold px-5">إلغاء</button>
                </div>
                <p className="text-[11px] text-muted-foreground font-semibold text-center">
                  الكود (5 أرقام) بيتولد أوتوماتيك — والتسجيل كله ولا ولا حاجة، ومفيش تلميذ هيتكرر.
                </p>
              </div>
            )}
          </>
        ) : (
          /* شاشة النجاح — الأكواد ولينكات البورتال جاهزة بضغطة */
          <div className="space-y-4">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-lg">
                <CheckCircle2 className="w-6 h-6 text-emerald-500" />
                اتسجلوا خلاص — الكاشير اتبعت له إشعار
              </DialogTitle>
            </DialogHeader>

            <div className="space-y-2.5">
              {created.map((s) => (
                <div key={s.id} className="rounded-2xl border border-border bg-card p-3.5 flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="font-extrabold text-sm truncate">{s.name}</p>
                    <p className="text-[11px] font-bold text-muted-foreground">
                      كود الطالب: <span className="nk-num font-extrabold text-foreground">{s.code}</span>
                    </p>
                  </div>
                  <button onClick={() => copyPortal(s)}
                    className="h-10 px-3 rounded-xl border border-border font-extrabold text-xs flex items-center gap-1.5 hover:bg-muted/50 transition shrink-0">
                    {copied === s.id ? <CheckCircle2 className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
                    لينك البورتال
                  </button>
                  <button onClick={() => sendWa(s)}
                    className="h-10 px-3 rounded-xl font-extrabold text-xs flex items-center gap-1.5 transition shrink-0"
                    style={{
                      background: "color-mix(in srgb, var(--whatsapp) 13%, transparent)",
                      color: "color-mix(in srgb, var(--whatsapp) 82%, white)",
                    }}>
                    <MessageCircle className="w-4 h-4" /> واتساب
                  </button>
                </div>
              ))}
            </div>

            <p className="text-[11.5px] font-bold text-muted-foreground leading-relaxed">
              التلاميذ دول بقوا في مجموعات أ/ {teacher.name} فورًا — الكاشير (الاستقبال) والمدير وصلكم إشعار بلأكواد
              يكمّل معاهم تحصيل أول حصة وطباعة الكارت.
            </p>

            <button onClick={onClose}
              className="w-full nk-brand-bg text-white font-extrabold rounded-xl py-3.5 shadow active:scale-[0.99]">
              تمام
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
