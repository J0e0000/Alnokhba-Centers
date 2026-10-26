import { ok, handler } from "@/lib/api";
import { getPortalStudent } from "@/lib/portal-auth";
import { latestAnnouncementsFor } from "../schedule/route";
import { db } from "@/lib/db";
import { imageExpired } from "@/lib/announcements";

export const dynamic = "force-dynamic";

/** GET /api/portal/announcements — الإعلانات اللي تخص الطالب بس (قراءة فقط — مفيش نشر من البورتال) */
export const GET = handler(async () => {
  const student = await getPortalStudent();
  if (!student) return ok({ student: null, announcements: [] });

  const list = await latestAnnouncementsFor(student.id, student.centerId, student.gradeId ?? null, 30);

  // metadata الصور بس (id + حالة الصلاحية) — البايتات بتتجيب من راوت مصادق لوحده
  const ids = list.map((a) => a.id);
  const imgs = ids.length
    ? await db.announcementImage.findMany({
        where: { announcementId: { in: ids } },
        select: { id: true, announcementId: true, byteSize: true, mimeType: true, expiresAt: true, deletedAt: true },
        orderBy: { createdAt: "asc" },
      })
    : [];
  const byAnn = new Map<string, typeof imgs>();
  for (const im of imgs) {
    const arr = byAnn.get(im.announcementId) ?? [];
    arr.push(im);
    byAnn.set(im.announcementId, arr);
  }

  return ok({
    student: { name: student.name },
    announcements: list.map((a) => ({
      id: a.id, title: a.title, body: a.body,
      audienceName: a.audienceName, createdAt: a.createdAt,
      createdByName: a.createdByName,
      images: (byAnn.get(a.id) ?? []).map((im) => ({
        id: im.id, byteSize: im.byteSize, mimeType: im.mimeType,
        expired: imageExpired(im),
      })),
    })),
  });
});
