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
============================================================ */
export function QuickRegisterDialog({ onClose, onCreated }: {
  onClose: () => void;
  onCreated: (st: { id: string; code: string; name: string }) => void;
}) {
  const [academics, setAcademics] = useState<{
    grades: { id: string; name: string }[];
    groups: { id: string; name: string; subject: string; grade: string; gradeId: string }[];
  } | null>(null);
  const [form, setForm] = useState({ name: "", phone: "", parentName: "", parentPhone: "", gradeId: "", groupIds: [] as string[] });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<typeof academics>("/api/academics").then(setAcademics).catch(() => {});
  }, []);

  useEffect(() => {
    if (academics && !form.gradeId) {
      setForm((f) => ({ ...f, gradeId: academics.grades[0]?.id ?? "" }));
    }
  }, [academics]);  

  const filteredGroups = academics?.groups.filter((g) => !form.gradeId || g.gradeId === form.gradeId) ?? [];

  async function save() {
    setBusy(true);
    try {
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