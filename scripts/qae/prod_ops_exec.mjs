// تنفيذ عمليات المالك على الإنتاج (بعد نسخة احتياطية nokhba-pg-2026-12-28T06-21-46.sql):
// ١) حساب مدير سنتر إكسبريس (كلمة سر متولدة تُطبع مرة واحدة هنا فقط — مش في أي لوج)
// ٢) إصلاح تعارضات القاعات الحقيقية في QAE1 بنقل موعد الحصة المتعارضة لوقت فاضي بنفس اليوم
// ٣) حذف الإعلانات التجريبية المكسورة (تجربة/لنبتشلتت) وصورها من QAE1
// ٤) أرشفة مجموعات وطلاب اختبار واضحين بدون أي حركات مالية أو حضور
// الوضع: node scripts/qae/prod_ops_exec.mjs --confirm   (بدونه = جاف فقط)
import { readFileSync } from 'node:fs';
import { randomBytes, scryptSync, randomInt } from 'node:crypto';
import { Client } from 'pg';

const confirm = process.argv.includes('--confirm');
const pass = readFileSync('scripts/.dbpass', 'utf8').trim();
const ref = readFileSync('scripts/.dbref', 'utf8').trim();
const c = new Client({ connectionString: `postgresql://postgres.${ref}:${pass}@${readFileSync('scripts/.dbhost', 'utf8').trim()}:5432/postgres`, ssl: { rejectUnauthorized: false } });
await c.connect();
const q = (t, v = []) => c.query(t, v);

