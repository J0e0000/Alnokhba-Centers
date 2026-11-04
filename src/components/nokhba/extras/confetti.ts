"use client";

/* ============================================================
   كونفيتي النخبة — محرك خفيف بـ Canvas بدون أي مكتبات خارجية
   - burst(x, y): انفجار نقطة (لحظة نجاح)
   - rain(ms):    مطر من فوق (نجم الأسبوع / الإيستر إيغ)
   - بيحترم prefers-reduced-motion → مفيش حركة لمن يفضل كده
============================================================ */

type Particle = {
  x: number; y: number; vx: number; vy: number;
  w: number; h: number; rot: number; vrot: number;
  color: string; born: number; life: number; shape: "rect" | "circle";
};

const COLORS = ["#2563EB", "#10B981", "#F59E0B", "#0B1B4F", "#EF4444", "#8B5CF6", "#FFFFFF"];

let canvas: HTMLCanvasElement | null = null;
let ctx2d: CanvasRenderingContext2D | null = null;
let particles: Particle[] = [];
let rafId = 0;
let running = false;

function ensureCanvas(): CanvasRenderingContext2D | null {
  if (typeof document === "undefined") return null;
  if (!canvas) {
    canvas = document.createElement("canvas");
    canvas.id = "nk-confetti-canvas";
    canvas.setAttribute("aria-hidden", "true");
    Object.assign(canvas.style, {
      position: "fixed", inset: "0", width: "100vw", height: "100vh",
      pointerEvents: "none", zIndex: "9999",
    } satisfies Partial<CSSStyleDeclaration>);
    document.body.appendChild(canvas);
    ctx2d = canvas.getContext("2d");
    const resize = () => {
      if (!canvas) return;
      canvas.width = window.innerWidth * devicePixelRatio;
      canvas.height = window.innerHeight * devicePixelRatio;
      ctx2d?.scale(devicePixelRatio, devicePixelRatio);
    };
    resize();
    window.addEventListener("resize", resize, { passive: true });
  }
  return ctx2d;
}

function prefersReduced(): boolean {
  try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
}

function spawn(n: number, origin: { x: number; y: number } | null, spread: number) {
  const now = performance.now();
  for (let i = 0; i < n; i++) {
    const angle = origin
      ? (-Math.PI / 2) + (Math.random() - 0.5) * spread
      : Math.PI / 2 + (Math.random() - 0.5) * 0.6;
    const speed = origin ? 6 + Math.random() * 9 : 2 + Math.random() * 3;
    particles.push({
      x: origin ? origin.x : Math.random() * window.innerWidth,
      y: origin ? origin.y : -20 - Math.random() * 80,
      vx: Math.cos(angle) * speed * (0.6 + Math.random() * 0.8),
      vy: Math.sin(angle) * speed,
      w: 6 + Math.random() * 7,
      h: 8 + Math.random() * 8,
      rot: Math.random() * Math.PI,
      vrot: (Math.random() - 0.5) * 0.25,
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
      born: now,
      life: 1900 + Math.random() * 900,
      shape: Math.random() < 0.25 ? "circle" : "rect",
    });
  }
}

function tick() {
  if (!ctx2d || !canvas) return;
  const c = ctx2d;
  const now = performance.now();
  c.clearRect(0, 0, canvas.width, canvas.height);
  particles = particles.filter((p) => now - p.born < p.life && p.y < window.innerHeight + 40);
  for (const p of particles) {
    const age = (now - p.born) / p.life;
    p.vy += 0.18;           // جاذبية
    p.vx *= 0.995;          // مقاومة هواء خفيفة
    p.x += p.vx;
    p.y += p.vy;
    p.rot += p.vrot;
    c.save();
    c.globalAlpha = Math.max(0, 1 - age * age);
    c.translate(p.x, p.y);
    c.rotate(p.rot);
    c.fillStyle = p.color;
    if (p.shape === "circle") {
      c.beginPath();
      c.arc(0, 0, p.w / 2, 0, Math.PI * 2);
      c.fill();
    } else {
      c.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
    }
    c.restore();
  }
  if (particles.length > 0) {
    rafId = requestAnimationFrame(tick);
  } else {
    running = false;
    c.clearRect(0, 0, canvas.width, canvas.height);
  }
}

function start() {
  if (running || prefersReduced()) return;
  if (!ensureCanvas()) return;
  running = true;
  cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(tick);
}

/** انفجار من نقطة (بكسل). من غير إحداثيات = من نص الشاشة العُلوي */
export function confettiBurst(at?: { x?: number; y?: number }, count = 90) {
  if (prefersReduced()) return;
  const x = at?.x ?? window.innerWidth / 2;
  const y = at?.y ?? window.innerHeight * 0.35;
  spawn(count, { x, y }, Math.PI * 0.9);
  start();
}

/** مطر كونفيتي من فوق الشاشة لمدة معينة (ملّي ثانية) */
export function confettiRain(durationMs = 1600) {
  if (prefersReduced()) return;
  const waves = Math.max(3, Math.round(durationMs / 320));
  for (let i = 0; i < waves; i++) {
    setTimeout(() => { spawn(26, null, 0.5); start(); }, i * 300);
  }
}
