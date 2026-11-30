#!/usr/bin/env python3
"""الوضع الداكن للهوية الكلاسيكية: توكنز + THEME_INIT + هوك + توپل التفضيلات والهيدر."""
import re

ROOT = "/home/z/my-project"

def patch(path, pairs):
    p = f"{ROOT}/{path}"
    s = open(p).read()
    for old, new in pairs:
        c = s.count(old)
        assert c == 1, f"{path}: x{c} — {old[:70]!r}"
        s = s.replace(old, new)
    open(p, "w").write(s)
    print(f"{path} ✓ ({len(pairs)})")

# ═══ 1) بلوك الداكن للكلاسيك — بعد نهاية بلوك الكلاسيك بالظبط ═══
DARK_BLOCK = '''
/* ===== الوضع الداكن للهوية الكلاسيكية (2026-11-30) — طلب المالك: فاتح/داكن هو خيار المظهر الوحيد =====
   نفس ورق الكلاسيك بس معكوس: قاعدة كحلية-داكنة دافئة، حبر كريمي، والدهبي الفاتح نص على الغامق فقط */
html[data-theme="classic"][data-mode="dark"] {
  /* الورق والحبر */
  --orb-space: #0d131f;
  --orb-panel: #121b2a;
  --orb-panel-2: #172233;
  --orb-popover: #121b2a;
  --orb-ink: #ece6d8;
  --orb-mut: #a29a86;
  --orb-mut-strong: #c4bca7;
  --orb-line: #26313f;
  --orb-line-strong: #3c4c60;
  --orb-input: #2e3c50;
  --orb-input-strong: #a29a86;
  --orb-on-accent: #ffffff;
  /* الهوية — تعبئة أفتح شوية عشان تقف على القاعدة الغامقة، أبيض عليها ✓ */
  --orb-blue: #16345e;
  --orb-blue-soft: #1f3d68;
  --orb-blue-mid: #102a4e;
  --orb-cyan: #8a6d2f;
  --orb-cyan-soft: #e0c68a;      /* نص دهبي على الغامق فقط */
  --orb-cyan-bright: #e0c68a;
  --orb-hero-a: #0b1f3a;
  --orb-teal-deep: #e0c68a;
  --orb-navy-deep: #061426;
  --orb-navy-soft: #1c3251;
  --orb-stat-a: #131c2b;
  --orb-stat-b: #0f1826;
  --orb-stat-c: #0d131f;
  /* إعادة توجيه Nova */
  --nv-navy: #16345e;
  --nv-navy-deep: #061426;
  --nv-navy-mid: #102a4e;
  --nv-navy-soft: #1c3251;
  --nv-sage: #8a6d2f;
  --nv-sage-surface: #251f10;
  --nv-sage-text: #e0c68a;
  --nv-sage-deep: #e0c68a;
  /* shadcn */
  --background: var(--orb-space);
  --foreground: var(--orb-ink);
  --card: var(--orb-panel);
  --card-foreground: var(--orb-ink);
  --popover: var(--orb-popover);
  --popover-foreground: var(--orb-ink);
  --primary: #16345e;
  --primary-foreground: #ffffff;
  --secondary: #1c2736;
  --secondary-foreground: #d9d2c0;
  --muted: #182333;
  --muted-foreground: var(--orb-mut);
  --accent: #25220f;
  --accent-foreground: #e0c68a;
  --border: var(--orb-line);
  --input: #2e3c50;
  --ring: #e0c68a;
  /* البراند والحسابات */
  --grad-a: #16345e;
  --grad-b: #0b1f3a;
  --c-primary: #16345e;
  --c-secondary: #3a5a8c;
  --c-accent: #8a6d2f;
  --c-primary-strong: #16345e;
  --c-secondary-strong: #1f3d68;
  --c-accent-strong: #e0c68a;
  --c-primary-lift: #c2b691;
  --navy: #0b1f3a;
  --navy-deep: #061426;
  --navy-light: #16406b;
  --navy-mid: #16345e;
  --navy-soft: #1c3251;
  --navy-100: #1c2736;
  --navy-50: #172233;
  --gold: #c9a24b;
  --gold-deep: #e0c68a;
  --gold-light: #e0c68a;
  --gold-100: #2a2410;
  --gold-50: #251f10;
  --nk-gold-surface: #2a2410;
  --chart-1: #c2b691;
  --chart-2: #c9a24b;
  --chart-3: #b45309;
  --chart-4: #7d95bd;
  --chart-5: #9d7ce0;
  color-scheme: dark;
}
html[data-theme="classic"][data-mode="dark"] ::selection { background: color-mix(in srgb, #c9a24b 30%, transparent); }
html[data-theme="classic"][data-mode="dark"] :focus-visible { outline: 2px solid #e0c68a; outline-offset: 2px; }
'''
patch('src/app/globals.css', [
    ('''  /* ورق نقي — صفر شبكة وصفر توهج */
  background-color: var(--orb-space);
  background-image: none;
  color: var(--orb-ink);
  color-scheme: light;
}''',
     '''  /* ورق نقي — صفر شبكة وصفر توهج */
  background-color: var(--orb-space);
  background-image: none;
  color: var(--orb-ink);
  color-scheme: light;
}
''' + DARK_BLOCK),
])

