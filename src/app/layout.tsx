import type { Metadata, Viewport } from "next";
import "./globals.css";
/* ALNOKHBA NOVA، خط الهوية الجديدة (IBM Plex Sans Arabic)، الفولباك Cairo الذاتي
   الأوزان اللي بتستخدمها الواجهة: 400/500/600/700، عربي + لاتيني */
import "@fontsource/ibm-plex-sans-arabic/arabic-400.css";
import "@fontsource/ibm-plex-sans-arabic/arabic-500.css";
import "@fontsource/ibm-plex-sans-arabic/arabic-600.css";
import "@fontsource/ibm-plex-sans-arabic/arabic-700.css";
import "@fontsource/ibm-plex-sans-arabic/latin-400.css";
import "@fontsource/ibm-plex-sans-arabic/latin-500.css";
import "@fontsource/ibm-plex-sans-arabic/latin-600.css";
import "@fontsource/ibm-plex-sans-arabic/latin-700.css";
import { Toaster } from "@/components/ui/sonner";
import { PWARegister } from "@/components/nokhba/pwa";
import { SITE_NAME, SITE_DESCRIPTION, SITE_URL } from "@/lib/seo";
import { getActiveUiTheme, UI_THEME_META } from "@/lib/ui-theme";

/* تحقق Google Search Console، اختياري وآمن:
   لو المالك ضاف GOOGLE_SITE_VERIFICATION في متغيرات البيئة على Vercel
   بيتحقق تلقائيًا من غير ما نكشف أي سر في الكود. من غيره الموقع شغال عادي
   والمالك يتحقق بطريقة ملف HTML أو DNS (موثقة في تقرير SEO). */
const GOOGLE_VERIFICATION = process.env.GOOGLE_SITE_VERIFICATION || undefined;

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: `${SITE_NAME}، منصة إدارة السنترات التعليمية`,
    template: `%s | ${SITE_NAME}`,
  },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  icons: {
    icon: [
      { url: "/brand/alnokhba-mgmt-icon-tile.svg", type: "image/svg+xml" },
      { url: "/favicon.png?v=3", sizes: "64x64", type: "image/png" },
      { url: "/icon-192.png?v=3", sizes: "192x192", type: "image/png" },
    ],
    apple: "/apple-touch-icon.png?v=3",
  },
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: SITE_NAME,
    statusBarStyle: "default",
  },
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    locale: "ar_EG",
    url: `${SITE_URL}/`,
    title: `${SITE_NAME}، منصة إدارة السنترات التعليمية`,
    description: SITE_DESCRIPTION,
    images: [{ url: "/og.jpg?v=2", width: 1200, height: 630, alt: `${SITE_NAME}، منصة إدارة السنترات التعليمية` }],
  },
  twitter: {
    card: "summary_large_image",
    title: `${SITE_NAME}، منصة إدارة السنترات التعليمية`,
    description: SITE_DESCRIPTION,
    images: ["/og.jpg?v=2"],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 },
  },
  ...(GOOGLE_VERIFICATION ? { verification: { google: GOOGLE_VERIFICATION } } : {}),
};

// themeColor ديناميكي على الثيم الفعّال (البنفسجي/الأصفر/الأبيض للنسخ —
// والمداري #060a13 للمنصة الأساسية بنفس القيمة القديمة بالظبط) —
// عشان شريط المتصفح ميفلشش بلون غلط قبل الهيدرايشن.
export async function generateViewport(): Promise<Viewport> {
  const themeColor = UI_THEME_META[await getActiveUiTheme()];
  return {
    width: "device-width",
    initialScale: 1,
    maximumScale: 5, // اسمح بالزوم لعين متعبة، بس مش أكثر من 5x
    // ضروري للآيفون: بدونه env(safe-area-inset-*) بترجع صفر والناف السفلي بيقع تحت الـ home indicator
    viewportFit: "cover",
    themeColor,
  };
}

/* سكربت ما قبل الترطيب، يطبق الثيم قبل أول رسم (يمنع الوميض).
   ALNOKHBA CLASSIC — التصميم العام: «ورق وكحلي» فاتح بسيط (قرار صاحب الموقع:
   رجوع الكلاسيكي أساسًا). الكلاسيكي بيرفع الوضع الفاتح معاه، والمداري الداكن
   (Orbit) بقى خيار فوقه ثيمات الألوان. البوابات المقفولة فاتح بتستقبل الهوية
   جوه نطاق CSS html[data-theme="classic"] في globals.css.

   نسخ السنترات (NK_SINGLE_TENANT=1) بس: الثيم بيتقرا من قاعدة السنتر عبر
   getActiveUiTheme — المنصة الأساسية بترجع "classic" فورًا. */
export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const uiTheme = await getActiveUiTheme();
  const light = uiTheme === "white" || uiTheme === "classic";
  const THEME_INIT = `try{var d=document.documentElement;d.setAttribute('data-theme','${uiTheme === "classic" ? "classic" : "orbit"}');d.setAttribute('data-color','${uiTheme}');var pref=null;try{pref=localStorage.getItem('nk-mode')}catch(e){}var light=pref?pref==='light':${light ? "true" : "false"};d.setAttribute('data-mode',light?'light':'dark');d.style.colorScheme=light?'light':'dark';var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content',light?'${UI_THEME_META[uiTheme]}':'#0d131f');var lg=null;try{lg=localStorage.getItem('nk-lang')}catch(e){}if(lg==='en'){d.setAttribute('lang','en');d.setAttribute('dir','ltr')}else{d.setAttribute('lang','ar');d.setAttribute('dir','rtl')}}catch(e){}`;
  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <head>
        {/* مفيش preload للخطوط هنا: الخط الفعّال في هوية Orbit هو IBM Plex Sans Arabic
            (بيتعرض من @fontsource بـ unicode-range فالمتصفح بينزّل الأوزان المطلوبة بس)،
            وpreload لخط Cairo الاحتياطي كان بينزّل ~64KB مالهمش لازمة في كل زيارة
            (Cairo بيتحمّل لوحده فقط لو فشل Plex — وهو كمان متكاش في الـ service worker للعمل أوفلاين). */}
      </head>
      {/* suppressHydrationWarning: سكربت ما قبل الترطيب بيحط data-skin وdark على body
          قبل ما React يرطّب، الفرق في السمة ده متعمد ومفهوم (نفس حيلة html فوق) */}
      <body className="font-sans antialiased bg-background text-foreground min-h-screen" suppressHydrationWarning>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT }} />
        {children}
        <Toaster richColors position="top-center" dir="rtl" closeButton />
        <PWARegister />
      </body>
    </html>
  );
}
