// قراءة فقط — حالة الإنتاج قبل عمليات المالك: السنترات، الحسابات، إكسبريس، التجريبي، تعارض القاعة
import { readFileSync } from 'node:fs';
import { Client } from 'pg';

const pass = readFileSync('scripts/.dbpass', 'utf8').trim();
const ref = readFileSync('scripts/.dbref', 'utf8').trim();
const host = readFileSync('scripts/.dbhost', 'utf8').trim();
const url = `postgresql://postgres.${ref}:${pass}@${host}:5432/postgres`;
const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await c.connect();

const q = (t, vals = []) => c.query(t, vals);

console.log('=== CENTERS ===');
const centers = await q(`select id, name, slug, status, "codeScheme", "createdAt"::date as created from "Center" order by "createdAt"`);
for (const r of centers.rows) console.log(JSON.stringify(r));

console.log('=== CENTER COUNTS (students/groups/slots/subjects) ===');
const counts = await q(`
  select ce.id, ce.slug,
    (select count(*) from "Student" s where s."centerId"=ce.id) students,
    (select count(*) from "Student" s where s."centerId"=ce.id and s.status='ACTIVE') students_active,
    (select count(*) from "Group" g where g."centerId"=ce.id) groups,
    (select count(*) from "Group" g where g."centerId"=ce.id and g."isActive"=false) groups_archived,
    (select count(*) from "ScheduleSlot" sl where sl."centerId"=ce.id) slots,
    (select count(*) from "Subject" su where su."centerId"=ce.id) subjects,
    (select count(*) from "Grade" gr where gr."centerId"=ce.id) grades,
    (select count(*) from "Teacher" t where t."centerId"=ce.id) teachers,
    (select count(*) from "User" u where u."centerId"=ce.id) users
  from "Center" ce order by ce."createdAt"`);
for (const r of counts.rows) console.log(JSON.stringify(r));

console.log('=== USERS (all roles) ===');
const users = await q(`select id, username, name, role, "centerId", "isActive", "mustChangePassword" from "User" order by "centerId" nulls first, role`);
for (const r of users.rows) console.log(JSON.stringify({ id: r.id.slice(-6), username: r.username, name: r.name, role: r.role, center: r.centerId ? r.centerId.slice(-6) : null, active: r.isActive, mustChange: r.mustChangePassword }));

console.log('=== EXPRESS? ===');
const ex = await q(`select id, name, slug, status from "Center" where slug like '%express%' or name like '%كسبريس%'`);
console.log(JSON.stringify(ex.rows));

console.log('=== SATURDAY ROOM CONFLICT (قاعة ٣) ===');
const conflict = await q(`
  select s.id, s."dayOfWeek", s."startTime", s."endTime", s.room, s."isActive",
    g.name as "groupName", sub.name as subject, t.name as teacher
  from "ScheduleSlot" s
  join "Group" g on g.id = s."groupId"
  join "Subject" sub on sub.id = g."subjectId"
  left join "Teacher" t on t.id = g."teacherId"
  where s."isActive" = true and s."dayOfWeek" = 6 and s."startTime" like '15:%'
  order by s.room, s."startTime"`);
for (const r of conflict.rows) console.log(JSON.stringify(r));

console.log('=== DEMO/TEST INVENTORY (QAE1 by default) ===');
const qae = await q(`select id, slug, name, status from "Center" where slug like '%qae%'`);
const qaeId = qae.rows[0]?.id;
console.log('QAE1:', JSON.stringify(qae.rows[0] ?? null));
if (qaeId) {
  const tg = await q(`select g.id, g.name, g."isActive",
      (select count(*) from "StudentGroup" sg where sg."groupId"=g.id) members,
      (select count(*) from "Attendance" a join "SessionInstance" si on si.id=a."sessionId" where si."groupId"=g.id) attendance
    from "Group" g where g."centerId"=$1 order by g.name`, [qaeId]);
  console.log('--- groups (test-named?) ---');
  for (const r of tg.rows) console.log(JSON.stringify(r));
  const ts = await q(`select id, name, code, status,
      (select count(*) from "StudentTransaction" st where st."studentId"=s.id) txns,
      (select count(*) from "Attendance" a where a."studentId"=s.id) atts
    from "Student" s where s."centerId"=$1
      and (s.name ~ '(اختبار|تجربة|test|تجريبي|تلقائي|بصري|حملة|load)' or s.code in ('99999','99998','99997'))
    order by s."createdAt" limit 40`, [qaeId]);
  console.log('--- test-named students ---');
  for (const r of ts.rows) console.log(JSON.stringify({ id: r.id.slice(-6), name: r.name, code: r.code, status: r.status, txns: Number(r.txns), atts: Number(r.atts) }));
  const ann = await q(`select id, title, "createdAt"::date, "isActive" from "Announcement" where "centerId"=$1 order by "createdAt" desc`, [qaeId]);
  console.log('--- announcements ---');
  for (const r of ann.rows) console.log(JSON.stringify({ id: r.id.slice(-6), title: r.title, date: r.date, active: r.isActive }));
  const teachersNoGroup = await q(`select t.id, t.name, t."isActive",
      (select count(*) from "Group" g where g."teacherId"=t.id) groups
    from "Teacher" t where t."centerId"=$1 order by t.name`, [qaeId]);
  const orphan = teachersNoGroup.rows.filter(r => Number(r.groups) === 0);
  console.log('--- teachers without groups (orphans):', orphan.length, '---');
}

console.log('=== ROOMS (QAE1) ===');
if (qaeId) {
  const rooms = await q(`select id, name, capacity, "isActive" from "Room" where "centerId"=$1 order by name`, [qaeId]);
  for (const r of rooms.rows) console.log(JSON.stringify(r));
}

await c.end();
console.log('DONE');
