/**
 * بروتوكول تنظيف الداتابيز (brief الإنتاج G) — تصنيف + خطة dry-run
 * ------------------------------------------------------------
 * ⚠️ ده سكريبت قراءة وتقرير فقط — ما بيحذف ولا بيكتب أي حاجة على
 * مركز واحد. الحذف نفسه خطوة لاحقة منفصلة بموافقة مكتوبة (البروتوكول G3-G4).
 *
 * بيشتغل:
 *  1) تصنيف كل سنتر: DEMO / QA / REAL / UNKNOWN (UNKNOWN = بيتعامل كـREAL)
 *     بالأدلة: slugs البذر المعروفة + اسم مدير البذر + سكريبتات qae.
 *  2) جرد: عدد الطلاب/الحركات/الإيصالات/الحضور + آخر نشاط + الهوست الموثق.
 *  3) خطة حذف dry-run بالترتيب الاعتمادي (بدون تنفيذ) — ممنوع تنفيذها
 *     على سنتر حالته مش ARCHIVED (بروتوكول G4).
 *  4) يكتب التقرير في scratch/db-cleanup-report.json + .md للمراجعة.
 *
 * الاستخدام: DATABASE_URL="<pooler>" npx tsx scripts/db-cleanup-classify.mts
 */
import { writeFileSync } from "fs";
import { db } from "../src/lib/db";

/** أدلة البذر المعروفة — أي سنتر مش مطابق = UNKNOWN (وبيتعامل كـREAL) */
const SEED_SLUGS = ["alnokhba-elite", "amal-center", "qae-empty-ob"];
const SEED_SLUG_PREFIXES = ["bulk5k-", "qae-"];
const SEED_MANAGER_NAMES = ["أحمد المدير"];

const DELETION_ORDER = [
  "StudentPortalSession", "PortalEntryToken", "PushSubscription", "TrustedDeviceBinding",
  "StudentNotification", "MessageQueueItem", "NotificationAttempt",
  "Attendance", "SessionInstance", "ScheduleSlot",
  "Receipt", "Refund", "Exemption", "StudentTransaction", "StudentGroup",
  "CodeSale", "BookSale", "GroupCode", "Book",
  "ExamAttempt", "ExamAnswer", "ExamSecurityEvent", "ExamQuestion", "Exam",
  "QuizAttempt", "QuizQuestion", "Quiz", "AssignmentSubmission", "AssignmentQuestion", "Assignment",
  "GradeCodeCounter", "AgentTask", "AgentUsage", "AuditLog", "StaffNotification",
  "Student", "TeacherMessage", "Group", "Teacher", "Subject", "Grade", "Stage", "Room",
  "Announcement", "CenterCapability", "TenantDomain", "User",
  "CashDay", "CenterTransaction", "Expense", "TeacherSettlement", "WhatsAppTemplate",
  "PlatformBilling", "ReconciliationRun", "RegistrationSubmission",
];

