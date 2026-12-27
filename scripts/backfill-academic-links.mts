/**
 * backfill-academic-links — ربط البيانات القديمة بالنموذج المترابط (Batch 2 §2.9)
 * ------------------------------------------------------------
 * إضافة فقط: بيعبي الأعمدة الجديدة nullable من القيم الموجودة — مفيش حذف
 * ولا إعادة تسمية ولا أي لمس لأكواد الطلاب أو توكنات الـQR (مطبوعة على كروت).
 *
 *   1) Grade.stageId من اسم المرحلة (مطابقة Stage بالاسم داخل نفس السنتر)
 *   2) ScheduleSlot.startMin/endMin من نصوص "HH:MM" (+ كتابتها مكانها مش بيغيّرها)
 *   3) Group.roomId + ScheduleSlot.roomId بمطابقة اسم القاعة بالظبط داخل السنتر (بدون خمّنة)
 *   4) StudentGroup.centerId من المجموعة
 *   5) StudentSubject من مرآة الأسماء Student.subjects (مطابقة بالاسم داخل السنتر)
 *   6) Group.subjectGradeId: لو الصف من غير أي مصفوفة بيتنشأ سطر «كل الشعب»
 *      (نفس قاعدة createGroup — ممنوع اختراع منهج لسنتر قديم)
 *
 * checksum قبل/بعد: SHA256 لكل (Student.code + Student.qrToken) + عدد صفوف
 * كل جدول اتلمس — أي تغيير في الأكواد = فشل السكريبت فورًا.
 * dry-run افتراضي، --confirm للتنفيذ، idempotent بالكامل (النص مش بيكتب حاجة).
 */
import { createHash } from "crypto";
import { db } from "../src/lib/db";

const args = process.argv.slice(2);
const confirm = args.includes("--confirm");
const dry = !confirm;

function hhmmToMin(v: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v ?? "").trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

async function studentChecksum(): Promise<string> {
  const students = await db.student.findMany({ select: { code: true, qrToken: true }, orderBy: { id: "asc" } });
  return createHash("sha256").update(students.map((s) => `${s.code}:${s.qrToken}`).join("|")).digest("hex");
}

async function tableCounts() {
  return {
    grades: await db.grade.count(),
    slots: await db.scheduleSlot.count(),
    groups: await db.group.count(),
    studentGroups: await db.studentGroup.count(),
    students: await db.student.count(),
    subjects: await db.subject.count(),
    subjectGrades: await db.subjectGrade.count(),
    studentSubjects: await db.studentSubject.count(),
    stages: await db.stage.count(),
  };
}

