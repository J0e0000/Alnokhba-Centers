/**
 * بيانات تجريبية مؤقتة لفحص الإعلانات بصريًا (dev DB بس — بيتمسح بعدين):
 * سنتر + مدير (جلسة) + مرحلة/مادة/مجموعتين + طالبين (جلسات بورتال)
 * + إعلانين منشورين بصور (واحد شغال وواحد منتهي) عبر الـ API الحقيقي (multipart).
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { PNG } from "pngjs";

const db = new PrismaClient();

function gradientPng(w = 480, h = 320): Buffer {
  const png = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (w * y + x) << 2;
      png.data[idx] = Math.floor((x / w) * 200) + 30;
      png.data[idx + 1] = Math.floor((y / h) * 160) + 60;
      png.data[idx + 2] = 160;
      png.data[idx + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

async function main() {
  // تنظيف أي بيانات سابقة بنفس البادئة
  const old = await db.center.findFirst({ where: { slug: "ann-visual" } });
  if (old) {
    await db.announcement.deleteMany({ where: { centerId: old.id } });
    await db.studentPortalSession.deleteMany({ where: { student: { centerId: old.id } } });
    await db.studentGroup.deleteMany({ where: { student: { centerId: old.id } } });
    await db.student.deleteMany({ where: { centerId: old.id } });
    await db.group.deleteMany({ where: { centerId: old.id } });
    await db.subject.deleteMany({ where: { centerId: old.id } });
    await db.grade.deleteMany({ where: { centerId: old.id } });
    await db.teacher.deleteMany({ where: { centerId: old.id } });
    await db.authSession.deleteMany({ where: { user: { centerId: old.id } } });
    await db.user.deleteMany({ where: { centerId: old.id } });
    await db.center.delete({ where: { id: old.id } });
  }

  const center = await db.center.create({
    data: {
      name: "سنتر النخبة — تجربة إعلانات", slug: "ann-visual", status: "ACTIVE",
      primaryColor: "#0f766e", secondaryColor: "#b45309",
    },
  });
  const manager = await db.user.create({
    data: { centerId: center.id, username: "ann-mgr", name: "المدير أحمد", role: "MANAGER", passwordHash: "x", isActive: true },
  });
  const staffTok = randomBytes(32).toString("hex");
  await db.authSession.create({ data: { token: staffTok, userId: manager.id, expiresAt: new Date(Date.now() + 86400_000) } });

  const grade = await db.grade.create({ data: { centerId: center.id, name: "الأول الثانوي", order: 1 } });
  const subject = await db.subject.create({ data: { centerId: center.id, name: "الفيزياء" } });
  const g1 = await db.group.create({ data: { centerId: center.id, name: "A", gradeId: grade.id, subjectId: subject.id, sessionPrice: 5000, teacherPercent: 50 } });

  const mkStudent = async (name: string, code: string, phone: string) =>
    db.student.create({
      data: { centerId: center.id, code, qrToken: randomBytes(16).toString("hex"), name, phone, gradeId: grade.id },
    });
  const s1 = await mkStudent("أحمد محمد", "10001", "01000000001");
  await mkStudent("يوسف علي", "10002", "01000000002");
  await db.studentGroup.create({ data: { studentId: s1.id, groupId: g1.id, status: "ACTIVE" } });

  const portalTok = randomBytes(32).toString("hex");
  await db.studentPortalSession.create({ data: { token: portalTok, studentId: s1.id, expiresAt: new Date(Date.now() + 86400_000) } });

  // إعلانين عبر الـ API الحقيقي (multipart) — واحد بصورة حية وواحد منتهي
  const base = "http://127.0.0.1:3000";
  const png = gradientPng();

  const fd1 = new FormData();
  fd1.set("title", "ورقة مراجعة الفيزياء — الفصل الأول");
  fd1.set("body", "دي ورقة المراجعة الكاملة لامتحان الفصل الأول. الصورة متاحة لمدة 24 ساعة — حمّلها أو صوّرها قبل ما تختفي. أي استفسار كلموا الاستقبال.");
  fd1.set("audienceType", "ALL");
  fd1.set("ttlHours", "24");
  fd1.append("images", new File([png], "revision.png", { type: "image/png" }));
  const r1 = await fetch(`${base}/api/announcements`, { method: "POST", headers: { cookie: `nokhba_session=${staffTok}` }, body: fd1 });
  console.log("publish live:", r1.status, await r1.json().catch(() => ({})));

  const fd2 = new FormData();
  fd2.set("title", "تغيير قاعة حصة السبت");
  fd2.set("body", "حصة السبت هتكون في القاعة 3 بدل القاعة 1 — نفس الميعاد 4:00. الخريطة القديمة في الصورة مش هتتحط لحد ما الصورة تفضل شغالة بعد انتهائها.");
  fd2.set("audienceType", "ALL");
  fd2.set("ttlHours", "1");
  fd2.append("images", new File([gradientPng(480, 240)], "map.png", { type: "image/png" }));
  const r2 = await fetch(`${base}/api/announcements`, { method: "POST", headers: { cookie: `nokhba_session=${staffTok}` }, body: fd2 });
  const j2 = await r2.json().catch(() => ({})) as { announcement?: { id?: string } };
  console.log("publish expiring:", r2.status, j2);

  // قلب الصورة التانية لمنتهية + شغّل السويب (محاكاة مرور الوقت) — النص يفضل
  const img2 = await db.announcementImage.findFirst({ where: { announcementId: j2.announcement!.id! } });
  await db.announcementImage.update({ where: { id: img2!.id }, data: { expiresAt: new Date(Date.now() - 3600_000) } });
  const sweep = await fetch(`${base}/api/alerts/cron`);
  console.log("sweep:", sweep.status, await sweep.json().catch(() => ({})));

  console.log(JSON.stringify({ staffTok, portalTok, studentCode: "10001", studentPhone: "01000000001" }));
  await db.$disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
