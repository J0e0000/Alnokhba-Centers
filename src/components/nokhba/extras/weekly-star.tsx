"use client";

import { useEffect, useRef, useState } from "react";
import { Crown, Trophy, Share2, Award } from "lucide-react";
import { toast } from "sonner";
import { api } from "../lib";
import { celebrate } from "./delight";
import { CertificateDialog } from "./certificate";

/* ============================================================
   🏆 نجم الأسبوع (NK+ weeklyStar) — كارت المدير في الداشبورد
   - بيجيب أعلى ٣ طلاب حضورًا آخر ٧ أيام من /api/extras/star
   - مفيش بيانات كافية → الكارت بيختفي كله (مفيش ضجيج)
   - كونفيتي مرة واحدة في اليوم على أول ظهور (localStorage)
   - زرار شهادة تفوق + مشاركة نصية سريعة
============================================================ */

type StarData = {
  weekStart: string; today: string; totalSessions: number;
  top: { id: string; name: string; code: string; count: number }[];
};

const LS_SEEN = (d: string) => `nk_star_seen_${d}`;

export function WeeklyStarCard() {
  const [data, setData] = useState<StarData | null>(null);
  const [failed, setFailed] = useState(false);
  const [certOpen, setCertOpen] = useState(false);
  const burstRef = useRef(false);

  useEffect(() => {
    let alive = true;
    api<StarData>("/api/extras/star", { silent: true })
      .then((d) => alive && setData(d))
      .catch(() => alive && setFailed(true));
    return () => { alive = false; };
  }, []);

  const star = data?.top?.[0] ?? null;
  const runners = data?.top?.slice(1) ?? [];

  // كونفيتي أول ظهور في اليوم بس — مش كل رفريش صفحة
  useEffect(() => {
    if (!star || burstRef.current || !data) return;
    burstRef.current = true;
    try {
      const key = LS_SEEN(data.today);
      if (!localStorage.getItem(key)) {
        localStorage.setItem(key, "1");
        setTimeout(() => celebrate({ rain: true }), 600);
      }
    } catch { /* ignore */ }
  }, [star, data]);

  if (failed || !data || !star) return null;

  async function share() {
    const lines = [
      `🏆 نجم الأسبوع في مركزنا: ${star!.name}`,
      `حضر ${star!.count} حصة من ${data!.totalSessions} آخر ٧ أيام — برافو عليه! 👏`,
      `#النخبة`,
    ].join("\n");
    try {
      if (navigator.share) {
        await navigator.share({ title: "نجم الأسبوع 🏆", text: lines });
        return;
      }
      await navigator.clipboard.writeText(lines);
      toast.success("النص اتنسخ — الصقه في جروب الواتساب 👌");
    } catch { /* المستخدم لغى المشاركة */ }
  }

  return (
    <>
      <div data-tour="weekly-star" className="relative overflow-hidden rounded-3xl border-2 p-5 md:p-6
        border-[color-mix(in_srgb,var(--c-primary)_35%,white)]
        bg-[linear-gradient(135deg,color-mix(in_srgb,var(--c-primary)_7%,transparent),color-mix(in_srgb,var(--c-accent,#10B981)_9%,transparent))]">
        <div className="absolute inset-y-0 start-0 w-1.5 nk-brand-grad" aria-hidden />
        <div className="flex items-start gap-4">
          <span className="rounded-2xl nk-brand-grad text-white p-3 shadow-lg shrink-0" aria-hidden>
            <Trophy className="w-7 h-7" />
          </span>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-extrabold nk-brand-text uppercase tracking-wider">نجم الأسبوع</span>
              <span className="text-[10px] font-bold text-muted-foreground">آخر ٧ أيام · {data.totalSessions} حصة</span>
            </div>
            <h3 className="font-black text-xl md:text-2xl mt-1 flex items-center gap-2">
              <Crown className="w-5 h-5 text-amber-500 shrink-0" aria-hidden />
              <span className="truncate">{star.name}</span>
            </h3>
            <p className="text-sm font-bold text-muted-foreground mt-1">
              حضر <span className="nk-brand-text font-black nk-num">{star.count}</span> حصة — أعلى انتظام في السنتر 👏
              <span className="nk-num text-xs"> · كود {star.code}</span>
            </p>
            {runners.length > 0 && (
              <p className="text-[11px] font-bold text-muted-foreground mt-1.5 truncate">
                وبعده: {runners.map((r, i) => (
                  <span key={r.id}>{i > 0 && " · "}{r.name} <span className="nk-num">({r.count})</span></span>
                ))}
              </p>
            )}
            <div className="flex items-center gap-2 mt-3.5 flex-wrap">
              <button
                onClick={() => setCertOpen(true)}
                className="rounded-xl nk-brand-grad text-white font-extrabold text-xs px-4 py-2.5 shadow flex items-center gap-1.5 active:scale-[0.98] transition">
                <Award className="w-4 h-4" /> اطبع له شهادة
              </button>
              <button
                onClick={share}
                className="rounded-xl border-2 border-border bg-card font-extrabold text-xs px-4 py-2.5 flex items-center gap-1.5 active:scale-[0.98] transition">
                <Share2 className="w-4 h-4" /> شارك
              </button>
            </div>
          </div>
        </div>
      </div>

      <CertificateDialog
        open={certOpen}
        onOpenChange={setCertOpen}
        student={{ id: star.id, name: star.name, code: star.code }}
        presetReason={`انتظام ممتاز: حضر ${star.count} حصة آخر ٧ أيام — نجم الأسبوع`}
      />
    </>
  );
}