async function main() {
  const centers = await db.center.findMany({
    select: {
      id: true, name: true, slug: true, status: true, createdAt: true,
      domains: { select: { domain: true, verified: true } },
      users: { select: { name: true, role: true }, take: 3 },
    },
    orderBy: { createdAt: "asc" },
  });

  const report: {
    centerId: string; name: string; slug: string; host: string | null; status: string;
    created: string; lastActivity: string | null; students: number; txns: number;
    receipts: number; attendance: number; manager: string | null;
    label: "DEMO" | "QA" | "REAL" | "UNKNOWN"; evidence: string[];
    deletionPlan: { table: string; rows: number }[]; archived: boolean;
  }[] = [];

  for (const c of centers) {
    const [students, txns, receipts, attendance, lastStudent, lastAudit] = await Promise.all([
      db.student.count({ where: { centerId: c.id } }),
      db.studentTransaction.count({ where: { centerId: c.id } }),
      db.receipt.count({ where: { centerId: c.id } }),
      db.attendance.count({ where: { centerId: c.id } }),
      db.student.findFirst({ where: { centerId: c.id }, orderBy: { updatedAt: "desc" }, select: { updatedAt: true } }),
      db.auditLog.findFirst({ where: { centerId: c.id }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
    ]);
    const lastActivity = [lastStudent?.updatedAt ?? null, lastAudit?.createdAt ?? null].filter(Boolean).sort().reverse()[0] ?? null;

    // ===== التصنيف بالأدلة =====
    const evidence: string[] = [];
    let label: "DEMO" | "QA" | "REAL" | "UNKNOWN" = "UNKNOWN";
    if (SEED_SLUGS.includes(c.slug)) { label = "DEMO"; evidence.push("slug معروف من prisma/seed.ts"); }
    else if (SEED_SLUG_PREFIXES.some((p) => c.slug.startsWith(p))) { label = "QA"; evidence.push("slug من سكريبتات بذر الاختبار"); }
    else if (c.users.some((u) => SEED_MANAGER_NAMES.includes(u.name ?? ""))) { label = "QA"; evidence.push("مدير باسم بذر معروف"); }
    else { evidence.push("لا يطابق أي نمط بذر معروف"); }
    if (label !== "REAL" && students > 0 && receipts > 50) { label = "UNKNOWN"; evidence.push("عدد إيصالات كبير مع تصنيف DEMO/QA — راجع يدويًا (يتعامل كـREAL)"); }
    if (label === "UNKNOWN") evidence.push("يتعامل كـREAL — ممنوع أي حذف بلا مراجعة صريحة");

    // ===== خطة حذف dry-run بالترتيب الاعتمادي (بدون تنفيذ) =====
    const plan: { table: string; rows: number }[] = [];
    for (const table of DELETION_ORDER) {
      try {
        const delegate = (db as unknown as Record<string, { count: (args?: unknown) => Promise<number> }>)[table.charAt(0).toLowerCase() + table.slice(1)];
        if (delegate?.count) {
          const rows = await delegate.count({ where: { centerId: c.id } });
          if (rows > 0) plan.push({ table, rows });
        }
      } catch { /* جدول بدون centerId مباشر — الحذف بيمشي عبر العلاقات */ }
    }

    report.push({
      centerId: c.id, name: c.name, slug: c.slug,
      host: c.domains.find((d) => d.verified)?.domain ?? c.domains[0]?.domain ?? null,
      status: c.status, created: c.createdAt.toISOString().slice(0, 10),
      lastActivity: lastActivity ? new Date(lastActivity).toISOString().slice(0, 10) : null,
      students, txns, receipts, attendance,
      manager: c.users.find((u) => u.role === "MANAGER")?.name ?? null,
      label, evidence,
      deletionPlan: plan,
      archived: c.status === "ARCHIVED",
    });
    console.log(`• ${c.name} (${c.slug}) — ${label} — ${students} طالب · ${txns} حركة · ${receipts} إيصال · آخر نشاط ${lastActivity ? new Date(lastActivity).toISOString().slice(0, 10) : "—"}`);
  }

  // ممنوع تنفيذ أي حذف: الأرشيف أولًا (بروتوكول G3) — والتقرير للمراجعة
  const risky = report.filter((r) => (r.label === "REAL" || r.label === "UNKNOWN") && r.students > 0);
  const jsonPath = "scratch/db-cleanup-report.json";
  const md = [
    "# تقرير تنظيف الداتابيز — dry-run (بدون أي تنفيذ)",
    "",
    `التاريخ: ${new Date().toISOString()}`,
    "",
    "## الخطوات المطلوبة قبل أي حذف (بروتوكول G)",
    "1. نسخة احتياطية كاملة + استعادة في قاعدة scratch وتسجيلها في BackupRun — لو العدادات ما طابقتش: توقف.",
    "2. مراجعة التقرير ده + تعليم كل سنتر ليه يتشال صراحة (بـid، مش بالاسم).",
    "3. أي سنتر هيتشال: حالته الأول لازم تبقى ARCHIVED (Center.status) — السكريبت رافض غير كده.",
    "4. التنفيذ بيكون سكريبت منفصل بid-list مكتوب + tombstone (DataRemovalLog) — وبعد موافقة مكتوبة.",
    "",
    `## التصنيف (${report.length} سنتر)`,
    "",
    "| السنتر | slug | التصنيف | الحالة | طلاب | حركات | إيصالات | آخر نشاط |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...report.map((r) => `| ${r.name} | ${r.slug} | ${r.label} | ${r.status} | ${r.students} | ${r.txns} | ${r.receipts} | ${r.lastActivity ?? "—"} |`),
    "",
    "## خطط الحذف (dry-run، بالترتيب الاعتمادي)",
    ...report.filter((r) => r.deletionPlan.length).map((r) => `### ${r.name} (${r.slug}) — ${r.archived ? "مؤرشف ✓" : "⚠️ مش مؤرشف — مرفوض التنفيذ"}\n` + r.deletionPlan.map((p) => `- ${p.table}: ${p.rows}`).join("\n")),
    "",
    risky.length ? `## ⚠️ سنترات تتعامل كـREAL: ${risky.map((r) => r.slug).join("، ")} — ممنوع لمسها في أي خطة.` : "",
  ].join("\n");

  writeFileSync(jsonPath, JSON.stringify({ generatedAt: new Date().toISOString(), report }, null, 2));
  writeFileSync("scratch/db-cleanup-report.md", md);
  console.log(`\n✓ التقرير: scratch/db-cleanup-report.md + .json — للمراجعة اليدوية. مفيش أي حذف حصل.`);
  console.log(`✓ سنترات تتعامل كـREAL/UNKNOWN: ${risky.length} — محمية بروتوكول G5.`);
}

main()
  .then(() => db.$disconnect())
  .then(() => process.exit(0))
  .catch((e) => { console.error("✗ فشل:", e); process.exit(1); });
