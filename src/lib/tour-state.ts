/* ============================================================
   حالة الجولة التعليمية (Tour State) — إكمال + استكمال لكل مستخدم.
   - localStorage: مصدر سريع لكل جهاز (مفتاح نفس مفاتيح الكلاسيك القديمة)
   - للستاف (لسهم UserPreference على السيرفر): الحالة بتتخزن server-side
     كمان جوه prefs.tours["<scope>-<userId>"] — فالإكمال بيفضل مع المستخدم
     حتى لو فتح من جهاز تاني. الطلاب والمدرسين مالهمش User rows —
     حالتهم localStorage فقط (نفس الجهاز = نفس الطالب عمليًا).
   - الكتابة على السيرفر debounced ومهمة-fire: فشل الشبكة عمرك ما
     يمنع الجولة نفسها، وبيرجع يحاول مع الخطوة الجاية.
   - الصفر بيانات طلاب/مالية هنا — مجرد مؤشر «الجولة خلصت/وصلت للخطوة كذا».
============================================================ */

export type TourProgress = { done?: boolean; step?: number; snooze?: boolean; v?: number };

const KEY_PREFIX = "nk-tour-";

export function tourScopeKey(scope: string, userId: string): string {
  return `${scope}-${userId}`;
}

function storageKey(scopeKey: string): string {
  return KEY_PREFIX + scopeKey;
}

/** القراءة المحلية — آمنة لو localStorage مقفول (privacy mode) */
export function loadTourLocal(scopeKey: string): TourProgress | null {
  try {
    const raw = localStorage.getItem(storageKey(scopeKey));
    if (!raw) return null;
    if (raw === "1") return { done: true }; // الصيغة القديمة (سلسلة "1")
    const p = JSON.parse(raw) as TourProgress;
    return typeof p === "object" && p !== null ? p : null;
  } catch {
    return null;
  }
}

export function saveTourLocal(scopeKey: string, p: TourProgress): void {
  try { localStorage.setItem(storageKey(scopeKey), JSON.stringify(p)); } catch { /* ignore */ }
}

/* ─── الطبقة السيرفرية (ستاف فقط — /api/preferences) ─── */

let serverToursCache: Record<string, TourProgress> | null = null;
let serverPrefsCache: Record<string, unknown> | null = null; // الـ prefs كاملة — للدمج عند الكتابة
let serverFetchStarted = false;

/** يبدأ جلب تفضيلات المستخدم مرة واحدة لكل جلسة — بيرجع نفس الكاش دايمًا */
export function startServerToursFetch(userId: string): Promise<Record<string, TourProgress>> {
  if (serverToursCache) return Promise.resolve(serverToursCache);
  if (serverFetchStarted) {
    // مستني النتيجة المشتركة — poll خفيف محدود (أسهل من تمرير promise مشترك هنا)
    return new Promise((resolve) => {
      let tries = 0;
      const iv = setInterval(() => {
        if (serverToursCache || ++tries > 50) { clearInterval(iv); resolve(serverToursCache ?? {}); }
      }, 100);
    });
  }
  serverFetchStarted = true;
  return fetch("/api/preferences", { headers: { "content-type": "application/json" } })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      const prefs = (j?.preferences?.prefs ?? {}) as Record<string, unknown>;
      serverPrefsCache = prefs;
      serverToursCache = (prefs.tours ?? {}) as Record<string, TourProgress>;
      return serverToursCache;
    })
    .catch(() => { serverPrefsCache = {}; serverToursCache = {}; return serverToursCache; });
}

let pushTimer: ReturnType<typeof setTimeout> | null = null;
let pendingDraft: Record<string, TourProgress> | null = null;

/** كتابة موحّدة debounced — GET-merge-PUT عشان مايضيّعش تفضيلات تانية (theme/staffBell…) */
export function pushTourProgress(userId: string, scopeKey: string, p: TourProgress): void {
  const draft = pendingDraft ?? {};
  draft[scopeKey] = { ...draft[scopeKey], ...p };
  pendingDraft = draft;
  if (serverToursCache) serverToursCache[scopeKey] = { ...serverToursCache[scopeKey], ...p };
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    const tours = pendingDraft;
    pendingDraft = null;
    if (!tours || !Object.keys(tours).length) return;
    // دمج مع الـ prefs الموجودة (theme/staffBell/…) — الـ PUT بيستبدل الـ JSON كله
    const merged = { ...(serverPrefsCache ?? {}), tours: { ...(serverPrefsCache?.tours as object | undefined ?? {}), ...tours } };
    serverPrefsCache = merged;
    fetch("/api/preferences", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prefs: merged }),
      keepalive: true,
    }).catch(() => { /* fire-and-forget — الجولة نفسها مش معتمدة عليه */ });
  }, 900);
}
