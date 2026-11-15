"use client";

import { useEffect, useState } from "react";
import { UserPlus, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { api } from "./lib";
import { Loading } from "./shared";
import { feedback } from "./feedback";

/* ============================================================
   تسجيل طالب سريع، inline من الريسيبشن (مشترك بين الشاشات)
   ------------------------------------------------------------
   اسم + تليفونات + صف + مجموعات اختيارية → POST /api/students
   (الكود بيتولد على السيرفر + كشف تكرار الموبايل تلقائي).
   المشترك بياخد onCreated، فكل شاشة تكمل الفلو بتاعها بنفسها.

   وضع الاستقبال الذري (اختياري — شاشة الاستقبال بس):
   target = { sessionId | scheduleSlotId } → POST /api/reception/quick-register
   بيسجل الطالب + مجموعته + حضوره في معاملة واحدة، والمرحلة بتتلحّق
   من المجموعة تلقائيًا (preset)، والتكرار القوي بيرجع onDuplicate.
============================================================ */
export function QuickRegisterDialog({ onClose, onCreated, preset, target, onDuplicate }: {
  onClose: () => void;
  onCreated: (st: { id: string; code: string; name: string }) => void;
  /** تعبئة مسبقة من سياق الاستقبال (اسم مكتوب/صف المجموعة المستهدفة) */
  preset?: { name?: string; gradeId?: string; groupId?: string };
  /** وضع الحضور الذري: الحصة المستهدفة — التسجيل والحضور في عملية واحدة */
  target?: { sessionId?: string; scheduleSlotId?: string; label?: string };
  /** طالب مكرر قوي (نفس الاسم + نفس الموبايل) → الشاشة تحوّله لمسار الحضور */
  onDuplicate?: (existing: { id: string; name: string; code: string }) => void;
}) {
  const [academics, setAcademics] = useState<{
    grades: { id: string; name: string }[];
    groups: { id: string; name: string; subject: string; grade: string; gradeId: string }[];
  } | null>(null);
  const [form, setForm] = useState({
    name: preset?.name ?? "",
    phone: "", parentName: "", parentPhone: "",
    gradeId: preset?.gradeId ?? "", groupIds: preset?.groupId ? [preset.groupId] : [],
  });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<typeof academics>("/api/academics").then(setAcademics).catch(() => {});
  }, []);

  useEffect(() => {
    if (academics && !form.gradeId) {
      setForm((f) => ({ ...f, gradeId: academics.grades[0]?.id ?? "" }));
    }
  }, [academics]); // eslint-disable-line react-hooks/exhaustive-deps

  const filteredGroups = academics?.groups.filter((g) => !form.gradeId || g.gradeId === form.gradeId) ?? [];

  async function save() {
    setBusy(true);
    try {
      if (target) {
        // ===== وضع الاستقبال الذري: طالب + تسجيل مجموعة + حضور في معاملة واحدة =====
        const res = await api<{ kind: string; student?: { id: string; code: string; name: string }; existing?: { id: string; name: string; code: string }; error?: string; attendance?: unknown }>(
          "/api/reception/quick-register",
          {
            method: "POST",
            body: {
              name: form.name, phone: form.phone, parentName: form.parentName, parentPhone: form.parentPhone,
              gradeId: form.gradeId || undefined,
              groupId: preset?.groupId || undefined,
              sessionId: target.sessionId, scheduleSlotId: target.scheduleSlotId,
              attend: true, status: "PRESENT",
            },
          },
        );
        if (res.kind === "DUPLICATE" && res.existing) {
          if (onDuplicate) onDuplicate(res.existing);
          else {
            const { toast } = await import("sonner");
            toast.error(res.error ?? "الطالب مسجل خلاص.");
          }
          return;
        }
        if (res.student) onCreated(res.student);
        return;
      }
      const res = await api<{ student: { id: string; code: string; name: string } }>("/api/students", {
        method: "POST",
        body: form,
      });
      onCreated(res.student);
    } catch { /* toast shown */ } finally { setBusy(false); }
  }

  const inputCls = "w-full h-12 rounded-xl border-2 border-input bg-card px-3.5 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus:border-[color:var(--c-primary)]";

  return (
    <div className="fixed inset-0 z-[60] bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div
        className="bg-card w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[92vh] overflow-y-auto nk-scroll"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="font-extrabold text-lg flex items-center gap-2">
            <UserPlus className="w-5 h-5 nk-brand-text" /> تسجيل طالب جديد
          </h3>
          <button onClick={onClose} className="rounded-full hover:bg-muted p-2 text-muted-foreground" aria-label="إغلاق">
            <XCircle className="w-5 h-5" />
          </button>
        </div>
        <p className="text-xs font-bold text-muted-foreground bg-muted/60 rounded-xl px-3 py-2">
          الطالب واقف قدامك؟ سجّله هنا وكمّل حضوره على طول، الكود بيتولد أوتوماتيك.
        </p>

        {target && (
          <p className="text-xs font-extrabold rounded-xl px-3 py-2 border border-emerald-200 bg-emerald-50 text-emerald-800">
            هيتسجل في: <span className="underline">{target.label ?? "الحصة المستهدفة"}</span> — وهيتحسب حضوره فورًا في نفس العملية.
          </p>
        )}

        {!academics ? (
          <Loading label="جاري تحميل المراحل والمجموعات..." />
        ) : (
          <div className="space-y-3">
            <input
              className={inputCls}
              placeholder="اسم الطالب (3 أسماء)"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              autoFocus
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                className={inputCls}
                placeholder="موبايل الطالب"
                inputMode="tel"
                dir="ltr"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
              <input
                className={inputCls}
                placeholder="موبايل ولي الأمر"
                inputMode="tel"
                dir="ltr"
                value={form.parentPhone}
                onChange={(e) => setForm({ ...form, parentPhone: e.target.value })}
              />
            </div>
            <input
              className={inputCls}
              placeholder="اسم ولي الأمر"
              value={form.parentName}
              onChange={(e) => setForm({ ...form, parentName: e.target.value })}
            />
            <select
              className={inputCls}
              value={form.gradeId}
              onChange={(e) => setForm({ ...form, gradeId: e.target.value, groupIds: [] })}
            >
              {academics.grades.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>

            {filteredGroups.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-extrabold text-muted-foreground">المجموعات (اختار اللي هو مشترك فيها):</p>
                <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto nk-scroll p-1">
                  {filteredGroups.map((g) => {
                    const on = form.groupIds.includes(g.id);
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => setForm((f) => ({
                          ...f,
                          groupIds: on ? f.groupIds.filter((x) => x !== g.id) : [...f.groupIds, g.id],
                        }))}
                        className={cn(
                          "rounded-full border px-3 py-1.5 text-xs font-bold transition",
                          on ? "nk-brand-bg text-white border-transparent shadow" : "border-border bg-background hover:bg-muted"
                        )}
                      >
                        {g.subject}: {g.grade} {g.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <button
              onClick={save}
              disabled={busy}
              className="w-full nk-brand-bg text-white font-extrabold rounded-xl px-4 py-3.5 shadow active:scale-[0.99] disabled:opacity-60 flex items-center justify-center gap-2"
            >
              {busy ? <span className="w-5 h-5 rounded-full border-[3px] border-white/60 border-t-white animate-spin" /> : <UserPlus className="w-5 h-5" />}
              سجّله وافتح كارته
            </button>
          </div>
        )}
      </div>
    </div>
  );
}