# ═══ 2) THEME_INIT يقرأ تفضيل الجهاز nk-mode قبل أول رسم ═══
patch('src/app/layout.tsx', [
    ("""  const THEME_INIT = `try{var d=document.documentElement;d.setAttribute('data-theme','${uiTheme === "classic" ? "classic" : "orbit"}');d.setAttribute('data-color','${uiTheme}');d.setAttribute('data-mode','${light ? "light" : "dark"}');d.style.colorScheme='${light ? "light" : "dark"}';var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content','${UI_THEME_META[uiTheme]}')}catch(e){}`;""",
     """  const THEME_INIT = `try{var d=document.documentElement;d.setAttribute('data-theme','${uiTheme === "classic" ? "classic" : "orbit"}');d.setAttribute('data-color','${uiTheme}');var pref=null;try{pref=localStorage.getItem('nk-mode')}catch(e){}var light=pref?pref==='light':${light ? "true" : "false"};d.setAttribute('data-mode',light?'light':'dark');d.style.colorScheme=light?'light':'dark';var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content',light?'${UI_THEME_META[uiTheme]}':'#0d131f')}catch(e){}`;"""),
])

# ═══ 3) هوك الوضع الموحد في shared.tsx ═══
patch('src/components/nokhba/shared.tsx', [
    ('/* لوجو المنظومة المعتمد (2026-11-30): lockups جاهزة من ملفات البراند — SVG بنص محوّل outlines',
     '''/* الوضع الفاتح/الداكن — خيار المظهر الوحيد (2026-11-30): تخزين محلي لكل جهاز + تطبيق فوري */
export type NkMode = "light" | "dark";
export function setNkMode(mode: NkMode) {
  try {
    localStorage.setItem("nk-mode", mode);
    const d = document.documentElement;
    d.setAttribute("data-mode", mode);
    d.style.colorScheme = mode;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", mode === "dark" ? "#0d131f" : "#0B1F3A");
  } catch { /* ignore */ }
}
export function useNkMode(): { mode: NkMode; setMode: (m: NkMode) => void; toggle: () => void } {
  const [mode, setModeState] = useState<NkMode>("light");
  useEffect(() => {
    try {
      const saved = localStorage.getItem("nk-mode") as NkMode | null;
      const cur = (document.documentElement.getAttribute("data-mode") as NkMode) || "light";
      setModeState(saved ?? cur);
    } catch { /* ignore */ }
  }, []);
  const setMode = (m: NkMode) => { setModeState(m); setNkMode(m); };
  const toggle = () => setMode(mode === "dark" ? "light" : "dark");
  return { mode, setMode, toggle };
}

/* لوجو المنظومة المعتمد (2026-11-30): lockups جاهزة من ملفات البراند — SVG بنص محوّل outlines'''),
])

# ═══ 4) تفضيلاتي: بدل كارت Orbit الثابت → مبدّل المظهر + نصوص صادقة ═══
patch('src/components/nokhba/settings.tsx', [
    ('''          <div>
            <label className="text-xs font-bold block mb-1.5">هوية النظام</label>
            <div className="rounded-xl border-2 py-2.5 px-3 border-border bg-card flex items-center gap-2.5">
              <span className="w-2 h-2 rounded-full bg-[var(--orb-cyan)] shadow-[0_0_8px_var(--orb-cyan)] shrink-0" aria-hidden />
              <span className="block text-xs font-extrabold">Orbit (المستقبلي: فضاء داكن + نيون)</span>
              <span className="block text-[10px] font-bold text-muted-foreground ms-auto">هوية النظام الوحيدة</span>
            </div>
            <p className="text-[10.5px] font-bold text-muted-foreground mt-1.5">
              «Orbit» هو شكل النظام المستقر، مبيتحولش. داكن دايمًا بنفس الوظائف بالظبط.
            </p>
          </div>''',
     '''          <div>
            <label className="text-xs font-bold block mb-1.5">المظهر — فاتح أو داكن (لكل جهاز)</label>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="اختيار المظهر">
              {([["light", "فاتح", <Sun className="w-4 h-4" key="s" />], ["dark", "داكن", <Moon className="w-4 h-4" key="m" />]] as const).map(([m, label, icon]) => (
                <button
                  key={m}
                  onClick={() => modeSetter(m as NkMode)}
                  aria-pressed={mode === m}
                  className={cn(
                    "rounded-xl border-2 py-3 px-3 flex items-center justify-center gap-2 text-sm font-extrabold transition",
                    mode === m ? "nk-brand-bg text-white border-transparent shadow" : "border-border bg-card hover:border-[var(--c-primary)]",
                  )}
                >
                  {icon}
                  {label}
                </button>
              ))}
            </div>
            <p className="text-[10.5px] font-bold text-muted-foreground mt-1.5">
              الهوية واحدة للجميع: كحلي ودهبي وكريمي من البراند الرسمي — والاختيار بين الفاتح والداكن بس، بيتحفظ على جهازك.
            </p>
          </div>'''),
    ('''            <p className="text-[11px] text-muted-foreground font-semibold text-center leading-relaxed">
              واجهة المنصة بهوية Orbit الموحدة، وألوان السنتر من هنا بتظهر في الإيصالات ورسايل الواتساب والمطبوعات.
            </p>''',
     '''            <p className="text-[11px] text-muted-foreground font-semibold text-center leading-relaxed">
              واجهة المنصة بهوية النخبة الموحدة (كحلي ودهبي وكريمي)، والوضع الفاتح أو الداكن من «تفضيلاتي» فوق.
            </p>'''),
])
print("settings UI ✓ (بدون فحص الأنواع بعد)")
