import "server-only";
import { db } from "@/lib/db";
import { z } from "zod";
import { register } from "./registry";
import { ToolError, type ToolOutput } from "./types";

/* ============================================================
   TOOLS: الامتحانات — exams.list / exams.get_results
   قراءة فقط — نتايج ومتوسطات امتحانات السنتر. القراءة متحروسة
   بصلاحية «عرض التقارير» (زي باقي قراءات زكي التحليلية).
============================================================ */

const VALID_ATTEMPT = { status: { not: "INVALIDATED" }, score: { not: null } } as const;

register({
  name: "exams.list",
  group: "exams",
  description: "امتحانات السنتر الأخيرة: العنوان، المجموعة، المادة، التاريخ، الحالة، وعدد اللي سلّموا والمتوسط",
  usageHint: "«إيه آخر الامتحانات؟» / «امتحانات مجموعة الفيزياء» — اختياري: مجموعة أو حالة أو فترة بالأيام",
  input: z.object({
    groupId: z.string().optional(),
    status: z.enum(["DRAFT", "PUBLISHED", "CLOSED"]).optional(),
    days: z.coerce.number().int().min(1).max(365).optional(),
  }),
  risk: "LOW",
  requiredPermission: "VIEW_REPORTS",
  permissionLabel: "عرض التقارير",
  async handler(args, ctx): Promise<ToolOutput> {
    const since = new Date(Date.now() - (args.days ?? 90) * 24 * 60 * 60 * 1000);
    const exams = await db.exam.findMany({
      where: {
        centerId: ctx.centerId,
        startAt: { gte: since },
        ...(args.groupId ? { groupId: args.groupId } : {}),
        ...(args.status ? { status: args.status } : {}),
      },
      orderBy: { startAt: "desc" },
      take: 20,
      select: {
        id: true, title: true, status: true, startAt: true, maxScore: true,
        group: { select: { name: true, subject: { select: { name: true } } } },
        attempts: { where: VALID_ATTEMPT, select: { score: true } },
      },
    });
    if (!exams.length) {
      return { summary: `مفيش امتحانات${args.days ? ` في آخر ${args.days} يوم` : ""} بالفلاتر دي.` };
    }
    const rows = exams.map((e) => {
      const scores = e.attempts.map((a) => a.score ?? 0);
      const avg = scores.length ? Math.round(scores.reduce((s, x) => s + x, 0) / scores.length) : null;
      return {
        id: e.id,
        title: e.title,
        group: e.group.name,
        subject: e.group.subject.name,
        date: e.startAt.toISOString().slice(0, 10),
        status: e.status,
        maxScore: e.maxScore,
        submitted: scores.length,
        avgScore: avg,
      };
    });
    return {
      summary: `${rows.length} امتحان: ${rows.slice(0, 5).map((r) => `«${r.title}» (${r.subject}، ${r.date}${r.avgScore != null ? `، متوسط ${r.avgScore}/${r.maxScore} من ${r.submitted} طالب` : "، مفيش نتايج لسه"})`).join("، ")}.`,
      data: { exams: rows },
    };
  },
});

register({
  name: "exams.get_results",
  group: "exams",
  description: "نتايج امتحان محدد بالتفصيل: المتوسط، أعلى وأقل درجة، الأعلى في الدرجات، ونتيجة طالب معين لو اتحدد",
  usageHint: "«نتايج امتحان الوحدة الأول؟» / «أحمد جاب كام في امتحان كذا؟» — محتاج examId أو عنوان الامتحان، والطالب اختياري",
  input: z.object({
    examId: z.string().optional(),
    title: z.string().optional(),
    studentId: z.string().optional(),
    code: z.string().optional(),
  }),
  risk: "LOW",
  requiredPermission: "VIEW_REPORTS",
  permissionLabel: "عرض التقارير",
  async handler(args, ctx): Promise<ToolOutput> {
    if (!args.examId && !args.title) {
      throw new ToolError("VALIDATION", "حدد الامتحان (examId أو عنوانه).");
    }
    const exam = await db.exam.findFirst({
      where: {
        centerId: ctx.centerId,
        ...(args.examId ? { id: args.examId } : { title: { contains: args.title ?? "" } }),
      },
      orderBy: { startAt: "desc" },
      select: {
        id: true, title: true, status: true, startAt: true, maxScore: true,
        group: { select: { name: true, subject: { select: { name: true } } } },
      },
    });
    if (!exam) throw new ToolError("NOT_FOUND", "مفيش امتحان بالوصف ده في السنتر.");

    const attempts = await db.examAttempt.findMany({
      where: { examId: exam.id, ...VALID_ATTEMPT },
      select: { score: true, student: { select: { id: true, name: true, code: true } } },
      orderBy: { score: "desc" },
    });
    const scores = attempts.map((a) => a.score ?? 0);
    const avg = scores.length ? Math.round(scores.reduce((s, x) => s + x, 0) / scores.length) : null;

    // طالب محدد؟ نتيجته تطلع بارزة حتى لو مش في أعلى الدرجات
    let focus: { name: string; code: string; score: number | null } | null = null;
    if (args.studentId || args.code) {
      const st = await db.student.findFirst({
        where: { centerId: ctx.centerId, ...(args.studentId ? { id: args.studentId } : { code: args.code ?? "" }) },
        select: { id: true, name: true, code: true },
      });
      if (!st) throw new ToolError("NOT_FOUND", "الطالب ده مش موجود في السنتر.");
      const row = attempts.find((a) => a.student.id === st.id);
      focus = { name: st.name, code: st.code, score: row?.score ?? null };
    }

    const top = attempts.slice(0, 3).map((a) => `${a.student.name} (${a.score ?? 0})`);
    const lowest = scores.length ? Math.min(...scores) : null;
    const focusText = focus ? ` — ${focus.name}: ${focus.score ?? "ماسلّمش"}` : "";
    return {
      summary: `«${exam.title}» (${exam.group.subject.name}، ${exam.startAt.toISOString().slice(0, 10)}): ${scores.length} طالب سلّم، متوسط ${avg ?? "—"} من ${exam.maxScore}${scores.length ? `، أعلى درجة ${Math.max(...scores)} وأقل ${lowest}` : ""}${top.length ? `، الأعلى: ${top.join("، ")}` : ""}${focusText}.`,
      data: {
        exam: { id: exam.id, title: exam.title, group: exam.group.name, subject: exam.group.subject.name, maxScore: exam.maxScore, status: exam.status },
        submitted: scores.length,
        avgScore: avg,
        highest: scores.length ? Math.max(...scores) : null,
        lowest,
        topStudents: top,
        ...(focus ? { focusStudent: focus } : {}),
      },
    };
  },
});
