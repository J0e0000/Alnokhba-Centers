"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Megaphone, Users, Loader2, Send, CheckCircle2, Target, Trash2, ImagePlus, Clock, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { api, timeAgoAR, formatDateOf, formatTimeISO12, type SessionUser } from "./lib";
import { PageHeader, SectionCard, EmptyState, Loading } from "./shared";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";

type AnnouncementImageMeta = {
  id: string; byteSize: number; mimeType: string; expired: boolean;
};

type Announcement = {
  id: string; title: string; body: string;
  audienceType: string; audienceName: string;
  recipients: number; createdByName: string; createdAt: string;
  images: AnnouncementImageMeta[];
};

type AudienceOption = { id: string; name: string };

type AnnouncementsData = {
  announcements: Announcement[];
  audienceOptions: { grades: AudienceOption[]; groups: AudienceOption[]; subjects: AudienceOption[] };
  publisherScope?: "FULL" | "OWN_GROUPS";
  limits?: { MAX_IMAGES: number; MAX_IMAGE_BYTES: number; DEFAULT_TTL_HOURS: number };
};

const AUDIENCE_TYPES = [
  { id: "ALL", label: "كل الطلاب" },
  { id: "GRADE", label: "مرحلة" },
  { id: "GROUP", label: "مجموعة" },
  { id: "SUBJECT", label: "مادة" },
] as const;

/** خيارات مدة صلاحية الصورة، الافتراضي 24 ساعة (حد أقصى أسبوع على السيرفر) */
const TTL_OPTIONS = [
  { h: 2160, label: "90 يوم" },
  { h: 720, label: "30 يوم" },
  { h: 168, label: "أسبوع" },
  { h: 72, label: "3 أيام" },
  { h: 24, label: "24 ساعة" },
] as const;

/** حدود النص — بنود لوحة الإعلانات ٣ (السيرفر بيفرض نفس الأرقام) */
const TITLE_MAX = 80;
const BODY_MAX = 500;

const MAX_IMAGES = 3;

/**
 * ضغط الصورة على جهاز الناشر (canvas → JPEG q0.82، أطول ضلع 1600px)
 *، مفيش مكتبات ولا ضغط على السيرفر. اللي بتفشل بتترفع زي ما هي لو تحت الحد.
 */
async function compressImage(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
    throw new Error("الصور المسموحة JPG / PNG / WebP بس.");
  }
  if (file.size <= 150 * 1024) return file; // صغيرة أصلًا، مفيش داعي
  const img = await createImageBitmap(file).catch(() => null);
  if (!img) {
    if (file.size <= 2 * 1024 * 1024) return file;
    throw new Error("الصورة أكبر من 2MB، اضغطها وجرب تاني.");
  }
  const MAX_SIDE = 1600;
  const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) { img.close(); return file; }
  ctx.fillStyle = "#ffffff"; // PNG شفاف → خلفية بيضاء بدل أسود
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  img.close();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.82));
  if (!blob || blob.size >= file.size) return file; // الضغط ماغيبش فايدة
  return new File([blob], `${file.name.replace(/\.\w+$/, "")}.jpg`, { type: "image/jpeg" });
}

function kb(size: number): string {
  return size >= 1024 * 1024 ? `${(size / 1024 / 1024).toFixed(1)}MB` : `${Math.round(size / 1024)}KB`;
}

