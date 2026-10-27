// تشخيص: صور الإعلانات في الإنتاج — هل اتخزنت فعلاً؟ ولا انتهت؟ ولا مفيش؟
import { readFileSync } from 'fs';
import { Client } from 'pg';

const PWD = readFileSync('/home/z/my-project/scripts/.dbpass', 'utf8').trim();
const client = new Client({
  host: 'aws-0-eu-west-2.pooler.supabase.com',
  port: 6543,
  user: 'postgres.ttydfyqwzkwivucgiegy',
  password: PWD,
  database: 'postgres',
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 15000,
});
await client.connect();

// آخر 8 إعلانات
const ann = await client.query(`
  SELECT a.id, a.title, left(a.body, 40) AS body, a."audienceType", a."createdAt", a."centerId",
         u.name AS "createdBy"
  FROM "Announcement" a LEFT JOIN "User" u ON u.id = a."createdById"
  ORDER BY a."createdAt" DESC LIMIT 8`);
console.log('=== آخر الإعلانات ===');
for (const r of ann.rows) {
  console.log(`- ${r.createdAt.toISOString()} | ${r.title} | center=${r.centerId} | id=${r.id}`);
}

// كل صور الإعلانات
const imgs = await client.query(`
  SELECT i.id, i."announcementId", i."mimeType", i."byteSize", i."expiresAt", i."deletedAt",
         i."createdAt", octet_length(i.data) AS data_len, left(i.data::text, 8) AS head
  FROM "AnnouncementImage" i ORDER BY i."createdAt" DESC LIMIT 12`);
console.log('=== صور الإعلانات (الأحدث) ===');
for (const r of imgs.rows) {
  console.log(`- img=${r.id} ann=${r.announcementId} mime=${r.mimeType} size=${r.byteSize} data_len=${r.data_len} head=${r.head} exp=${r.expiresAt?.toISOString()} del=${r.deletedAt?.toISOString() ?? '-'}`);
}

// جرب صورة حية حالياً: نجيب أول صورة غير منتهية ونقيس
const live = imgs.rows.find((r) => !r.deletedAt && new Date(r.expiresAt) > new Date());
if (live) {
  console.log('=== أول صورة حية ===');
  console.log(`GET /api/announcements/images/${live.id} (المفروض 401 بدون جلسة)`);
} else {
  console.log('=== مفيش أي صورة حية حالياً (كلها منتهية أو محذوفة) ===');
}

// إشعارات آخر إعلان (fan-out) للتأكد إن الإشعار نصي بس
const last = ann.rows[0];
if (last) {
  const notif = await client.query(`
    SELECT count(*)::int AS c FROM "StudentNotification" WHERE "announcementId" = $1`, [last.id]);
  console.log(`=== إشعارات آخر إعلان: ${notif.rows[0].c} ===`);
}

await client.end();
