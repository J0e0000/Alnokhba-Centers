"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Sparkles, X, Send, Mic, MicOff, Maximize2, Minimize2, History,
  BrainCircuit, Loader2, WifiOff, GraduationCap, ListChecks, Lightbulb,
  Volume2, VolumeX, ThumbsUp, ThumbsDown, EyeOff,
  ShieldCheck,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { api } from "./lib";
import type { SessionUser } from "./lib";
import { startMicRecording, type RecordingSession } from "./voice-recorder";
import {
  AgentCardView, ConfirmationCard, PlanCard, StepChip, ErrorCard, SuccessCard,
  type AgentCard, type StepItem, type CardActionHandler,
} from "./agent-cards";
import { ZakiInsightsPanel } from "./zaki";
import { ZakiRobot } from "@/components/zaki/zaki-robot";
import { useZakiRobotState } from "@/components/zaki/use-zaki-robot-state";
import { ZAKI_STATE_AR, ZAKI_STATE_DOT } from "@/components/zaki/zaki-status";
import { prepareSpeechText } from "@/lib/speech-text";

/* ============================================================
   ZAKI AGENT، واجهة الوكيل الذكي (spec §10/§12/§18/§29/§35-§43)
   زكي = الشخصية (moods وحركات وردود)، العقل = orchestrator سيرفري.
   الموبايل أولًا: bottom-sheet + وضع fullscreen + مايك صوتي.
============================================================ */

type ChatItem =
  | { id: string; kind: "user"; text: string }
  | { id: string; kind: "agent"; text: string; plan?: string[]; options?: string[] }
  | { id: string; kind: "step"; step: StepItem }
  | { id: string; kind: "cards"; cards: AgentCard[] }
  | { id: string; kind: "confirmation"; confirmationId: string; summary: string; risk: string }
  | { id: string; kind: "error"; text: string; retry?: boolean; voiceRetry?: boolean }
  | { id: string; kind: "success"; text: string };

type AgentEvent = {
  type: string;
  state?: string;
  taskId?: string;
  title?: string;
  status?: string;
  id?: string;
  kind?: string;
  text?: string;
  plan?: string[];
  options?: string[];
  step?: StepItem;
  cards?: AgentCard[];
  confirmationId?: string;
  summary?: string;
  risk?: string;
  message?: string;
};

const STATE_LABEL: Record<string, string> = {
  UNDERSTANDING: "بفهم طلبك…",
  ANALYZING: "بشوف البيانات…",
  PLANNING: "برتب الخطوات…",
  EXECUTING: "بنفذ…",
  VERIFYING: "بتأكد من النتيجة…",
  TRANSCRIBING: "بحوّل صوتك لنص…",
  WAITING_CONFIRMATION: "مستني تأكيدك",
  COMPLETED: "خلصت",
  FAILED: "حصلت مشكلة",
};

const STATE_ICON: Record<string, React.ReactNode> = {
  UNDERSTANDING: <BrainCircuit className="w-3.5 h-3.5" />,
  ANALYZING: <Sparkles className="w-3.5 h-3.5" />,
  PLANNING: <ListChecks className="w-3.5 h-3.5" />,
  EXECUTING: <Loader2 className="w-3.5 h-3.5 animate-spin" />,
  VERIFYING: <CheckCircleIcon />,
  WAITING_CONFIRMATION: <ShieldIcon />,
};

function CheckCircleIcon() { return <span className="nk-num">✓</span>; }
function ShieldIcon() { return <ShieldCheck className="w-4 h-4" aria-hidden="true" />; }

/* ---------- أمثلة واختصارات (spec §19/§37/§41) ---------- */
const EXAMPLES: { label: string; text: string }[] = [
  { label: "إيه اللي حصل النهارده؟", text: "إيه اللي حصل النهارده؟" },
  { label: "مين غايب النهارده؟", text: "مين غايب النهارده؟" },
  { label: "اللي غابوا أكتر من 3 مرات", text: "هاتلي الطلبة اللي غابوا أكتر من 3 مرات" },
  { label: "ابحث عن طالب", text: "هاتلي " },
  { label: "إيه المجموعات اللي عندي؟", text: "إيه المجموعات اللي عندي؟" },
  { label: "ملخص الحضور", text: "اعمللي تقرير الحضور الأسبوع ده" },
];

function quickActionsFor(view?: string): { label: string; text: string }[] {
  if (view === "students") {
    return [
      { label: "تقرير الطالب المفتوح", text: "طلّعلي تقريره" },
      { label: "اللي غابوا أكتر من 3 مرات", text: "هاتلي الطلبة اللي غابوا أكتر من 3 مرات" },
      { label: "ابحث عن طالب", text: "هاتلي " },
    ];
  }
  if (view === "today" || view === "scan" || view === "schedule") {
    return [
      { label: "مين غايب النهارده؟", text: "مين غايب النهارده؟" },
      { label: "افتح حضور الحصة", text: "افتح حضور حصة " },
      { label: "الغياب المتكرر", text: "مين الطلبة اللي غيابهم متكرر؟" },
    ];
  }
  if (view === "accounting") {
    return [
      { label: "ملخص الأسبوع", text: "اعمللي تقرير عن أداء الطلاب الأسبوع ده" },
      { label: "أهم المشاكل", text: "إيه أهم المشاكل الموجودة؟" },
    ];
  }
  return [
    { label: "إيه أهم حاجة محتاجة متابعة؟", text: "إيه أهم حاجة محتاجة متابعة النهارده؟" },
    { label: "ملخص النهاردة", text: "بصلي كده على اللي حصل النهارده" },
    { label: "اللي غابوا أكتر من 3 مرات", text: "هاتلي الطلبة اللي غابوا أكتر من 3 مرات" },
  ];
}

const HINTS: Record<string, string> = {
  students: "تقدر تقول: «اعمللي تقرير عن الطالب ده» وأنا هفهم تقصد مين.",
  today: "تقدر تقول: «مين غايب النهارده؟» وأنا هطلعهم لك.",
  schedule: "تقدر تقول: «افتح حضور حصة كذا» وأنا هجهزها.",
  home: "جرّب: «إيه أهم حاجة محتاجة متابعة؟»",
};

/* ---------- البرنامج التعليمي (spec §35) ---------- */
const TUTORIAL: { title: string; body: string; demo?: React.ReactNode }[] = [
  { title: "كلمني بطريقتك العادية", body: "مفيش أوامر محفوظة، قول اللي عايزه طبيعي: «مين غايب النهارده؟»" },
  { title: "بفهم وبشوف البيانات", body: "أنا بفهم طلبك وببص على داتا سنترك الحقيقية قبل ما أجاوب." },
  { title: "لو الشغل خطوات، بخطط الأول", body: "هوريك خطة قصيرة (من غير حشو) وببدأ تنفيذ خطوة خطوة." },
  { title: "التغييرات المهمة بتاخد تأكيدك", body: "أي تعديل على البيانات هعرضلك بالظبط هعمل إيه، مفيش حاجة بتحصل من غير إذنك." },
  { title: "وبتأكد إن اللي اتعمل حصل فعلًا", body: "بعد التنفيذ براجع الداتابيز نفسها وأقولك النتيجة الحقيقية." },
  { title: "بالعربي أو English", body: "«هاتلي تقرير أحمد» أو \"Show today's attendance\"، الاتنين زي بعض." },
];