/** عرض الإعلانات، لو embedded (جوّه تاب الرسائل) من غير هيدر منفصل */
export function AnnouncementsView({ user, embedded }: { user: SessionUser; embedded?: boolean }) {
  const [data, setData] = useState<AnnouncementsData | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [audienceType, setAudienceType] = useState<(typeof AUDIENCE_TYPES)[number]["id"]>("ALL");
  const [audienceId, setAudienceId] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState<string | null>(null); // إعلان مستني تأكيد الحذف
  const [deleting, setDeleting] = useState(false);
  // الصور المؤقتة، الاختيار محلي + معاينة، والرفع بيحصل مع النشر نفسه
  const [picked, setPicked] = useState<{ file: File; url: string }[]>([]);
  const [ttlHours, setTtlHours] = useState<number>(2160);
  // بنود لوحة الإعلانات ٢ — تأكيد قبل الإرسال
  const [confirmOpen, setConfirmOpen] = useState(false);
  // بنود لوحة الإعلانات ١ — عدّاد المستلمين الحي من نفس منطق النشر (resolveAnnouncementAudience)
  const [audienceCount, setAudienceCount] = useState<{ count: number; label: string } | null>(null);

  const teacherOnly = data?.publisherScope === "OWN_GROUPS";

  const load = useCallback(() => {
    api<AnnouncementsData>("/api/announcements").then(setData).catch(() => {});
  }, []);

  useEffect(() => { load(); }, [load]);

  // المدرس: خيارات النشر مجموعاته هو بس، نقفل النوع على «مجموعة» أول ما الداتا توصل
  useEffect(() => {
    if (teacherOnly) setAudienceType("GROUP");
  }, [teacherOnly]);

  // بنود لوحة الإعلانات ١ — العدّاد بيتحدث مع تغيير الجمهور، من نفس المصدر اللي النشر بيستخدمه
  useEffect(() => {
    if (audienceType !== "ALL" && !audienceId) { setAudienceCount(null); return; }
    const ps = new URLSearchParams({ type: audienceType });
    if (audienceType !== "ALL") ps.set("id", audienceId);
    let alive = true;
    api<{ count: number; label: string }>(`/api/announcements/audience?${ps}`, { silent: true })
      .then((d) => { if (alive) setAudienceCount(d); })
      .catch(() => { if (alive) setAudienceCount(null); });
    return () => { alive = false; };
  }, [audienceType, audienceId]);

  // تحرير معاينات الصور عند الخروج
  useEffect(() => () => {
    setPicked((ps) => { ps.forEach((p) => URL.revokeObjectURL(p.url)); return []; });
  }, []);

  const types = teacherOnly ? AUDIENCE_TYPES.filter((t) => t.id === "GROUP") : AUDIENCE_TYPES;
  const options =
    audienceType === "GRADE" ? data?.audienceOptions.grades ?? [] :
    audienceType === "GROUP" ? data?.audienceOptions.groups ?? [] :
    audienceType === "SUBJECT" ? data?.audienceOptions.subjects ?? [] : [];

  function addImages(list: FileList | null) {
    if (!list?.length) return;
    const room = MAX_IMAGES - picked.length;
    if (room <= 0) { toast.error(`أقصى ${MAX_IMAGES} صور للإعلان.`); return; }
    const taking = Array.from(list).slice(0, room);
    if (taking.length < list.length) toast.error(`أقصى ${MAX_IMAGES} صور، اتاخد أول ${room}.`);
    for (const f of taking) {
      if (!/^image\/(jpeg|png|webp)$/.test(f.type)) {
        toast.error(`«${f.name}» مش صورة مدعومة، المسموح JPG / PNG / WebP.`);
        continue;
      }
      if (f.size > 20 * 1024 * 1024) { toast.error(`«${f.name}» كبيرة أوي، اختار صورة أصغر.`); continue; }
      setPicked((ps) => [...ps, { file: f, url: URL.createObjectURL(f) }]);
    }
  }

  function removeImage(idx: number) {
    setPicked((ps) => {
      const p = ps[idx];
      if (p) URL.revokeObjectURL(p.url);
      return ps.filter((_, i) => i !== idx);
    });
  }

  /** فتح حوار التأكيد بعد التحقق المحلي — النشر الفعلي بيبقى من الحوار (بنود ٢) */
  function publish() {
    if (title.trim().length < 3) { toast.error("اكتب عنوان واضح للإعلان."); return; }
    if (body.trim().length < 3) { toast.error("اكتب نص الإعلان."); return; }
    if (audienceType !== "ALL" && !audienceId) { toast.error(`اختار ${audienceType === "GRADE" ? "المرحلة" : audienceType === "GROUP" ? "المجموعة" : "المادة"}.`); return; }
    setConfirmOpen(true);
  }

  async function doPublish() {
    if (busy) return;
    setBusy(true);
    try {
      // ضغط محلي قبل الرفع، فشل الضغط لصورة واحدة بيوقف النشر برسالة واضحة
      const files: File[] = [];
      for (const p of picked) {
        try { files.push(await compressImage(p.file)); }
        catch (e) { throw e instanceof Error ? e : new Error("مشكلة في قراءة الصورة."); }
      }
      const fd = new FormData();
      fd.set("title", title.trim());
      fd.set("body", body.trim());
      fd.set("audienceType", audienceType);
      if (audienceType !== "ALL") fd.set("audienceId", audienceId);
      if (files.length > 0) fd.set("ttlHours", String(ttlHours));
      for (const f of files) fd.append("images", f);

      const res = await fetch("/api/announcements", { method: "POST", body: fd, cache: "no-store" });
      if (res.status === 401) { window.location.reload(); return; }
      const json = await res.json().catch(() => ({})) as { error?: string; message?: string; images?: number };
      if (!res.ok) throw new Error(json.error ?? "النشر ماعملش، جرب تاني.");
      toast.success(json.images ? `${json.message} (${json.images} صورة، بتنتهي بعد ${TTL_OPTIONS.find((t) => t.h === ttlHours)?.label ?? `${ttlHours} ساعة`})` : json.message);
      setTitle("");
      setBody("");
      setAudienceType(teacherOnly ? "GROUP" : "ALL");
      setAudienceId("");
      setPicked((ps) => { ps.forEach((p) => URL.revokeObjectURL(p.url)); return []; });
      setTtlHours(24);
      setConfirmOpen(false);
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "النشر ماعملش، جرب تاني.");
      setConfirmOpen(false); // الحوار بيقفل عشان يقدر يعدّل ويعيد — السبب ظاهر في التوست
    } finally { setBusy(false); }
  }

  /** حذف إعلان منشور، مدير أو صاحب الإعلان (السيرفر بيفرض)، optimistic: بيختفي فورًا ويرجع لو فشل */
  async function removeAnnouncement(id: string) {
    if (deleting) return;
    const snapshot = data;
    setDeleting(true);
    // اختفاء فوري من القايمة
    setData((d) => d ? { ...d, announcements: d.announcements.filter((x) => x.id !== id) } : d);
    setConfirmDel(null);
    try {
      const res = await api<{ message: string }>(`/api/announcements/${id}`, { method: "DELETE" });
      toast.success(res.message ?? "الإعلان اتمسح.");
    } catch (e) {
      setData(snapshot); // رجّع القايمة زي ما كانت، الحذف ماعملش
      toast.error(e instanceof Error ? e.message : "الحذف ماعملش، جرب تاني.");
    } finally {
      setDeleting(false);
    }
  }

  const examples = [
    "حصة التاريخ النهاردة هتبدأ 6:30 بدل 6:00.",
    "حصة الجغرافيا هتكون في القاعة 3.",
    "تنبيه: السنتر مغلق يوم الجمعة للصيانة.",
  ];

  return (
    <div className="space-y-5">
      {!embedded && (
        <PageHeader
          title="الإعلانات"
          subtitle="إعلان واحد → إشعار لكل طالب في الجمهور المحدد تلقائيًا"
        />
      )}

      {/* ===== create form ===== */}
      <SectionCard title="إعلان جديد" icon={<Megaphone className="w-4 h-4" />}>
        <div className="space-y-3.5">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-sm font-bold">العنوان</label>
              {/* بنود لوحة الإعلانات ٣ — عدّاد حروف ظاهر */}
              <span className={cn(
                "text-[10px] font-extrabold tabular-nums",
                title.length >= TITLE_MAX ? "text-rose-600" : title.length >= TITLE_MAX * 0.85 ? "text-amber-600" : "text-muted-foreground/70",
              )}>
                {title.length}/{TITLE_MAX}
              </span>
            </div>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value.slice(0, TITLE_MAX))}
              placeholder="مثلاً: تغيير موعد حصة التاريخ"
              className="w-full h-12 rounded-xl border-2 border-input bg-card px-3.5 font-bold text-sm focus-visible:outline-none focus-visible:border-[color:var(--c-primary)]"
              disabled={busy}
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-sm font-bold">نص الإعلان</label>
              <span className={cn(
                "text-[10px] font-extrabold tabular-nums",
                body.length >= BODY_MAX ? "text-rose-600" : body.length >= BODY_MAX * 0.85 ? "text-amber-600" : "text-muted-foreground/70",
              )}>
                {body.length}/{BODY_MAX}
              </span>
            </div>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value.slice(0, BODY_MAX))}
              placeholder="اكتب الإعلان ببساطة، الطالب هيقرأه على موبايله"
              className="w-full min-h-[90px] rounded-xl border-2 border-input bg-card px-3.5 py-2.5 font-semibold text-sm resize-none focus-visible:outline-none focus-visible:border-[color:var(--c-primary)]"
              disabled={busy}
            />
            <div className="flex flex-wrap gap-1.5 mt-2">
              {examples.map((ex, i) => (
                <button
                  key={i}
                  onClick={() => setBody(ex)}
                  className="text-[10px] font-bold text-muted-foreground bg-muted/60 border border-border rounded-full px-2.5 py-1 hover:bg-muted transition"
                  disabled={busy}
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-sm font-bold mb-1.5 flex items-center gap-1.5">
              <Target className="w-4 h-4 text-muted-foreground" /> الجمهور
              {teacherOnly && <span className="text-[10px] font-bold text-muted-foreground/70">(مجموعاتك بس)</span>}
            </label>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {types.map((t) => (
                <button
                  key={t.id}
                  onClick={() => { setAudienceType(t.id); setAudienceId(""); }}
                  className={cn(
                    "rounded-full px-3.5 py-2 text-xs font-extrabold border transition active:scale-[0.98]",
                    audienceType === t.id
                      ? "nk-brand-bg text-white border-transparent shadow"
                      : "bg-card border-border text-muted-foreground",
                  )}
                  disabled={busy}
                >
                  {t.label}
                </button>
              ))}
            </div>
            {options.length > 0 && (
              <select
                value={audienceId}
                onChange={(e) => setAudienceId(e.target.value)}
                className="w-full h-12 rounded-xl border-2 border-input bg-card px-3 font-bold text-sm focus-visible:outline-none focus-visible:border-[color:var(--c-primary)]"
                disabled={busy}
              >
                <option value="">اختار</option>
                {options.map((o) => (
                  <option key={o.id} value={o.id}>{o.name}</option>
                ))}
              </select>
            )}
            {teacherOnly && options.length === 0 && (
              <p className="text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                مفيش مجموعات مرتبطة بحسابك، كلم الإدارة تربط حسابك بمجموعاتك من الجداول.
              </p>
            )}
            {/* بنود لوحة الإعلانات ١ — عدّاد المستلمين قبل الإرسال، بيتحدث مع تغيير الجمهور */}
            <p className="text-[11px] font-extrabold text-muted-foreground flex items-center gap-1.5 mt-1">
              <Users className="w-3.5 h-3.5" />
              {audienceType !== "ALL" && !audienceId
                ? "اختار الجمهور عشان نشوف عدد المستلمين."
                : audienceCount
                  ? <>سيتم الإرسال إلى <span className="nk-brand-text">{audienceCount.count}</span> طالب{audienceCount.label ? ` — ${audienceCount.label}` : ""}</>
                  : <>بحسب عدد المستلمين…</>
              }
            </p>
          </div>

          {/* ===== صور مرفقة (مؤقتة) ===== */}
          <div>
            <label className="text-sm font-bold mb-1.5 flex items-center gap-1.5">
              <ImagePlus className="w-4 h-4 text-muted-foreground" /> صور مرفقة
              <span className="text-[10px] font-bold text-muted-foreground/70">(اختياري، أقصى {MAX_IMAGES})</span>
            </label>
            {picked.length > 0 && (
              <div className="flex flex-wrap gap-2 mb-2">
                {picked.map((p, i) => (
                  <div key={p.url} className="relative">
                    <img src={p.url} alt={`صورة ${i + 1}`} className="w-16 h-16 rounded-xl object-cover border border-border" />
                    <button
                      onClick={() => removeImage(i)}
                      aria-label="شيل الصورة"
                      className="absolute -top-1.5 -end-1.5 w-5 h-5 rounded-full bg-rose-600 text-white grid place-items-center shadow active:scale-90"
                      disabled={busy}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {picked.length < MAX_IMAGES && (
                <label className={cn(
                  "cursor-pointer rounded-xl border-2 border-dashed border-border bg-muted/40 px-3.5 py-2.5 text-xs font-extrabold text-muted-foreground hover:bg-muted transition active:scale-[0.98] inline-flex items-center gap-1.5",
                  busy && "pointer-events-none opacity-60",
                )}>
                  <ImagePlus className="w-4 h-4" /> ضيف صورة
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    className="hidden"
                    onChange={(e) => { addImages(e.target.files); e.currentTarget.value = ""; }}
                    disabled={busy}
                  />
                </label>
              )}
              {picked.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] font-bold text-muted-foreground inline-flex items-center gap-1"><Clock className="w-3 h-3" /> الصورة تظهر لمدة:</span>
                  {TTL_OPTIONS.map((t) => (
                    <button
                      key={t.h}
                      onClick={() => setTtlHours(t.h)}
                      className={cn(
                        "rounded-full px-2.5 py-1 text-[10px] font-extrabold border transition active:scale-[0.98]",
                        ttlHours === t.h ? "nk-brand-bg text-white border-transparent" : "bg-card border-border text-muted-foreground",
                      )}
                      disabled={busy}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {picked.length > 0 && (
              <p className="text-[10px] font-bold text-muted-foreground/80 mt-1.5 leading-relaxed">
                الصور بتتضغط على جهازك قبل الرفع وبتتشال أوتوماتيك بعد المدة المختارة، بعدها الإعلان يفضل ظاهر بنصه من غير الصورة.
              </p>
            )}
          </div>

          <button
            onClick={publish}
            disabled={busy}
            className="w-full nk-brand-bg text-white font-extrabold rounded-xl px-4 py-3.5 shadow flex items-center justify-center gap-2 active:scale-[0.99] disabled:opacity-60"
          >
            {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <Send className="w-5 h-5" />}
            نشر الإعلان
          </button>
          <p className="text-[11px] font-bold text-muted-foreground leading-relaxed">
            الإعلان بيظهر للطالب في تاب «الإعلانات» في البورتال (/portal)، ولو فعّل تنبيهات الموبايل بيوصله Push كمان. الطلاب اللي مش في الجمهور مش بيوصّلهم خالص.
          </p>
        </div>
      </SectionCard>

      {/* ===== history ===== */}
      <SectionCard title="الإعلانات المنشورة" icon={<CheckCircle2 className="w-4 h-4" />}>
        {!data ? (
          <Loading />
        ) : data.announcements.length === 0 ? (
          <EmptyState icon={<Megaphone className="w-8 h-8" />} title="لسه مفيش إعلانات" hint="انشر أول إعلان من فوق." />
        ) : (
          <ul className="divide-y">
            {data.announcements.map((a) => {
              const canDelete = user.role === "MANAGER" || a.createdByName === user.name;
              const confirming = confirmDel === a.id;
              const liveImages = a.images.filter((im) => !im.expired);
              const expiredImages = a.images.filter((im) => im.expired);
              return (
              <li key={a.id} className="py-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-extrabold text-sm">{a.title}</p>
                    <p className="text-xs font-semibold text-muted-foreground mt-1 leading-relaxed line-clamp-2">{a.body}</p>
                    {a.images.length > 0 && (
                      <div className="flex items-center gap-1.5 mt-1.5">
                        {liveImages.map((im) => (
                          <img
                            key={im.id}
                            src={`/api/announcements/images/${im.id}`}
                            alt="صورة الإعلان"
                            loading="lazy"
                            className="w-10 h-10 rounded-lg object-cover border border-border"
                          />
                        ))}
                        {expiredImages.map((im) => (
                          <span
                            key={im.id}
                            title="الصورة انتهت صلاحيتها واتمسحت"
                            className="w-10 h-10 rounded-lg border border-dashed border-border bg-muted/50 grid place-items-center text-muted-foreground"
                          >
                            <Clock className="w-3.5 h-3.5" />
                          </span>
                        ))}
                        <span className="text-[10px] font-bold text-muted-foreground">
                          {liveImages.length > 0
                            ? `${liveImages.length} صورة، بتشال بعد شوية`
                            : `${expiredImages.length} صورة انتهت`}
                        </span>
                      </div>
                    )}
                    <p className="text-[10px] font-bold text-muted-foreground mt-1.5 flex items-center gap-1.5 flex-wrap">
                      <span className="nk-brand-bg-soft nk-brand-text rounded-full px-2 py-0.5">{a.audienceName}</span>
                      <span className="inline-flex items-center gap-1"><Users className="w-3 h-3" /> {a.recipients} طالب</span>
                      {/* بنود لوحة الإعلانات ٥ — شارة «تم الإرسال» + التاريخ الفعلي + اللي نشر */}
                      <span className="inline-flex items-center gap-0.5 rounded-full border border-emerald-200 bg-emerald-50 text-emerald-700 px-2 py-0.5 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300">
                        <CheckCircle2 className="w-3 h-3" /> تم الإرسال
                      </span>
                      <span>· {a.createdByName}</span>
                      <span>· {formatDateOf(a.createdAt)} {formatTimeISO12(a.createdAt)}</span>
                      <span>· {timeAgoAR(a.createdAt)}</span>
                    </p>
                  </div>
                  {canDelete && (
                    <button
                      onClick={() => confirming ? void removeAnnouncement(a.id) : setConfirmDel(a.id)}
                      onMouseLeave={() => confirming && setConfirmDel(null)}
                      disabled={deleting}
                      aria-label={confirming ? "تأكيد الحذف" : "حذف الإعلان"}
                      title={confirming ? "دوس تاني للتأكيد" : "حذف الإعلان (بيتشال من بورتال الطلاب كمان)"}
                      className={cn(
                        "shrink-0 rounded-lg p-2 border transition active:scale-95 disabled:opacity-50",
                        confirming
                          ? "bg-rose-600 text-white border-rose-600 animate-pulse"
                          : "text-muted-foreground hover:text-rose-600 hover:border-rose-300 border-border bg-card",
                      )}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                {confirming && (
                  <p className="text-[11px] font-bold text-rose-600 mt-1 m-0">دوس زرار الحذف تاني للتأكيد، هيتشال من بورتال {a.recipients} طالب.</p>
                )}
              </li>
              );
            })}
          </ul>
        )}
      </SectionCard>

      {/* ===== بنود لوحة الإعلانات ٢ — تأكيد قبل الإرسال: الجمهور + العدد + التراجع ===== */}
      <Dialog open={confirmOpen} onOpenChange={(o) => !o && setConfirmOpen(false)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Send className="w-4 h-4" /> تأكيد النشر؟
            </DialogTitle>
            <DialogDescription className="text-[11px]">
              راجع الجمهور والعدد قبل الإرسال — الإعلان بيوصلكم فورًا.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2.5">
            <div className="rounded-xl border border-border bg-muted/40 px-3 py-2.5 space-y-1">
              <p className="text-[12px] font-extrabold">
                الجمهور: {audienceCount?.label ?? (audienceType === "ALL" ? "كل الطلاب" : "—")}
              </p>
              <p className="text-[12px] font-extrabold">
                سيتم الإرسال إلى <span className="nk-brand-text">{audienceCount ? audienceCount.count : "…"}</span> طالب
              </p>
              {audienceType === "ALL" && (
                <p className="text-[10.5px] font-bold text-amber-700 dark:text-amber-400">
                  ده بثّ لكل الطلاب النشطين في السنتر — اتأكد قبل الإرسال.
                </p>
              )}
            </div>
            <p className="text-[10.5px] font-bold text-muted-foreground leading-relaxed">
              النشر فوري — بيوصلكم إشعارات البورتال وتنبيهات الموبايل على طول، ومش هيرجع غير بالتراجع من شريط التراجع بعد النشر.
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => setConfirmOpen(false)}
                className="flex-1 rounded-xl border border-border py-2.5 text-xs font-extrabold hover:bg-muted"
              >
                رجوع
              </button>
              <button
                onClick={doPublish}
                disabled={busy}
                className="flex-1 rounded-xl nk-brand-bg text-white py-2.5 text-xs font-extrabold disabled:opacity-60 flex items-center justify-center gap-1.5"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} انشر الآن
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
