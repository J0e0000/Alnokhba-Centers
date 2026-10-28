import type { Metadata, Viewport } from "next";
import "./globals.css";
/* ALNOKHBA NOVA — خط الهوية الجديدة (IBM Plex Sans Arabic) — الفولباك Cairo الذاتي
   الأوزان اللي بتستخدمها الواجهة: 400/500/600/700 — عربي + لاتيني */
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

/* تحقق Google Search Console — اختياري وآمن:
   لو المالك ضاف GOOGLE_SITE_VERIFICATION في متغيرات البيئة على Vercel
   بيتحقق تلقائيًا من غير ما نكشف أي سر في الكود. من غيره الموقع شغال عادي
   والمالك يتحقق بطريقة ملف HTML أو DNS (موثقة في تقرير SEO). */
const GOOGLE_VERIFICATION = process.env.GOOGLE_SITE_VERIFICATION || undefined;

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: `${SITE_NAME} — منصة إدارة السنترات التعليمية`,
    template: `%s | ${SITE_NAME}`,
  },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  icons: {
    icon: [
      { url: "/favicon.png?v=2", sizes: "64x64", type: "image/png" },
      { url: "/icon-192.png?v=2", sizes: "192x192", type: "image/png" },
    ],
    apple: "/apple-touch-icon.png?v=2",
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
    title: `${SITE_NAME} — منصة إدارة السنترات التعليمية`,
    description: SITE_DESCRIPTION,
    images: [{ url: "/og.jpg?v=2", width: 1200, height: 630, alt: `${SITE_NAME} — منصة إدارة السنترات التعليمية` }],
  },
  twitter: {
    card: "summary_large_image",
    title: `${SITE_NAME} — منصة إدارة السنترات التعليمية`,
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

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5, // اسمح بالزوم لعين متعبة — بس مش أكثر من 5x
  // ضروري للآيفون: بدونه env(safe-area-inset-*) بترجع صفر والناف السفلي بيقع تحت الـ home indicator
  viewportFit: "cover",
  themeColor: "#0B1B4F",
};

/* سكربت ما قبل الترطيب — يطبق الوضع المحفوظ قبل أول رسم (يمنع الوميض).
   الوضع الداكن لتجربة السنتر التشغيلية بس — البوابات التانية مقفولة على الفاتح.
   ALNOKHBA SKINS: ثلاثة تصاميم — «nova» التنفيذي (الافتراضي) و«orbit»
   المستقبلي الداكن دايمًا (بيفعّل dark لوحده قبل أول رسم) و«classic»
   الكلاسيكي المحفوظ زي ما هو. بيتطبق على <body> فورًا لأن السكربت أول عنصر جواه. */
const THEME_INIT = `try{var t=localStorage.getItem('nk-theme');if(t==='dark'||(t!=='light'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches)){document.documentElement.classList.add('dark');document.documentElement.style.colorScheme='dark'}}catch(e){}
try{var s=localStorage.getItem('nk-skin');var k=(s==='classic'||s==='orbit')?s:'nova';document.body.setAttribute('data-skin',k);if(k==='orbit'){document.documentElement.classList.add('dark');document.documentElement.style.colorScheme='dark'}}catch(e){if(document.body)document.body.setAttribute('data-skin','nova')}`;

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <head>
        {/* تحميل مسبق لخطوط Cairo الذاتية — LCP أسرع لأول رسم نصي */}
        <link rel="preload" href="/fonts/cairo-arabic.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/cairo-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
      </head>
      {/* suppressHydrationWarning: سكربت ما قبل الترطيب بيحط data-skin وdark على body
          قبل ما React يرطّب — الفرق في السمة ده متعمد ومفهوم (نفس حيلة html فوق) */}
      <body className="font-sans antialiased bg-background text-foreground min-h-screen" suppressHydrationWarning>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT }} />
        {children}
        <Toaster richColors position="top-center" dir="rtl" closeButton />
        <PWARegister />
      </body>
    </html>
  );
}
