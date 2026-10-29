/**
 * بيانات تجريبية مؤقتة لفحص الهوية Executive — 5 حصص شغالة (لاختبار طي الشريط)
 * + طالبين عليهما مستحقات (لاختبار طابور الدفع). بتتمسح بعدها — dev DB بس.
 * تشغيل: npx tsx scripts/dev-seed-executive.mts
 */
import { PrismaClient } from "@prisma/client";
import { scryptSync, randomBytes } from "node:crypto";

const db = new PrismaClient();
function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  return `scrypt:${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}
function nowHM(offsetMin: number): string {
  const d = new Date(Date.now() + offsetMin * 60000);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

async function clean() {
  const centers = await db.center.findMany({ where: { slug: { startsWith: "vis-" } }, select: { id: true } });
  for (const c of centers) {
    const cid = c.id;
    await db.studentTransaction.deleteMany({ where: { centerId: cid } });
    await db.attendance.deleteMany({ where: { centerId: cid } });
    await db.sessionInstance.deleteMany({ where: { centerId: cid } });
    const students = await db.student.findMany({ where: { centerId: cid }, select: { id: true } });
    for (const s of students) await db.studentGroup.deleteMany({ where: { studentId: s.id } });
    await db.student.deleteMany({ where: { centerId: cid } });
    await db.scheduleSlot.deleteMany({ where: { centerId: cid } });
    await db.group.deleteMany({ where: { centerId: cid } });
    await db.subject.deleteMany({ where: { centerId: cid } });
    await db.grade.deleteMany({ where: { centerId: cid } });
    await db.teacher.deleteMany({ where: { centerId: cid } });
    await db.user.deleteMany({ where: { centerId: cid } });
    await db.center.delete({ where: { id: cid } });
  }
}

async function main() {
  await clean();
  const center = await db.center.create({ data: { name: "النخبة — Executive فحص", slug: `vis-${Date.now()}`, phone: "01000000000" } });
  const cid = center.id;
  await db.user.create({ data: { centerId: cid, username: "vismgr", passwordHash: hashPassword("vis1234"), name: "أحمد المدير", role: "MANAGER" } });

  const grade = await db.grade.create({ data: { centerId: cid, name: "الثالث الثانوي" } });
  const subjects = [];
  for (const n of ["فيزياء", "كيمياء", "أحياء", "عربي", "إنجليزي", "رياضة"]) {
    subjects.push(await db.subject.create({ data: { centerId: cid, name: n } }));
  }
  const teacher = await db.teacher.create({ data: { centerId: cid, name: "أ. محمود سعيد", phone: "01111111111" } });

  // طالبين — واحد لكل مجموعة أولى (عشان مستحقات الدفع)
  const st1 = await db.student.create({ data: { centerId: cid, name: "Ahmed Mohamed", code: "90001", qrToken: `vise-${Date.now()}-1`, gradeId: grade.id, parentPhone: "01200000001" } });
  const st2 = await db.student.create({ data: { centerId: cid, name: "Sara Ali", code: "90002", qrToken: `vise-${Date.now()}-2`, gradeId: grade.id, parentPhone: "01200000002" } });

  const today = todayISO();
  const dow = new Date(`${today}T00:00:00`).getDay();

  // 5 حصص شغالة — كل واحدة مجموعة ومادة مختلفة (شريط الحصص هيطوي 3 منهم في الموبايل)
  for (let i = 0; i < 5; i++) {
    const g = await db.group.create({
      data: { centerId: cid, name: `م${i + 1}`, gradeId: grade.id, subjectId: subjects[i].id, teacherId: teacher.id, sessionPrice: 5000 + i * 1000, teacherPercent: 60, room: `قاعة ${i + 1}` },
    });
    if (i === 0) await db.studentGroup.create({ data: { studentId: st1.id, groupId: g.id } });
    if (i === 1) await db.studentGroup.create({ data: { studentId: st2.id, groupId: g.id } });
    const slot = await db.scheduleSlot.create({
      data: { centerId: cid, dayOfWeek: dow, startTime: nowHM(-30 - i * 5), endTime: nowHM(60 + i * 10), groupId: g.id, room: `قاعة ${i + 1}` },
    });
    const sess = await db.sessionInstance.create({
      data: { centerId: cid, scheduleId: slot.id, groupId: g.id, date: today, startTime: nowHM(-30 - i * 5), endTime: nowHM(60 + i * 10), room: `قاعة ${i + 1}`, price: 5000 + i * 1000, teacherPercent: 60, status: "OPEN", openedBy: "vis" },
    });
    // أول حصتين: الطالب مسجل حضور وعليه مستحق (طابور الدفع يبان)
    if (i < 2) {
      const st = i === 0 ? st1 : st2;
      await db.attendance.create({ data: { centerId: cid, sessionId: sess.id, studentId: st.id, status: "PRESENT", method: "QR_SCAN", charged: 5000 + i * 1000, recordedBy: "vis" } });
    }
  }

  console.log("SEEDED: vismgr/vis1234 — 5 حصص شغالة + طالبين مستحقين (90001/90002)");
  process.exit(0);
}

main().catch((e) => { console.error("ERR:", String(e).slice(0, 400)); process.exit(1); });
