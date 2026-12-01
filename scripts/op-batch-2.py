#!/usr/bin/env python3
"""عيوب a-d: تحية المدرس بالاسم الكامل + رسالة الطالب المؤرشف في البورتال + إعادة تسمية لينك QR."""
# ===== a: تحية المدرس =====
P = "/home/z/my-project/src/components/nokhba/teacher/teacher-portal.tsx"
s = open(P).read()
old = '''  const t = data.teacher!;
  const first = t.name.replace(/^أ\\.\\s*/, "").split(" ")[0];'''
assert s.count(old) == 1
s = s.replace(old, '''  const t = data.teacher!;
  // الاسم كامل بعد شيل بادئة «أ.» أو «أ/» — الأول كنا بناخد أول كلمة فكان بيطلع «أهلاً يا أ/» لو الاسم مبدوء ببادئة
  const greetName = t.name.replace(/^(أ[./]|أستاذ[./]?)\\s*/, "").trim() || t.name.trim() || "المدرس";''')
old = '<h2 className="text-2xl font-extrabold">أهلاً يا <span className="nk-brand-text">{first}</span></h2>'
assert s.count(old) == 1
s = s.replace(old, '<h2 className="text-2xl font-extrabold">أهلاً يا <span className="nk-brand-text">{greetName}</span></h2>')
open(P, "w").write(s)
print("a: greeting ok")

# ===== b-1: API — رسالة مخصوصة للطالب الموجود بس مش نشط =====
P = "/home/z/my-project/src/app/api/portal/route.ts"
s = open(P).read()
old = '''    if (!student) throw new ApiError("اللينك ده مش شغال — ممكن الطالب يكون متوقف أو اللينك قديم. كلّم الاستقبال.", 401);
    await createPortalSession(student.id);
    return ok({ ok: true });
  }

  if (body.action !== "login") throw new ApiError("طلب غير معروف.", 400);'''
assert s.count(old) == 1
s = s.replace(old, '''    if (!student) {
      // التوكن صحيح الشكل بس مفيش طالب نشط بيه: لو الطالب موجود أصلًا (مؤرشف/موقوف/سنتر مقفول) نقول ده بالاسم،
      // عشان ولي الأمر ميتلخبطش بين «اللينك غلط» و«الطالب مؤرشف» (ملاحظة الإنتاج 2026-12-01)
      const dead = await db.student.findFirst({ where: { qrToken: token }, select: { status: true, center: { select: { status: true } } } });
      if (dead) {
        if (dead.center?.status && dead.center.status !== "ACTIVE") {
          throw new ApiError("السنتر متوقف مؤقتًا، فالبورتال مقفول حاليًا. كلّم الاستقبال.", 401);
        }
        if (dead.status === "GRADUATED") throw new ApiError("الطالب ده متخرج، فاللينك مش شغال تاني. شكرًا له ولسه فاكرينه.", 401);
        throw new ApiError("الطالب ده مؤرشف أو متوقف حاليًا، فاللينك مش شغال. كلّم الاستقبال لإعادة تفعيله.", 401);
      }
      throw new ApiError("اللينك ده مش شغال — ممكن الطالب يكون متوقف أو اللينك قديم. كلّم الاستقبال.", 401);
    }
    await createPortalSession(student.id);
    return ok({ ok: true });
  }

  if (body.action !== "login") throw new ApiError("طلب غير معروف.", 400);''')
open(P, "w").write(s)
print("b-1: api ok")

# ===== b-2: portal.tsx — عرض رسالة السيرفر على شاشة الدخول بدل رجوع صامت =====
P = "/home/z/my-project/src/components/nokhba/portal/portal.tsx"
s = open(P).read()
old = '  const [boot, setBoot] = useState<"loading" | "login" | "app" | "offline">("loading");'
assert s.count(old) == 1
s = s.replace(old, old + '\n  // رسالة ديب-لينك QR الفاشل (مؤرشف/متوقف/لينك قديم) — بتظهر على شاشة الدخول بدل رجوع صامت\n  const [qrNotice, setQrNotice] = useState<string | null>(null);')
old = '''        if (qrToken) {
          try {
            await papi("/api/portal", { method: "POST", body: { action: "qr-login", token: qrToken }, silent: true });
          } catch { /* توكن غلط/قديم، نكمل لشاشة الدخول العادية */ }'''
assert s.count(old) == 1
s = s.replace(old, '''        if (qrToken) {
          try {
            await papi("/api/portal", { method: "POST", body: { action: "qr-login", token: qrToken }, silent: true });
          } catch (e) {
            // السبب الحقيقي بيرجع من السيرفر (مؤرشف؟ متوقف؟ لينك قديم؟) — نحتفظ بيه ونعرضه على شاشة الدخول
            const msg = (e as Error)?.message;
            if (alive && msg) setQrNotice(msg);
          }''')
old = '''        if (!d.student) {
          setBoot("login");
          return;
        }'''
assert s.count(old) == 1
s = s.replace(old, '''        if (!d.student) {
          setBoot("login");
          return;
        }''')
old = '    return <PortalLogin onSuccess={() => window.location.reload()} />;'
assert s.count(old) == 1
s = s.replace(old, '    return <PortalLogin onSuccess={() => window.location.reload()} qrNotice={qrNotice} />;')
old = '''function PortalLogin({ onSuccess }: { onSuccess: () => void }) {'''
assert s.count(old) == 1
s = s.replace(old, '''function PortalLogin({ onSuccess, qrNotice }: { onSuccess: () => void; qrNotice?: string | null }) {''')
# البطاقة التحذيرية — بعد وسم main الافتتاحي في PortalLogin
old = '''  return (
    <main data-scheme="light" className="min-h-screen flex flex-col items-center justify-center p-4 relative overflow-hidden nk-safe-top">'''
c = s.count(old)
assert c == 1, f"x{c}"
s = s.replace(old, old + '''
      {qrNotice && (
        <div className="w-full max-w-sm mb-4 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 text-amber-900" role="alert" dir="rtl">
          <p className="text-sm font-extrabold leading-relaxed m-0">{qrNotice}</p>
        </div>
      )}''')
open(P, "w").write(s)
print("b-2: client ok")

# ===== c: إعادة تسمية زر اللينك =====
P = "/home/z/my-project/src/components/nokhba/student-profile.tsx"
s = open(P).read()
old = '<QrCode className="w-4 h-4" /> لينك QR'
assert s.count(old) == 1
s = s.replace(old, '<QrCode className="w-4 h-4" /> لينك بورتال الطالب')
open(P, "w").write(s)
print("c: label ok")