function hashPassword(pw) {
  const salt = randomBytes(16).toString('hex');
  return `scrypt:${salt}:${scryptSync(pw, salt, 64).toString('hex')}`;
}
function genPassword() {
  const alpha = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ';
  const digits = '23456789';
  const all = alpha + digits;
  const chars = [alpha[randomInt(alpha.length)], alpha[randomInt(alpha.length)], digits[randomInt(digits.length)], digits[randomInt(digits.length)]];
  for (let i = 0; i < 12; i++) chars.push(all[randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) { const j = randomInt(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join('');
}

const expressId = (await q(`select id from "Center" where slug='express'`)).rows[0].id;
const qaeId = (await q(`select id from "Center" where slug='qae-c99-stress'`)).rows[0].id;
console.log('MODE:', confirm ? 'EXECUTE' : 'DRY-RUN');

// ===== ١) مدير سنتر إكسبريس =====
const mgr = (await q(`select id, username, name from "User" where "centerId"=$1 and role='MANAGER'`, [expressId])).rows[0];
if (!mgr) {
  const pwd = genPassword();
  if (confirm) {
    await q(`insert into "User" (id, "centerId", username, "passwordHash", name, role, "isActive", phone, "mustChangePassword")
             values (gen_random_uuid()::text, $1, $2, $3, $4, 'MANAGER', true, $2, true)`,
      [expressId, '01288311778', hashPassword(pwd), 'سنتر إكسبريس — مدير']);
    console.log('MANAGER CREATED: 01288311778');
    console.log('TEMP PASSWORD (show once):', pwd);
  } else console.log('DRY: سيتم إنشاء مدير باسم الدخول 01288311778 + كلمة سر متولدة');
} else {
  const resetPw = process.argv.includes('--reset-pw');
  if (confirm && resetPw) {
    const pwd = genPassword();
    await q(`update "User" set "passwordHash"=$1, "mustChangePassword"=true, "isActive"=true where id=$2`, [hashPassword(pwd), mgr.id]);
    console.log(`MANAGER EXISTS (${mgr.username}) — كلمة سر جديدة اتولدت + إجبار تغييرها عند أول دخول`);
    console.log('TEMP PASSWORD (show once):', pwd);
  } else console.log(`MANAGER EXISTS (${mgr.username}) — كلمة السر ما اتلمستش (استخدم --reset-pw لو محتاج)`);
}

// ===== ٢) تعارضات القاعات في كل الأيام — توزيع متسلسل محدد لكل (يوم+قاعة) =====
// كل سلوت في القاعة ياخد نافذة من التسلسل 9:00→19:30 (90 دقيقة) — صفر تداخل بشكل حتمي،
// وبعدها فحص تعارض المدرس (نفس المدرس في قاعتين بنفس الوقت) فيتزحزح لنافذة فاضية.
const WINDOWS = ['09:00', '10:30', '12:00', '13:30', '15:00', '16:30', '18:00', '19:30'];
const startMin = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
const conflicts = await q(`
  select s.id, s.room, s."dayOfWeek", s."startTime", s."endTime", g.name "groupName", g."teacherId", g."teacherId" is not null has_t
  from "ScheduleSlot" s join "Group" g on g.id = s."groupId"
  where s."centerId"=$1 and s."isActive"=true and s.room is not null`, [qaeId]);
const groups = {};
for (const s of conflicts.rows) (groups[`${s.dayOfWeek}|${s.room}`] ??= []).push(s);
let moved = 0;
const planned = new Map(); // slotId -> [start,end]
for (const [key, arr] of Object.entries(groups)) {
  const [dow, room] = key.split('|');
  const sorted = [...arr].sort((a, b) => startMin(a.startTime) - startMin(b.startTime));
  if (sorted.length > WINDOWS.length) { console.log(`⚠️ ${room} يوم ${dow}: ${sorted.length} سلوت أكتر من النوافذ — يدوي`); continue; }
  // لو مفيش تعارض فعلي في المجموعة، سيبها زي ما هي
  const hasOverlap = sorted.some((a, i) => i > 0 && startMin(a.startTime) < startMin(sorted[i - 1].endTime));
  if (!hasOverlap) continue;
  sorted.forEach((s, i) => {
    const w = WINDOWS[i];
    if (w !== s.startTime || (sorted[i - 1] && startMin(sorted[i - 1].endTime) > startMin(w))) {
      planned.set(s.id, [w, WINDOWS[i + 1] ?? '21:00']);
      console.log(`MOVE: ${s.groupName} يوم ${dow} ${room} ${s.startTime}-${s.endTime} → ${w}-${WINDOWS[i + 1] ?? '21:00'}`);
      moved++;
    }
  });
}
// فحص تعارض المدرس بعد التوزيع
const byTeacher = {};
for (const [id, [st2]] of planned) {
  const src = conflicts.rows.find(x => x.id === id);
  if (src?.teacherId) (byTeacher[`${src.dayOfWeek}|${src.teacherId}|${st2}`] ??= []).push(id);
}
for (const [key, ids] of Object.entries(byTeacher)) {
  if (ids.length < 2) continue;
  const [dow, , st2] = key.split('|');
  for (let j = 1; j < ids.length; j++) {
    const slotId = ids[j];
    const src = conflicts.rows.find(x => x.id === slotId);
    // دوس لنافذة فاضية لنفس القاعة مش مستخدمة بنفس اليوم لنفس المدرس
    const roomSlots = conflicts.rows.filter(x => x.dayOfWeek === +dow && x.room === src.room && planned.has(x.id));
    const usedByTeacher = conflicts.rows.filter(x => x.dayOfWeek === +dow && x.teacherId === src.teacherId && planned.has(x.id)).map(x => planned.get(x.id)[0]);
    for (const w of WINDOWS) {
      const [e2] = [WINDOWS[WINDOWS.indexOf(w) + 1] ?? '21:00'];
      const clashRoom = roomSlots.some(x => { const p = planned.get(x.id); return x.id !== slotId && !(startMin(e2) <= startMin(p[0]) || startMin(p[1]) <= startMin(w)); });
      if (!clashRoom && !usedByTeacher.includes(w)) { planned.set(slotId, [w, e2]); console.log(`TEACHER-FIX: ${src.groupName} يوم ${dow} ${src.room} → ${w}-${e2}`); break; }
    }
  }
}
for (const [id, [st2, en]] of planned) {
  if (confirm) await q(`update "ScheduleSlot" set "startTime"=$1, "endTime"=$2, "updatedAt"=now() where id=$3`, [st2, en, id]);
}
console.log('SLOTS MOVED:', moved);

// ===== ٣) الإعلانات التجريبية المكسورة (تجربة/لنبتشلتت) + صورها =====
const junk = (await q(`select id, title from "Announcement" where "centerId"=$1 and title in ('تجربة','لنبتشلتت')`, [qaeId])).rows;
for (const a of junk) {
  const imgs = await q(`select count(*) n from "AnnouncementImage" where "announcementId"=$1`, [a.id]);
  console.log(`DELETE ANN: "${a.title}" (${imgs.rows[0].n} صورة)`);
  if (confirm) {
    await q(`delete from "AnnouncementImage" where "announcementId"=$1`, [a.id]);
    await q(`delete from "StudentNotification" where "announcementId"=$1`, [a.id]);
    await q(`delete from "Announcement" where id=$1`, [a.id]);
  }
}

// ===== ٤) أرشفة اختبارات واضحة بدون حركات =====
const g1 = await q(`select id, name from "Group" where "centerId"=$1 and name in ('QA-TEST-G1','اختبار فتح تلقائي 83889') and "isActive"=true`, [qaeId]);
for (const g of g1.rows) {
  console.log(`ARCHIVE GROUP: ${g.name}`);
  if (confirm) {
    await q(`update "Group" set "isActive"=false where id=$1`, [g.id]);
    await q(`update "ScheduleSlot" set "isActive"=false, "updatedAt"=now() where "groupId"=$1`, [g.id]);
  }
}
const st = await q(`select id, name, code from "Student" where "centerId"=$1 and status='ACTIVE'
  and name ~ '(اختبار|تجربة|تلقائي|بصري)' and not exists (select 1 from "StudentTransaction" t where t."studentId"="Student".id)
  and not exists (select 1 from "Attendance" a where a."studentId"="Student".id)`, [qaeId]);
for (const s of st.rows) {
  console.log(`ARCHIVE STUDENT: ${s.name} (${s.code})`);
  if (confirm) await q(`update "Student" set status='ARCHIVED' where id=$1`, [s.id]);
}

// ===== تحقق نهائي =====
if (confirm) {
  const conf2 = await q(`
    select s."dayOfWeek", s.room, count(*) n from "ScheduleSlot" s
    where s."centerId"=$1 and s."isActive"=true and s.room is not null
    group by 1,2 having count(*) > 1`, [qaeId]);
  const overlapping = [];
  for (const r of conf2.rows) {
    const rows = (await q(`select "startTime","endTime" from "ScheduleSlot" where "centerId"=$1 and "isActive"=true and room=$2 and "dayOfWeek"=$3 order by "startTime"`, [qaeId, r.room, r.dayOfWeek])).rows;
    for (let i = 0; i < rows.length - 1; i++) {
      if (rows[i].endTime > rows[i + 1].startTime) overlapping.push(`${r.room} يوم ${r.dayOfWeek}: ${rows[i].startTime}-${rows[i].endTime} مع ${rows[i + 1].startTime}-${rows[i + 1].endTime}`);
    }
  }
  console.log('REMAINING ROOM CONFLICTS:', overlapping.length ? JSON.stringify(overlapping) : 'صفر ✓');
  const exU = await q(`select username, role from "User" where "centerId"=$1`, [expressId]);
  console.log('EXPRESS USERS:', JSON.stringify(exU.rows));
  const exSub = await q(`select count(*) n from "Subject" where "centerId"=$1`, [expressId]);
  console.log('EXPRESS SUBJECTS:', exSub.rows[0].n);
}
await c.end();
console.log('DONE');