/* ---------- الصوت (spec §11)، مدخل صوتي + رد صوتي اختياري ---------- */
type SRResultItem = { transcript: string };
type SRResult = { isFinal: boolean; 0: SRResultItem; length: number };
type SREvent = { resultIndex: number; results: { length: number; [i: number]: SRResult } };
type SRErrorEvent = { error?: string };
type SpeechRecognitionLike = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((ev: SREvent) => void) | null;
  onend: (() => void) | null;
  onerror: ((ev: SRErrorEvent) => void) | null;
  start(): void; stop(): void;
};
type SRWindow = Window & { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };

/** أخطاء التعرف على الصوت، رسائل مفهومة بدل مايك صامت */
const VOICE_ERRORS: Record<string, string> = {
  "not-allowed": "المايك مقفول، اسمح للموقع بالمايك من أيقونة القفل جوه المتصفح وجرب تاني.",
  "service-not-allowed": "خدمة المايك مرفوضة من المتصفح، اسمح بالوصول للمايك من إعدادات الموقع.",
  "audio-capture": "مفيش مايك متوصل أو المتصفح مش شايفه، اتأكد من التوصيل وجرب.",
  "network": "التعرف على الصوت محتاج إنترنت شغال، اتأكد من الاتصال وجرب تاني.",
  "language-not-supported": "المتصفح ده مش بيدعم التعرف على العربي، جرب Chrome أو Edge.",
};