async function main() {
  console.log(`الوضع: ${dry ? "DRY RUN (فحص بس — أضف --confirm)" : "تنفيذ"}`);
  const beforeChecksum = await studentChecksum();
  const before = await tableCounts();
  const filled = { stageId: 0, slotTimes: 0, roomLinks: 0, sgCenter: 0, studentSubjects: 0, groupSubjectGrade: 0 };

  // ===== 1) Grade.stageId من اسم المرحلة =====
  const stages = await db.stage.findMany({ select: { id: true, centerId: true, name: true } });
  const grades = await db.grade.findMany({ where: { stageId: null }, select: { id: true, centerId: true, stage: true } });
  for (const g of grades) {
    const hit = g.stage ? stages.find((s) => s.centerId === g.centerId && s.name === g.stage) : undefined;
    if (hit && !dry) {
      await db.grade.update({ where: { id: g.id }, data: { stageId: hit.id } });
    }
    if (hit) filled.stageId++;
  }
  const stillNull = dry ? 0 : (await db.grade.count({ where: { stageId: null } }));

  // ===== 2) مواعيد السلوتات → startMin/endMin =====
  const slots = await db.scheduleSlot.findMany({ where: { startMin: null }, select: { id: true, startTime: true, endTime: true } });
  for (const s of slots) {
    const startMin = hhmmToMin(s.startTime);
    const endMin = hhmmToMin(s.endTime);
    if (startMin != null && endMin != null && endMin > startMin) {
      if (!dry) await db.scheduleSlot.update({ where: { id: s.id }, data: { startMin, endMin } });
      filled.slotTimes++;
    }
  }

  // ===== 3) القاعات بمطابقة الاسم بالظبط داخل السنتر =====
  const rooms = await db.room.findMany({ select: { id: true, centerId: true, name: true } });
  const groupsNoRoom = await db.group.findMany({ where: { roomId: null, room: { not: null } }, select: { id: true, centerId: true, room: true } });
  for (const g of groupsNoRoom) {
    const hit = rooms.find((r) => r.centerId === g.centerId && r.name === g.room);
    if (hit && !dry) await db.group.update({ where: { id: g.id }, data: { roomId: hit.id } });
    if (hit) filled.roomLinks++;
  }
  const slotsNoRoom = await db.scheduleSlot.findMany({ where: { roomId: null, room: { not: null } }, select: { id: true, centerId: true, room: true } });
  for (const s of slotsNoRoom) {
    const hit = rooms.find((r) => r.centerId === s.centerId && r.name === s.room);
    if (hit && !dry) await db.scheduleSlot.update({ where: { id: s.id }, data: { roomId: hit.id } });
  }

  // ===== 4) StudentGroup.centerId من المجموعة =====
  const sgRows = await db.studentGroup.findMany({
    where: { centerId: null },
    select: { id: true, group: { select: { centerId: true } }, student: { select: { centerId: true } } },
  });
  for (const sg of sgRows) {
    if (sg.group?.centerId && sg.group.centerId === sg.student?.centerId) {
      if (!dry) await db.studentGroup.update({ where: { id: sg.id }, data: { centerId: sg.group.centerId } });
      filled.sgCenter++;
    }
  }
  const crossCenter = sgRows.filter((sg) => sg.group?.centerId && sg.student?.centerId && sg.group.centerId !== sg.student.centerId).length;

  // ===== 5) StudentSubject من مرآة الأسماء =====
  const subjects = await db.subject.findMany({ select: { id: true, centerId: true, name: true } });
  const studentsWithNames = await db.student.findMany({
    where: { subjects: { not: null } },
    select: { id: true, centerId: true, subjects: true },
    take: 5000,
  });
  for (const st of studentsWithNames) {
    let names: string[] = [];
    try {
      names = st.subjects ? (JSON.parse(st.subjects) as string[]) : [];
    } catch {
      continue;
    }
    for (const n of names) {
      const hit = subjects.find((s) => s.centerId === st.centerId && s.name === n);
      if (!hit) continue;
      const exists = !dry ? await db.studentSubject.findFirst({ where: { studentId: st.id, subjectId: hit.id } }) : null;
      if (!exists) {
        if (!dry) await db.studentSubject.create({ data: { centerId: st.centerId, studentId: st.id, subjectId: hit.id } });
        filled.studentSubjects++;
      }
    }
  }

  // ===== 6) Group.subjectGradeId — نفس قاعدة createGroup (صف من غير مصفوفة = سطر «كل الشعب») =====
  const groupsNoSG = await db.group.findMany({
    where: { subjectGradeId: null },
    select: { id: true, centerId: true, gradeId: true, subjectId: true, grade: { select: { name: true } } },
    take: 2000,
  });
  for (const g of groupsNoSG) {
    const hasMatrix = !dry ? await db.subjectGrade.count({ where: { centerId: g.centerId, gradeId: g.gradeId } }) : 0;
    if (hasMatrix === 0) {
      if (!dry) {
        const sg = await db.subjectGrade.create({
          data: { centerId: g.centerId, gradeId: g.gradeId, subjectId: g.subjectId, isOffered: true },
        });
        await db.group.update({ where: { id: g.id }, data: { subjectGradeId: sg.id } });
      }
      filled.groupSubjectGrade++;
    } else {
      // المصفوفة موجودة — لو الزوج موجود بنربطه، لو مش موجود بنسيبه (الحكم للمدير)
      const sg = !dry ? await db.subjectGrade.findFirst({
        where: { centerId: g.centerId, gradeId: g.gradeId, subjectId: g.subjectId },
        select: { id: true },
      }) : null;
      if (sg && !dry) await db.group.update({ where: { id: g.id }, data: { subjectGradeId: sg.id } });
    }
  }

  const afterChecksum = await studentChecksum();
  const after = dry ? before : await tableCounts();

  console.log("\n── تعبئات ──");
  console.log(`  Grade.stageId من الاسم: ${filled.stageId} (الباقي null: ${dry ? "غير محسوب في dry" : stillNull})`);
  console.log(`  Slot.startMin/endMin: ${filled.slotTimes}`);
  console.log(`  ربط القاعات (بالاسم بالظبط): ${filled.roomLinks}`);
  console.log(`  StudentGroup.centerId: ${filled.sgCenter} — أزواج عبر سنترات (ممنوعة — للمراجعة): ${crossCenter}`);
  console.log(`  StudentSubject من المرآة: ${filled.studentSubjects}`);
  console.log(`  Group.subjectGradeId: ${filled.groupSubjectGrade}`);

  console.log("\n── checksums ──");
  console.log(`  Student.code+qrToken قبل: ${beforeChecksum.slice(0, 16)}…`);
  console.log(`  Student.code+qrToken بعد: ${afterChecksum.slice(0, 16)}…`);
  if (beforeChecksum !== afterChecksum) {
    console.error("  ✗✗ كود طالب أو توكن QR اتغيّر — فشل إجباري (ممنوع أي تغيير في الكروت)");
    process.exit(1);
  }
  console.log("  ✓ الأكواد والتوكنات زي ما هي بايت بايت");

  console.log("\n── أعداد الجداول قبل → بعد ──");
  for (const k of Object.keys(before) as (keyof typeof before)[]) {
    console.log(`  ${k}: ${before[k]} → ${after[k]} ${before[k] !== after[k] ? "(+ إضافة فقط)" : ""}`);
  }
  console.log(dry ? "\nDRY RUN — أضف --confirm للتنفيذ." : "\n✓ الربط الخلفي اتم بنجاح (idempotent — إعادة التشغيل مفيش كتابة).");
}

main()
  .then(() => db.$disconnect())
  .then(() => process.exit(0))
  .catch((e) => { console.error("✗ فشل الbackfill:", e); process.exit(1); });