export function AgentDock({ user, view }: { user: SessionUser; view: string }) {
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(false); // زكي متخفي، تاب صغير في الركن بس (تجربة «ميبقاش عائق»)
  const [fullscreen, setFullscreen] = useState(false);
  const [mode, setMode] = useState<"chat" | "tasks" | "tutorial">("chat");
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [presetQuestions, setPresetQuestions] = useState<{ key: string; label: string }[]>([]); // الأسئلة الجاهزة، جوه الشات علطول
  const [presetBusy, setPresetBusy] = useState<string | null>(null);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [state, setState] = useState<string>("IDLE");
  const [running, setRunning] = useState(false);
  const [input, setInput] = useState("");
  const [listening, setListening] = useState(false);
  const [online, setOnline] = useState(true);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [tasks, setTasks] = useState<{ id: string; title: string; status: string; createdAt: string }[]>([]);
  const [hintHidden, setHintHidden] = useState(true);
  const [hasVoice, setHasVoice] = useState(false);
  const [hasTts, setHasTts] = useState(false);
  const [ttsOn, setTtsOn] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [micStarting, setMicStarting] = useState(false);
  const [voiceDraft, setVoiceDraft] = useState(false); // نص صوتي مستني مراجعة المستخدم قبل الإرسال
  const [speaking, setSpeaking] = useState(false); // صوت زكي شغال دلوقتي فعلًا (TTS حقيقي)
  const [successTick, setSuccessTick] = useState(0); // عدّاد النجاح المؤكد، للروبوت
  const [failureTick, setFailureTick] = useState(0); // عدّاد الفشل المؤكد، للروبوت

  const taskIdRef = useRef<string | null>(null);
  const lastUserText = useRef<string>("");
  const ctxRef = useRef<{ studentId?: string; sessionId?: string }>({});
  const scrollRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const finalTranscriptRef = useRef("");
  const manualStopRef = useRef(false);
  const lastAgentTextRef = useRef("");
  const recordingRef = useRef<RecordingSession | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const speakAudioRef = useRef<HTMLAudioElement | null>(null);
  const silenceTimerRef = useRef(0);
  const levelRef = useRef({ lastLoud: 0, started: 0 });

  // قدرات الصوت، بعد التركيب فقط (تفادي اختلاف SSR)
  useEffect(() => {
    // المايك السيرفري (تسجيل WAV + تعرف على السيرفر) شغال على كل المتصفحات الحديثة —
    // ده الأساس. التعرف جوه المتصفح بقى فول باك بس.
    const hasSR = !!((window as SRWindow).SpeechRecognition || (window as SRWindow).webkitSpeechRecognition);
    setHasVoice(!!navigator.mediaDevices?.getUserMedia || hasSR);
    setHasTts(true); // صوت زكي سيرفري دلوقتي، الزرار دايمًا ظاهر
    setTtsOn(localStorage.getItem("nk-agent-tts") !== "0"); // الصوت مفتوح افتراضيًا، سهل كتمه من زرار السماعة
    setHidden(localStorage.getItem("nk-agent-hidden") === "1"); // آخر اختيار إخفاء للمستخدم
  }, []);

  /* ---------- الرد الصوتي (TTS)، صوت عربي سيرفري على كل المتصفحات ----------
     معظم أجهزة الكمبيوتر مفيهاش صوت عربي جاهز في المتصفح، فبنولّد الصوت
     سيرفري (/api/agent/speak) ولو فشل نرجع لصوت المتصفح لو متاح. */
  const shutUp = useCallback(() => {
    try { window.speechSynthesis?.cancel(); } catch { /* صامت */ }
    try { speakAudioRef.current?.pause(); } catch { /* صامت */ }
    speakAudioRef.current = null;
    setSpeaking(false);
  }, []);

  const browserSpeak = useCallback((clean: string) => {
    if (!("speechSynthesis" in window) || !clean) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(clean.slice(0, 420));
      const voices = window.speechSynthesis.getVoices();
      const ar = voices.find((v) => v.lang?.toLowerCase().startsWith("ar"));
      if (ar) u.voice = ar;
      u.lang = ar?.lang ?? "ar-EG";
      u.rate = 1.05;
      u.pitch = 1;
      u.onstart = () => setSpeaking(true);
      u.onend = () => setSpeaking(false);
      u.onerror = () => setSpeaking(false);
      window.speechSynthesis.speak(u);
    } catch { /* صامت، الصوت إضافة مش شرط */ }
  }, []);

  const speak = useCallback((text: string) => {
    // تحضير النطق (أرقام/سعات/تواريخ/فلوس بالحروف العربي)، نفس التحضير على السيرفر
    // (idempotent) عشان فول باك المتصفح كمان ينطق صح، والسيرفر لو طبّقه تاني مفيش فرق.
    const clean = prepareSpeechText(
      text
        .replace(/[*_#`>•—–…]/g, " ")
        .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, " ")
        .replace(/\s+/g, " ")
        .trim(),
    );
    if (!clean) return;
    fetch("/api/agent/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: clean }),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`speak-http-${res.status}`);
        const blob = await res.blob();
        if (!blob.type.startsWith("audio")) throw new Error("speak-type");
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        speakAudioRef.current = audio;
        audio.onended = () => {
          URL.revokeObjectURL(url);
          if (speakAudioRef.current === audio) speakAudioRef.current = null;
          setSpeaking(false);
        };
        await audio.play();
        setSpeaking(true);
      })
      .catch(() => browserSpeak(clean)); // فول باك، صوت المتصفح لو فيه عربي
  }, [browserSpeak]);

  // سياق الصفحة، من shell (view) + من أحداث التطبيق (طالب/حصة مفتوحة)
  useEffect(() => {
    const onCtx = (e: Event) => {
      const d = (e as CustomEvent).detail as { studentId?: string; sessionId?: string };
      ctxRef.current = { studentId: d.studentId, sessionId: d.sessionId };
    };
    window.addEventListener("nk-agent-context", onCtx);
    return () => window.removeEventListener("nk-agent-context", onCtx);
  }, []);

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    setOnline(navigator.onLine);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, []);

  // تلميح السياق، يظهر مرة لكل واجهة
  useEffect(() => {
    if (!open) return;
    const key = `nk-agent-hint-${view}`;
    setHintHidden(localStorage.getItem(key) === "1");
  }, [open, view]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [items, state]);

  const push = useCallback((item: ChatItem) => setItems((prev) => [...prev, item]), []);

  const handleEvent = useCallback((e: AgentEvent) => {
    switch (e.type) {
      case "state":
        setState(e.state ?? "IDLE");
        break;
      case "task":
        if (e.taskId) taskIdRef.current = e.taskId;
        break;
      case "message": {
        if (e.kind === "error") {
          push({ id: e.id ?? crypto.randomUUID(), kind: "error", text: e.text ?? "حصلت مشكلة.", retry: true });
        } else if (e.kind === "question") {
          lastAgentTextRef.current = e.text ?? "";
          push({ id: e.id ?? crypto.randomUUID(), kind: "agent", text: e.text ?? "", options: e.options });
        } else {
          lastAgentTextRef.current = e.text ?? "";
          push({ id: e.id ?? crypto.randomUUID(), kind: "agent", text: e.text ?? "", plan: e.plan });
        }
        break;
      }
      case "step":
        if (e.step) push({ id: crypto.randomUUID(), kind: "step", step: e.step });
        break;
      case "cards":
        if (e.cards?.length) push({ id: crypto.randomUUID(), kind: "cards", cards: e.cards });
        break;
      case "confirmation":
        setState("WAITING_CONFIRMATION");
        if (e.confirmationId) {
          push({ id: crypto.randomUUID(), kind: "confirmation", confirmationId: e.confirmationId, summary: e.summary ?? "", risk: e.risk ?? "MEDIUM" });
        }
        break;
      case "done":
        setRunning(false);
        setState(e.status === "COMPLETED" ? "COMPLETED" : e.status === "FAILED" ? "FAILED" : e.status === "WAITING_CONFIRMATION" ? "WAITING_CONFIRMATION" : "IDLE");
        // إشارات مؤكدة للروبوت، النجاح/الفشل بس لما يحصل فعلًا
        if (e.status === "COMPLETED") setSuccessTick((v) => v + 1);
        else if (e.status === "FAILED") setFailureTick((v) => v + 1);
        // الرد الصوتي، آخر رسالة من زكي (النتيجة النهائية أو السؤال)، مفيش ترديد للخطوات
        if (ttsOn && e.status !== "FAILED" && lastAgentTextRef.current) speak(lastAgentTextRef.current);
        break;
      case "error":
        setRunning(false);
        setFailureTick((v) => v + 1);
        push({ id: crypto.randomUUID(), kind: "error", text: e.message ?? "خطأ غير متوقع.", retry: true });
        break;
    }
  }, [push, ttsOn, speak]);

  const runSSE = useCallback(async (url: string, body: Record<string, unknown>) => {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunning(true);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        // السيرفر غالبًا بيبعت رسالة عربية واضحة (صلاحية/اشتراك/...)، نعرضها بدل
        // رسالة «مش قادر أوصل للسيرفر» المضللة اللي خاصة بفشل الشبكة بس.
        let serverMsg = "";
        try {
          const j = (await res.json()) as { error?: unknown };
          if (j && typeof j.error === "string" && j.error.trim()) serverMsg = j.error.trim();
        } catch { /* مفيش JSON، فشل شبكة/بوابة */ }
        throw new Error(serverMsg || `agent-http-${res.status}`);
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const parts = buf.split("\n\n");
        buf = parts.pop() ?? "";
        for (const p of parts) {
          const line = p.trim();
          if (!line.startsWith("data:")) continue;
          try { handleEvent(JSON.parse(line.slice(5).trim())); } catch { /* skip */ }
        }
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        setRunning(false);
        setFailureTick((v) => v + 1); // فشل شبكة مؤكد، الروبوت بيعرضه مؤقتًا
        const m = (e as Error).message ?? "";
        // رسالة السيرفر الواضحة تُعرض زي ما هي، «مش قادر أوصل» لفشل الشبكة بس
        const isServerMsg = m && !m.startsWith("agent-http-");
        push({ id: crypto.randomUUID(), kind: "error", text: isServerMsg ? m : "مش قادر أوصل للسيرفر، شوف اتصالك وجرب تاني.", retry: true });
      }
    } finally {
      abortRef.current = null;
      setRunning(false);
    }
  }, [handleEvent, push]);

  const send = useCallback((text: string) => {
    const t = text.trim();
    if (!t || running || !online) return;
    shutUp(); // صوت جديد بيلغي أي رد سابق لسه بيتقري
    lastUserText.current = t;
    setInput("");
    setVoiceDraft(false); // النص اتبعت، المراجعة خلصت
    push({ id: crypto.randomUUID(), kind: "user", text: t });
    setMode("chat");
    void runSSE("/api/agent/message", {
      text: t,
      taskId: taskIdRef.current ?? undefined,
      context: { view, ...ctxRef.current },
    });
  }, [online, push, running, runSSE, view, shutUp]);

  const retry = useCallback(() => {
    if (lastUserText.current) send(lastUserText.current);
  }, [send]);

  /* ---------- الأسئلة الجاهزة جوه الشات (بدل لوحة الاستفهام المنفصلة) ----------
     بتتحمّل مرة واحدة لما زكي يفتح، بضغطة تجاوب حتمي فوري من غير ما يروح للموديل. */
  useEffect(() => {
    if (!open || presetQuestions.length) return;
    api<{ questions: { key: string; label: string }[] }>("/api/zaki?questions=1", { silent: true })
      .then((d) => setPresetQuestions(d.questions ?? []))
      .catch(() => {});
  }, [open, presetQuestions.length]);

  const askPreset = useCallback(async (key: string, label: string) => {
    if (presetBusy || running) return;
    setPresetBusy(key);
    push({ id: crypto.randomUUID(), kind: "user", text: label });
    try {
      const a = await api<{ title: string; body: string; items?: { label: string; sub?: string }[] }>(
        "/api/zaki",
        { method: "POST", body: { q: key } },
      );
      const itemsText = (a.items ?? []).slice(0, 5).map((i) => `• ${i.label}${i.sub ? `، ${i.sub}` : ""}`).join("\n");
      const text = [a.title, a.body, itemsText].filter(Boolean).join("\n");
      push({ id: crypto.randomUUID(), kind: "agent", text });
      speak(text);
    } catch {
      push({ id: crypto.randomUUID(), kind: "error", text: "مش قادر أوصل للسيرفر دلوقتي، جرب تاني." });
    } finally {
      setPresetBusy(null);
    }
  }, [presetBusy, running, push, speak]);

  const decide = useCallback(async (decision: "confirm" | "cancel") => {
    if (!taskIdRef.current || confirmBusy) return;
    setConfirmBusy(true);
    setItems((prev) => prev.filter((i) => i.kind !== "confirmation"));
    push({ id: crypto.randomUUID(), kind: "user", text: decision === "confirm" ? "أكّد، نفّذ" : "ألغى العملية" });
    await runSSE("/api/agent/confirm", { taskId: taskIdRef.current, decision });
    setConfirmBusy(false);
  }, [confirmBusy, push, runSSE]);

  const stop = useCallback(() => {
    abortRef.current?.abort();
    setRunning(false);
    setState("IDLE");
  }, []);

  /* ---------- الصوت، تسجيل سيرفري شغال على كل المتصفحات (spec §11) ----------
     الأساس: نسجل WAV من المايك ونحوّله نص على السيرفر (/api/agent/transcribe) —
     التعرف بيحصل سيرفري بعيد عن مشاكل متصفح معينة أو غياب دعم العربي.
     الفول باك: التعرف جوه المتصفح (Web Speech) لو السيرفر مش متاح. */
  const pushVoiceError = useCallback((text: string, canRetryVoice = false) => {
    push({ id: crypto.randomUUID(), kind: "error", text, retry: false, voiceRetry: canRetryVoice });
  }, [push]);

  const clearSilenceTimer = useCallback(() => {
    if (silenceTimerRef.current) {
      window.clearInterval(silenceTimerRef.current);
      silenceTimerRef.current = 0;
    }
  }, []);

  const finalizeRecording = useCallback(async (sess: RecordingSession) => {
    setListening(false);
    setTranscribing(true);
    setState("TRANSCRIBING");
    try {
      const { base64 } = await sess.stop();
      // تلميح لغة التعرف: آخر نص مستخدم متاح (كتابة أو رسالة)، عربي افتراضيًا (المنتج عربي-أولًا)،
      // وإنجليزي لو آخر نص لاتيني خالص. بيرفع دقة whisper مع التسجيلات القصيرة.
      let lastText = input;
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i];
        if (it.kind === "user") { lastText = it.text || input; break; }
      }
      const voiceLang = /[\u0600-\u06FF]/.test(lastText) || !/[a-zA-Z]/.test(lastText) ? "ar" : "en";
      const d = await api<{ text: string; provider?: string; model?: string }>("/api/agent/transcribe", {
        method: "POST",
        body: { audio: base64, lang: voiceLang },
        silent: true,
      });
      const text = String(d.text ?? "").trim();
      setTranscribing(false);
      setState("IDLE");
      if (text) {
        // مراجعة قبل الإرسال (spec 8C): النص بيروح مربع الكتابة، المستخدم يراجع/يعدل ويبعت بنفسه.
        // الصوت مش بيتنفذ على طول، نفس قواعد الأمان بتاعة الكتابة بتنطبق على الطلبات الصوتية.
        setInput(text);
        setVoiceDraft(true);
        window.setTimeout(() => inputRef.current?.focus(), 60);
      } else {
        pushVoiceError("مقدرتش أسمع كلام واضح، قرّب من المايك واتكلم بعدل وجرب تاني.", true);
      }
    } catch (e) {
      setTranscribing(false);
      setState("IDLE");
      pushVoiceError(e instanceof Error && e.message ? e.message : "حصلت مشكلة في تحويل الصوت، جرب تاني.", true);
    }
  }, [pushVoiceError]);

  /** فول باك، التعرف جوه المتصفح (Chrome/Edge غالبًا) */
  const startBrowserRecognition = useCallback(() => {
    const w = window as SRWindow;
    const SRCtor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!SRCtor) {
      pushVoiceError("المايك مش متاح دلوقتي، اسمح بالمايك من أيقونة القفل جنب العنوان وجرب تاني.");
      return;
    }
    try {
      const rec = new SRCtor();
      rec.lang = "ar-EG";
      rec.continuous = false;
      rec.interimResults = true;
      finalTranscriptRef.current = "";
      manualStopRef.current = false;
      rec.onresult = (ev) => {
        let interim = "";
        for (let i = 0; i < ev.results.length; i++) {
          const r = ev.results[i];
          const tr = r[0]?.transcript ?? "";
          if (r.isFinal) finalTranscriptRef.current += (finalTranscriptRef.current ? " " : "") + tr;
          else interim += tr;
        }
        setInput(finalTranscriptRef.current || interim);
      };
      rec.onend = () => {
        setListening(false);
        const t = finalTranscriptRef.current.trim();
        if (t && !manualStopRef.current) {
          // فول باك المتصفح كمان بيمر على المراجعة قبل الإرسال
          setInput(t);
          setVoiceDraft(true);
          window.setTimeout(() => inputRef.current?.focus(), 60);
        }
      };
      rec.onerror = (ev) => {
        setListening(false);
        const code = ev.error ?? "";
        if (code === "aborted" || code === "no-speech") return;
        pushVoiceError(VOICE_ERRORS[code] ?? "حصلت مشكلة في المايك، جرب تاني.");
      };
      recognitionRef.current = rec;
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
      pushVoiceError("مقدرتش شغّل المايك، قفل أي تاب تاني بيستخدم المايك وجرب تاني.");
    }
  }, [pushVoiceError]);

  const toggleMic = useCallback(() => {
    if (listening || transcribing || micStarting) {
      if (micStarting) return; // لسه بنطلب الإذن، ممنوع مسجّلين متوازيين
      // الضغطة التانية = خلصت الكلام → تحويل لنص ومراجعة قبل الإرسال
      manualStopRef.current = true;
      clearSilenceTimer();
      const sess = recordingRef.current;
      recordingRef.current = null;
      if (sess) {
        void finalizeRecording(sess);
        return;
      }
      try { recognitionRef.current?.stop(); } catch { /* صامت */ }
      setListening(false);
      return;
    }
    // لو زكي بيتكلم دلوقتي، اسكت قبل ما نسمع
    shutUp();
    setMicStarting(true);
    levelRef.current = { lastLoud: Date.now(), started: Date.now() };
    void startMicRecording({
      onLevel: (level) => { if (level > 0.05) levelRef.current.lastLoud = Date.now(); },
    })
      .then((sess) => {
        setMicStarting(false);
        recordingRef.current = sess;
        manualStopRef.current = false;
        setListening(true);
        // وقف تلقائي لما المستخدم يسكت ~1.8 ثانية، تجربة مساعد صوتي حقيقي
        silenceTimerRef.current = window.setInterval(() => {
          if (!recordingRef.current) return;
          const now = Date.now();
          if (now - levelRef.current.started > 1400 && now - levelRef.current.lastLoud > 1800) {
            const s = recordingRef.current;
            recordingRef.current = null;
            clearSilenceTimer();
            void finalizeRecording(s);
          }
        }, 250);
      })
      .catch(() => {
        setMicStarting(false);
        // تسجيل WAV مش متاح (إذن/جهاز) → فول باك لتعرف المتصفح لو موجود
        startBrowserRecognition();
      });
  }, [listening, transcribing, micStarting, finalizeRecording, shutUp, startBrowserRecognition, clearSilenceTimer]);

  const toggleTts = useCallback(() => {
    setTtsOn((v) => {
      const nv = !v;
      localStorage.setItem("nk-agent-tts", nv ? "1" : "0");
      if (!nv) shutUp();
      return nv;
    });
  }, [shutUp]);

  /* ---------- المهام السابقة ---------- */
  const loadTasks = useCallback(async () => {
    try {
      const d = await api<{ tasks: { id: string; title: string; status: string; createdAt: string }[] }>("/api/agent/tasks", { silent: true });
      setTasks(d.tasks ?? []);
    } catch { /* silent */ }
  }, []);

  const openTask = useCallback(async (id: string) => {
    try {
      const d = await api<{
        task: {
          id: string; title: string; status: string; result: { cards?: AgentCard[] } | null;
          messages: { id: string; role: string; kind: string; content: { text?: string; plan?: string[]; need_info?: { question?: string; options?: string[] } } }[];
          confirmations: { id: string; summary: string; risk: string; status: string }[];
        };
      }>(`/api/agent/tasks/${id}`, { silent: true });
      const rebuilt: ChatItem[] = [];
      for (const m of d.task.messages) {
        if (m.role === "user" && !m.content.text?.startsWith("[")) {
          rebuilt.push({ id: m.id, kind: "user", text: m.content.text ?? "" });
        } else if (m.role === "assistant") {
          if (m.content.need_info) {
            rebuilt.push({ id: m.id, kind: "agent", text: m.content.need_info.question ?? "", options: m.content.need_info.options });
          } else if (m.content.text || m.content.plan) {
            rebuilt.push({ id: m.id, kind: "agent", text: m.content.text ?? "", plan: m.content.plan });
          }
        }
      }
      for (const c of d.task.confirmations) {
        if (c.status === "PENDING") {
          rebuilt.push({ id: c.id, kind: "confirmation", confirmationId: c.id, summary: c.summary, risk: c.risk });
        }
      }
      if (d.task.result?.cards?.length) {
        rebuilt.push({ id: "result", kind: "cards", cards: d.task.result.cards });
      }
      taskIdRef.current = d.task.id;
      setItems(rebuilt);
      setMode("chat");
      setState(d.task.status === "WAITING_CONFIRMATION" ? "WAITING_CONFIRMATION" : "IDLE");
    } catch { /* silent */ }
  }, []);

  const onCardAction: CardActionHandler = useCallback((a) => {
    if (a.action === "agent" && a.text) {
      send(a.text);
      return;
    }
    if (a.action === "navigate" && a.view) {
      window.dispatchEvent(new CustomEvent("nk-navigate", { detail: { view: a.view, studentId: a.studentId } }));
      setOpen(false);
    }
  }, [send]);

  const firstTime = typeof window !== "undefined" && !localStorage.getItem("nk-agent-tutorial-v1");
  const showTutorialOnOpen = useCallback(() => {
    if (!localStorage.getItem("nk-agent-tutorial-v1")) setMode("tutorial");
    else setMode("chat");
  }, []);

  const finishTutorial = useCallback(() => {
    localStorage.setItem("nk-agent-tutorial-v1", "1");
    setMode("chat");
  }, []);

  /* ---------- إخفاء/إظهار زكي (مش عائق لما مش محتاجه) ----------
     الإخفاء بيشيل الزرار العائم بالكامل ويسيب تاب صغير جدًا في الركن —
     الضغط عليه (أو Ctrl+Shift+Z) بيرجّع زكي فورًا. الاختيار محفوظ لكل مستخدم. */
  const hideZaki = useCallback(() => {
    localStorage.setItem("nk-agent-hidden", "1");
    setHidden(true);
    setOpen(false);
  }, []);

  const showZaki = useCallback(() => {
    localStorage.setItem("nk-agent-hidden", "0");
    setHidden(false);
    setOpen(true);
    showTutorialOnOpen();
  }, [showTutorialOnOpen]);

  // اختصار استرجاع زكي من الكيبورد، لو التاب الصغير اتغطى بأي عنصر تاني
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && (e.key === "Z" || e.key === "z")) {
        e.preventDefault();
        showZaki();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showZaki]);

  const stateLabel = STATE_LABEL[state];

  // حالة الروبوت، محوّلة من إشارات الوكيل الحقيقية فقط (بدون اختراع حالات)
  const robotState = useZakiRobotState({
    agentState: state,
    running,
    listening,
    transcribing,
    speaking,
    successTick,
    failureTick,
  });

  return (
    <>
      {/* الزرار العائم، شخصية زكي الحية بتعكس الحالة الحقيقية (64–80px)، بيختفي لو المستخدم خبّاه */}
      {!hidden && (
        <motion.button
          initial={{ scale: 0, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ delay: 0.6, type: "spring", stiffness: 260, damping: 18 }}
          onClick={() => { setOpen(true); showTutorialOnOpen(); }}
          aria-label={`افتح زكي، وكيل النخبة الذكي. ${ZAKI_STATE_AR[robotState]}`}
          className={cn(
            "fixed bottom-[5.4rem] lg:bottom-6 end-4 z-[70] rounded-full flex items-center justify-center",
            "w-[4.25rem] h-[4.25rem] md:w-[4.75rem] md:h-[4.75rem] drop-shadow-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          )}
        >
          <ZakiRobot state={robotState} size={68} ariaHidden interactive={!running} />
          {/* نقطة الحالة، الوضع مش معتمد على الحركة وحدها */}
          <span aria-hidden="true" className={cn("absolute bottom-0 end-0 w-3.5 h-3.5 rounded-full border-2 border-background", ZAKI_STATE_DOT[robotState])} />
        </motion.button>
      )}

      {/* التاب الصغير، لما زكي متخفي: زرار هادي جدًا في الركن بيرجّعه، وبيعرض نقطة حالة لو شغّال */}
      {hidden && (
        <button
          onClick={showZaki}
          aria-label={`إظهار زكي، وكيل النخبة الذكي. ${ZAKI_STATE_AR[robotState]}`}
          title="إظهار زكي (Ctrl+Shift+Z)"
          className={cn(
            "fixed bottom-[4.75rem] md:bottom-1.5 end-1.5 z-[70] h-8 w-8 rounded-full",
            "bg-background/85 backdrop-blur border border-border shadow-sm",
            "flex items-center justify-center opacity-75 hover:opacity-100",
            "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          )}
        >
          <ZakiRobot state={robotState} size={24} antenna={false} interactive={false} floorShadow={false} ariaHidden />
          {(running || state === "WAITING_CONFIRMATION") && (
            <span aria-hidden="true" className={cn("absolute -top-0.5 -end-0.5 w-2.5 h-2.5 rounded-full border border-background", ZAKI_STATE_DOT[robotState])} />
          )}
        </button>
      )}

      {/* ملاحظات زكي الحتمية (نفس لوحة القواعد القديمة) */}
      <ZakiInsightsPanel open={insightsOpen} onClose={() => setInsightsOpen(false)} />

      {/* لوحة الوكيل */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ type: "spring", stiffness: 300, damping: 28 }}
            className={cn(
              "fixed z-[85] flex flex-col overflow-hidden",
              fullscreen
                ? "inset-x-0 bottom-0 top-0 rounded-none"
                : "inset-x-2 bottom-2 rounded-3xl max-h-[85dvh] md:inset-x-auto md:end-6 md:bottom-24 md:w-[27rem] md:max-h-[78vh]",
            )}
          >
            <div className="nk-card rounded-3xl shadow-2xl border border-border overflow-hidden flex flex-col h-full min-h-0">
              {/* الهيدر، موبايل: روبوت وأيقونات أصغر + عنوان مقطوع بسطر عشان العمود ميضغطش ويلفّ حرف حرف */}
              <div className="nk-brand-grad text-white p-2.5 md:p-3.5 flex items-center gap-2 md:gap-2.5 shrink-0">
                <ZakiRobot state={robotState} size={40} antenna={false} interactive={false} floorShadow={false} ariaHidden className="drop-shadow-md shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="font-black leading-tight text-sm md:text-base whitespace-nowrap overflow-hidden text-ellipsis">زكي، وكيل النخبة</p>
                  <p className="text-[10.5px] font-bold text-white/85 flex items-center gap-1 whitespace-nowrap overflow-hidden text-ellipsis">
                    {running || state === "WAITING_CONFIRMATION" ? (
                      <>{STATE_ICON[state] ?? <Loader2 className="w-3 h-3 shrink-0 animate-spin" />} <span className="truncate">{stateLabel ?? "بشتغل…"}</span></>
                    ) : (
                      "جاهز، قولّي عايز إيه"
                    )}
                  </p>
                </div>
                {hasTts && (
                  <button onClick={toggleTts} aria-label={ttsOn ? "كتم صوت زكي" : "تشغيل صوت زكي"} className="p-1.5 md:p-2 rounded-xl hover:bg-white/15 shrink-0">
                    {ttsOn ? <Volume2 className="w-4 h-4 md:w-4.5 md:h-4.5" /> : <VolumeX className="w-4 h-4 md:w-4.5 md:h-4.5" />}
                  </button>
                )}
                <button onClick={() => { setMode("tasks"); void loadTasks(); }} aria-label="المهام" className="p-1.5 md:p-2 rounded-xl hover:bg-white/15 shrink-0">
                  <History className="w-4 h-4 md:w-4.5 md:h-4.5" />
                </button>
                {!fullscreen && (
                  <button onClick={() => setFullscreen(true)} aria-label="شاشة كاملة" className="p-1.5 md:p-2 rounded-xl hover:bg-white/15 md:hidden shrink-0">
                    <Maximize2 className="w-4 h-4 md:w-4.5 md:h-4.5" />
                  </button>
                )}
                {fullscreen && (
                  <button onClick={() => setFullscreen(false)} aria-label="تصغير" className="p-1.5 md:p-2 rounded-xl hover:bg-white/15 md:hidden shrink-0">
                    <Minimize2 className="w-4 h-4 md:w-4.5 md:h-4.5" />
                  </button>
                )}
                <button onClick={hideZaki} aria-label="إخفاء زكي من الشاشة" title="إخفاء زكي من الشاشة، بيرجع من التاب الصغير في الركن (أو Ctrl+Shift+Z)" className="p-1.5 md:p-2 rounded-xl hover:bg-white/15 shrink-0">
                  <EyeOff className="w-4 h-4 md:w-4.5 md:h-4.5" />
                </button>
                <button onClick={() => setOpen(false)} aria-label="إغلاق" className="p-1.5 md:p-2 rounded-xl hover:bg-white/15 shrink-0">
                  <X className="w-4 h-4 md:w-4.5 md:h-4.5" />
                </button>
              </div>

              {/* شريط الحالة أثناء الشغل */}
              {(running || transcribing || state === "WAITING_CONFIRMATION") && (
                <div className="shrink-0 bg-muted/60 border-b border-border px-4 py-1.5 flex items-center gap-2">
                  {STATE_ICON[state] ?? <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span className="text-[11px] font-black">{stateLabel ?? "بشتغل…"}</span>
                  {running && (
                    <button onClick={stop} className="ms-auto text-[10px] font-extrabold text-muted-foreground underline underline-offset-2">
                      إيقاف
                    </button>
                  )}
                </div>
              )}

              {/* الجسم */}
              <div ref={scrollRef} className="flex-1 overflow-y-auto nk-scroll p-3.5 space-y-3 min-h-0">
                {/* ==== البرنامج التعليمي ==== */}
                {mode === "tutorial" && <Tutorial onFinish={finishTutorial} onSkip={finishTutorial} />}

                {/* ==== تاريخ المهام ==== */}
                {mode === "tasks" && (
                  <TasksView tasks={tasks} onOpen={openTask} onBack={() => setMode("chat")} />
                )}

                {/* ==== الشات ==== */}
                {mode === "chat" && (
                  <>
                    {items.length === 0 ? (
                      <div className="space-y-4 py-2">
                        <div className="text-center space-y-1.5">
                          <div className="mx-auto w-fit">
                            <ZakiRobot state={robotState} size={112} ariaLabel="زكي، مساعدك الذكي" />
                          </div>
                          <p className="font-black text-base">أنا زكي، وكيل سنترك</p>
                          <p className="text-[11px] font-bold text-muted-foreground leading-relaxed max-w-[32ch] mx-auto">
                            اسألني عن أي حاجة في سنترك، غياب، مديونية، تحصيل، حصص، مصروفات، مستحقات المدرسين، مبيعات الكتب، امتحانات ونتايجها، أو أي سؤال عام — وهجاوبك بأرقام حقيقية من الداتا.
                          </p>
                          <p className="text-[11px] font-bold text-muted-foreground leading-relaxed max-w-[32ch] mx-auto">
                            وكمان بنفّذ شغل فعلي: تسجيل دفعة، تعديل حضور، إلغاء حصة، رسالة لمدرس، وبطلب تأكيدك قبل أي خطوة حساسة.
                          </p>
                          <p className="text-[10px] font-extrabold nk-brand-text">اكتب بأي صيغة تريحك، هفهمك حتى لو الجملة مش مطابقة حرفيًا.</p>
                        </div>
                        {presetQuestions.length > 0 && (
                          <div className="space-y-1.5">
                            <p className="text-[10px] font-black text-muted-foreground text-center">أسئلة جاهزة، إجابة فورية</p>
                            <div className="flex flex-wrap gap-1.5 justify-center">
                              {presetQuestions.map((p) => (
                                <button
                                  key={p.key}
                                  onClick={() => askPreset(p.key, p.label)}
                                  disabled={presetBusy === p.key}
                                  className="rounded-full nk-brand-bg text-white px-3 py-2 text-[11px] font-extrabold active:scale-[0.97] transition disabled:opacity-60"
                                >
                                  {presetBusy === p.key ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : p.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                        <div className="flex flex-wrap gap-1.5 justify-center">
                          {EXAMPLES.map((ex) => (
                            <button
                              key={ex.label}
                              onClick={() => (ex.text.endsWith(" ") ? setInput(ex.text) : send(ex.text))}
                              className="rounded-full border nk-brand-border nk-brand-bg-soft px-3 py-2 text-[11px] font-extrabold nk-brand-text active:scale-[0.97] transition"
                            >
                              {ex.label}
                            </button>
                          ))}
                        </div>
                        <button
                          onClick={() => setInsightsOpen(true)}
                          className="w-full rounded-2xl border border-border bg-muted/40 px-3 py-2.5 text-[11px] font-extrabold text-muted-foreground flex items-center justify-center gap-1.5"
                        >
                          <Lightbulb className="w-3.5 h-3.5" /> ملاحظات زكي الحتمية عن سنترك
                        </button>
                      </div>
                    ) : (
                      items.map((it) => <ItemView key={it.id} item={it} onAction={onCardAction} onRetry={retry} onVoiceRetry={toggleMic} onDecide={decide} confirmBusy={confirmBusy} onPick={send} />)
                    )}

                    {/* تلميح سياقي */}
                    {!hintHidden && HINTS[view] && (
                      <div className="rounded-2xl border border-dashed nk-brand-border nk-brand-bg-soft px-3 py-2.5 flex items-start gap-2">
                        <Lightbulb className="w-3.5 h-3.5 nk-brand-text shrink-0 mt-0.5" />
                        <p className="text-[11px] font-bold flex-1 leading-relaxed">{HINTS[view]}</p>
                        <button
                          onClick={() => { localStorage.setItem(`nk-agent-hint-${view}`, "1"); setHintHidden(true); }}
                          className="text-[10px] font-extrabold text-muted-foreground shrink-0"
                        >
                          متظهرش تاني
                        </button>
                      </div>
                    )}

                    {/* اختصارات سياقية */}
                    {items.length > 0 && !running && (
                      <div className="flex flex-wrap gap-1.5">
                        {quickActionsFor(view).map((q) => (
                          <button
                            key={q.label}
                            onClick={() => (q.text.endsWith(" ") ? setInput(q.text) : send(q.text))}
                            className="rounded-full border border-border bg-background px-3 py-1.5 text-[10.5px] font-extrabold text-muted-foreground active:scale-[0.97] transition"
                          >
                            {q.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* شريط الإدخال */}
              {mode === "chat" && (
                <div className="shrink-0 border-t border-border bg-background p-2.5">
                  {!online && (
                    <p className="text-[10.5px] font-extrabold text-amber-600 dark:text-amber-400 flex items-center gap-1.5 mb-1.5">
                      <WifiOff className="w-3.5 h-3.5" /> مستني الاتصال… الطلب مش هيتبعت لحد ما النت يرجع
                    </p>
                  )}
                  {voiceDraft && !listening && !transcribing && input.trim() && (
                    <div className="flex items-center gap-1.5 mb-1.5 rounded-xl border nk-brand-border nk-brand-bg-soft px-2.5 py-1.5">
                      <Mic className="w-3.5 h-3.5 nk-brand-text shrink-0" />
                      <p className="text-[10.5px] font-extrabold nk-brand-text flex-1 leading-snug">
                        تم تحويل كلامك لنص، راجعه وعدّله لو محتاج واضغط إرسال
                      </p>
                      <button
                        onClick={() => { setVoiceDraft(false); setInput(""); }}
                        className="text-[10px] font-extrabold text-muted-foreground hover:text-foreground shrink-0"
                      >
                        إلغاء
                      </button>
                    </div>
                  )}
                  <div className="flex items-end gap-1.5">
                    {hasVoice && (
                      <button
                        onClick={toggleMic}
                        disabled={micStarting}
                        aria-label={micStarting ? "بطلب إذن المايك…" : listening ? "خلصت الكلام، حول النص وراجعه" : "تسجيل صوتي"}
                        className={cn(
                          "w-10 h-10 rounded-2xl grid place-items-center shrink-0 border transition",
                          listening
                            ? "bg-rose-600 text-white border-rose-600 animate-pulse"
                            : transcribing || micStarting
                              ? "nk-brand-bg text-white border-transparent"
                              : "border-border bg-muted/50 text-muted-foreground hover:nk-brand-border",
                        )}
                      >
                        {transcribing || micStarting ? (
                          <Loader2 className="w-4.5 h-4.5 animate-spin" />
                        ) : listening ? (
                          <MicOff className="w-4.5 h-4.5" />
                        ) : (
                          <Mic className="w-4.5 h-4.5" />
                        )}
                      </button>
                    )}
                    <input
                      ref={inputRef}
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(input); } }}
                      placeholder={
                        transcribing
                          ? "بحوّل صوتك لنص…"
                          : micStarting
                            ? "بطلب إذن المايك… اسمح من المتصفح"
                            : listening
                              ? "بتسمعك… اتكلم عادي وهوقف لوحدي لما تسكت"
                              : voiceDraft
                                ? "ده كلامك المحوّل، راجعه وعدّله لو محتاج واضغط إرسال"
                                : "اكتب طلبك… مثال: مين غايب النهارده؟"
                      }
                      disabled={running || !online}
                      className="flex-1 min-w-0 rounded-2xl border border-input bg-background px-3.5 py-2.5 text-sm font-bold outline-none focus:ring-2 nk-brand-ring disabled:opacity-50"
                      maxLength={1000}
                    />
                    <button
                      onClick={() => send(input)}
                      disabled={running || !online || !input.trim()}
                      aria-label="إرسال"
                      className="w-10 h-10 rounded-2xl nk-brand-bg text-white grid place-items-center shrink-0 disabled:opacity-40 active:scale-[0.96] transition"
                    >
                      {running ? <Loader2 className="w-4.5 h-4.5 animate-spin" /> : <Send className="w-4.5 h-4.5" />}
                    </button>
                  </div>
                  <p className="text-[9px] font-bold text-muted-foreground mt-1.5 text-center">
                    زكي بينفذ بصلاحيات حسابك وبيطلب تأكيدك لأي تعديل، زرار «؟» فوق يوريك تقدر تطلبه إيه
                  </p>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

/* ============================================================
   تقييم رد زكي (§8 حلقة التحسين)، إبهامين صغيرين، هادي وفوق تشوش
   الفشل صامت، التقييم اختياري ومش لازم يعطل أي حاجة
============================================================ */
function FeedbackThumbs({ messageId }: { messageId: string }) {
  const [sent, setSent] = useState<"UP" | "DOWN" | null>(null);
  const rate = (v: "UP" | "DOWN") => {
    if (sent) return;
    setSent(v);
    void fetch("/api/agent/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messageId, feedback: v }),
    }).catch(() => { /* صامت */ });
  };
  return (
    <div className="flex items-center gap-1 opacity-60 hover:opacity-100 transition" aria-label="تقييم الرد">
      <button
        onClick={() => rate("UP")}
        aria-label="رد مفيد"
        className={cn("rounded-full p-1 transition active:scale-90", sent === "UP" ? "text-emerald-600 bg-emerald-500/10" : "text-muted-foreground")}
      >
        <ThumbsUp className="w-3 h-3" />
      </button>
      <button
        onClick={() => rate("DOWN")}
        aria-label="رد مش مفيد"
        className={cn("rounded-full p-1 transition active:scale-90", sent === "DOWN" ? "text-red-600 bg-red-500/10" : "text-muted-foreground")}
      >
        <ThumbsDown className="w-3 h-3" />
      </button>
    </div>
  );
}

/* ============================================================
   عرض عنصر شات واحد
============================================================ */
function ItemView({
  item, onAction, onRetry, onVoiceRetry, onDecide, confirmBusy, onPick,
}: {
  item: ChatItem;
  onAction: CardActionHandler;
  onRetry: () => void;
  onVoiceRetry?: () => void;
  onDecide: (d: "confirm" | "cancel") => void;
  confirmBusy: boolean;
  onPick?: (t: string) => void;
}) {
  if (item.kind === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-2xl rounded-te-sm bg-muted px-3.5 py-2.5 text-sm font-bold leading-relaxed">
          {item.text}
        </div>
      </div>
    );
  }
  if (item.kind === "agent") {
    // التقييم بس على رسايل ليها id حقيقي من السيرفر (cuid من غير شرطات)، عشان يوصل للرسالة الصحيحة
    const isServerId = !item.id.includes("-");
    return (
      <div className="space-y-2">
        {item.plan && <PlanCard plan={item.plan} />}
        {item.text && (
          <div className="max-w-[92%] rounded-2xl rounded-ts-sm nk-brand-bg-soft border nk-brand-border px-3.5 py-2.5 text-sm font-bold leading-relaxed">
            {item.text}
          </div>
        )}
        {item.text && isServerId && <FeedbackThumbs messageId={item.id} />}
        {item.options?.length ? (
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {item.options.map((opt, i) => (
              <button
                key={i}
                onClick={() => onPick?.(opt)}
                className="rounded-full border nk-brand-border nk-brand-bg-soft px-3 py-1.5 text-[11px] font-extrabold nk-brand-text active:scale-[0.97] transition"
              >
                {opt}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    );
  }
  if (item.kind === "step") return <StepChip step={item.step} />;
  if (item.kind === "cards") {
    return (
      <div className="space-y-2">
        {item.cards.map((c, i) => <AgentCardView key={i} card={c} onAction={onAction} />)}
      </div>
    );
  }
  if (item.kind === "confirmation") {
    return <ConfirmationCard summary={item.summary} risk={item.risk} onDecide={onDecide} busy={confirmBusy} />;
  }
  if (item.kind === "error") {
    const retryFn = item.voiceRetry && onVoiceRetry ? onVoiceRetry : item.retry ? onRetry : undefined;
    return <ErrorCard text={item.text} onRetry={retryFn} retryLabel={item.voiceRetry ? "سجل تاني" : undefined} />;
  }
  if (item.kind === "success") return <SuccessCard text={item.text} />;
  return null;
}

/* ============================================================
   البرنامج التعليمي، قصير بتقود زكي (spec §35)
============================================================ */
function Tutorial({ onFinish, onSkip }: { onFinish: () => void; onSkip: () => void }) {
  const [i, setI] = useState(0);
  const step = TUTORIAL[i];
  const last = i === TUTORIAL.length - 1;
  return (
    <div className="space-y-4 py-4">
      <div className="text-center space-y-2">
        <div className="w-14 h-14 mx-auto rounded-3xl nk-brand-grad text-white grid place-items-center shadow-lg">
          <GraduationCap className="w-7 h-7" />
        </div>
        <p className="font-black text-sm">تعرف على Zaki Agent، {i + 1}/{TUTORIAL.length}</p>
      </div>
      <div className="rounded-2xl border nk-brand-border nk-brand-bg-soft p-4 space-y-2">
        <p className="font-black text-sm">{step.title}</p>
        <p className="text-xs font-bold text-muted-foreground leading-relaxed">{step.body}</p>
      </div>
      <div className="flex gap-2">
        {i > 0 && (
          <button onClick={() => setI((v) => v - 1)} className="rounded-xl border border-border bg-card px-4 py-2.5 text-xs font-extrabold text-muted-foreground">
            السابق
          </button>
        )}
        <button
          onClick={() => (last ? onFinish() : setI((v) => v + 1))}
          className="flex-1 rounded-xl nk-brand-bg text-white py-2.5 text-sm font-black active:scale-[0.98] transition"
        >
          {last ? "جاهز، جرّب تطلب مني حاجة" : "التالي"}
        </button>
        <button onClick={onSkip} className="rounded-xl px-3 py-2.5 text-xs font-extrabold text-muted-foreground underline underline-offset-2">
          تخطي
        </button>
      </div>
    </div>
  );
}

/* ============================================================
   تاريخ المهام (spec §9)
============================================================ */
function TasksView({ tasks, onOpen, onBack }: {
  tasks: { id: string; title: string; status: string; createdAt: string }[];
  onOpen: (id: string) => void;
  onBack: () => void;
}) {
  const STATUS: Record<string, { label: string; cls: string }> = {
    COMPLETED: { label: "تمت", cls: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300" },
    ACTIVE: { label: "شغالة", cls: "nk-brand-bg text-white" },
    WAITING_CONFIRMATION: { label: "مستنية تأكيد", cls: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300" },
    FAILED: { label: "فشلت", cls: "bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300" },
    CANCELLED: { label: "ملغاة", cls: "bg-muted text-muted-foreground" },
  };
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="font-black text-sm">مهامك الأخيرة</p>
        <button onClick={onBack} className="text-[11px] font-extrabold nk-brand-text underline underline-offset-2">رجوع للشات</button>
      </div>
      {tasks.length === 0 && (
        <div className="rounded-2xl border border-border bg-muted/40 p-4 text-center">
          <p className="font-extrabold text-sm">مفيش مهام لسه</p>
          <p className="text-[11px] font-bold text-muted-foreground mt-1">أول طلب هيعمل أول مهمة، وهتلاقيها هنا بتاريخها وخطواتها.</p>
        </div>
      )}
      {tasks.map((t) => {
        const s = STATUS[t.status] ?? STATUS.ACTIVE;
        return (
          <button
            key={t.id}
            onClick={() => onOpen(t.id)}
            className="w-full text-start rounded-2xl border border-border bg-card p-3 space-y-1.5 hover:bg-muted/40 transition"
          >
            <div className="flex items-center gap-2">
              <span className={cn("rounded-full px-2 py-0.5 text-[9.5px] font-black", s.cls)}>{s.label}</span>
              <span className="text-[10px] font-bold text-muted-foreground nk-num ms-auto">
                {new Date(t.createdAt).toLocaleString("ar-EG", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}
              </span>
            </div>
            <p className="text-xs font-extrabold leading-relaxed line-clamp-2">{t.title}</p>
          </button>
        );
      })}
    </div>
  );
}