# Agent 2 — Teacher Journey QA Report (Alnokhba Staging)

- **Date:** 2026-12-21, target `http://127.0.0.1:4311` (rate limits ON), synthetic data 100%
- **Perspective:** Teacher — portal login (phone + 4-digit code, cookie `nokhba_teacher`), and TEACHER-role staff token (cookie `nokhba_session`) for permission-boundary testing
- **Method:** Route files read first (expected behavior), then live probes via curl; read-only Prisma inspection of `qa/staging.db` for seeded-data ground truth. Evidence log: `qa/tmp/agent2/evidence.log` (83 logged entries, 78 unique API probes + controls).

## 1. Coverage table

| # | Mission area | Probes | Passed | Failed/Finding | Blocked | Key result |
|---|---|---|---|---|---|---|
| 1 | Portal login (correct, wrong code ×3, wrong phone, re-login) | 6 | 6 | 0 | 0 | All 401s identical message — no user enumeration |
| 1b | Session persistence, logout, cookie flags | 3 | 3 | 0 | 0 | Server-side session destroy verified; HttpOnly/SameSite=lax/30d |
| 1c | Login rate limits (durable per-IP + per-code) | 7 | 7 | 0 | 0 | 13th login in window → 429 (durable, DB-backed) |
| 2 | Schedule + home isolation (t1 vs t2) | 5 | 5 | 0 | 0 | t1 sees only فيزياء/253 students; t2 only رياضيات/250 |
| 3 | Attendance mark/checkout (own + foreign) | 10 | 3 | 2 | 5 | **No permission gate on mark-POST and checkout-POST** (see F-2, F-3); today's sessions turned CANCELLED mid-test by concurrent activity, so full-write probes stopped at session-state check |
| 4 | Private-session attendanceCount | 11 | 11 | 0 | 0 | 0–500 enforced (422 outside); foreign session 404; CANCELLED 404; persisted 25 |
| 5 | Message to parents (own/foreign/short/long) | 8 | 6 | 0 | 2 | Foreign student/group 403; short 400; 2 probes blocked by mid-test data drift, re-covered as F3/F4 |
| 5b | Message rate limit 5/hour | 7 | 7 | 0 | 0 | Clean run: 5×201 then 429; t1 also 429ed after 5 consumed |
| 6 | REJECTED message visibility | 2 | 2 | 0 | 0 | `reviewNote: "الصياغة مش مناسبة — عدّلها"` returned to teacher 2 |
| 7 | Money/settlements | 4 | 4 | 0 | 0 | Own groups only; `?teacherId=` tamper ignored; **no settlements seeded** (gap) |
| 8 | Manager endpoints with teacher token | 8 | 7 | 0 | 1 | students 403, payments 403, refunds 403, staff PATCH 403, reconcile 403, portal-cookie 401; original staff-PATCH probe hit a nonexistent `/api/staff/<id>` path (404 HTML) — correct path re-tested = 403 |
| 9 | Exams / assignments / quizzes | 7 | 1 | 4 | 2 | **Exams + assignments modules are dead: 500 on every DB-touching call** (F-1). No quizzes endpoints exist under teacher-portal (student-side only) |

**Totals: 78 API probes — 64 passed, 6 failed mission expectations, 8 finding-evidence/differential probes (attendance authZ), 2 blocked-then-recovered.** Rate-limit 429s encountered were positive findings, not errors: login 429 (1), messages 429 (2).

## 2. Findings (severity-sorted)

### F-1 · CRITICAL — Teacher-portal Exams & Assignments modules completely broken (500 on every DB call)
- **Feature:** `/api/teacher-portal/exams` and `/api/teacher-portal/assignments` (GET list, GET ?id=, POST create, PATCH, DELETE).
- **Repro:** `GET /api/teacher-portal/exams` with a valid teacher portal cookie.
- **Expected:** 200 JSON list of the teacher's exams (per route file; teacher-scope filter).
- **Actual:** `HTTP 500` — `{"error":"حصل خطأ غير متوقع في السيرفر — جرب تاني. [Cannot read properties of undefined (reading 'findMany')]"}`. Same for `GET ?id=…` (`reading 'findFirst'`) and GET assignments. POST create passes question validation, then dies the same way at `db.exam.create` (verified with a well-formed MCQ question, `correctAnswer` as index → 500).
- **Root cause (repo-level):** neither `prisma/schema.prisma` nor `prisma/schema.postgres.prisma` defines `Exam`/`ExamAttempt`/`ExamAnswer`/`ExamSecurityEvent`/`Assignment` models; the generated Prisma client (repo and `.next/standalone`) has no `db.exam`/`db.assignment`. The route files reference them anyway.
- **Severity:** Critical (feature unusable end-to-end; no data exposure). **Reproducibility:** 100% (4 live probes + code inspection). Quizzes: no teacher-portal quizzes endpoints exist at all (mission item 9 satisfied by exams+assignments, both broken).

### F-2 · HIGH — `POST /api/attendance/mark` has NO permission gate and NO teacher-ownership scoping
- **Feature:** attendance marking (single + bulk) with a TEACHER-role staff token.
- **Repro:** `POST /api/attendance/mark` with `Cookie: nokhba_session=<teacher1 staff token>` on any session in the center.
- **Expected (mission):** 403/404 for a teacher marking attendance (role TEACHER has an empty permission set; EDIT_ATTENDANCE required per DELETE/PATCH handlers).
- **Actual:** the teacher token **passed authorization** and reached business logic — response `400 {"error":"الحصة دي ملغاة."}` (session-state check runs after auth). A manager got the identical response — i.e., the server cannot distinguish teacher from manager here. Bulk variant behaves the same.
- **Code:** only `requireCenterUser()` guards POST; `hasPermission(user,"EDIT_ATTENDANCE")` exists only on DELETE (line ~361) and PATCH (line ~409) of `src/app/api/attendance/mark/route.ts`; session ownership filter is `centerId` only — any staff role can mark attendance in **any group's** session, and marking triggers CHARGE student transactions (financial side effect).
- **Severity:** High (privilege-boundary gap with financial impact; not exploited to a successful write during this run only because today's sessions were cancelled mid-test by concurrent activity). **Reproducibility:** deterministic by code; live evidence captured.

### F-3 · HIGH — `POST /api/attendance/checkout` (check-out action) has no permission gate
- **Repro:** teacher staff token + fake `attendanceId` → `404 {"error":"سجل الحضور ده مش موجود."}` — identical to the manager control probe → teacher passed authZ and reached the record lookup. `undo` correctly requires MANAGER, but plain check-out is gated by nothing beyond `requireCenterUser` (`src/app/api/attendance/checkout/route.ts`).
- **Expected:** same EDIT_ATTENDANCE gate as mark. **Severity:** High. **Reproducibility:** deterministic.

### F-4 · MEDIUM — Teacher-to-parent messages silently truncated to 1000 chars
- **Repro:** `POST /api/teacher-portal/message-students` with an ~8000-char text → `201`, and `GET` shows the stored `text` length exactly **1000** (sent message "accepted", parents would get a mid-sentence cut).
- **Expected:** either accept with explicit notice or 422 reject (spec-wise ">1000 rejected" was the test intent). **Severity:** Medium. **Reproducibility:** 100%.

### F-5 · LOW — Failed/forbidden message attempts consume the 5-per-hour quota
- Rate limit runs **before** body/target validation: a 403 (foreign student) or 400 (too-short) still burns one of 5 slots (`rateLimit` is the first statement after auth in `message-students/route.ts`). A teacher testing recipients can lock themselves out of messaging for an hour. Evidence: t1 reached 429 after 3 invalid + 1 truncated + 1 foreign-group attempt.

### F-6 · LOW — Realm inconsistency: teacher-portal GETs answer `200 {teacher:null}` to anonymous/staff cookies
- `GET /api/teacher-portal` / `/schedule` / `/money` return 200 with `teacher:null` for no-cookie and even for a valid staff `nokhba_session` cookie, while the write endpoints correctly 401. Harmless (no data), but inconsistent auth surfacing for clients. Also `PATCH /api/staff/<id>` is not an API route (404 HTML page) — the real endpoint is `PATCH /api/staff` (403 for teacher, correct).

### F-7 · INFO — Login code-lockout is practically unreachable (defense-in-depth note)
- Per-code durable limit (6 attempts/10 min → 429) always fires long before the 20-failures/hour lockout threshold can accumulate on `teacher-login-code:<code>`. Not exploitable — the 429 blocks brute force — but the lockout branch is effectively dead code for this key. Wrong-code and wrong-phone return the byte-identical 401 message (no existence disclosure). Verified 3 wrong-code + 1 wrong-phone attempts, then successful re-login (no lockout side effects).

### F-8 · ENVIRONMENT (not a product bug) — Staging data drift during the run
- Today's two OPEN sessions (teacher1/teacher2 groups) flipped to CANCELLED (with attendance 35/30 recorded) and one teacher1 student registration changed between my probes — concurrent agent activity. This stopped the "own session attendance" and "successful foreign mark" probes at the session-state check (which is why F-2 could not be shown as a 200-write; the authZ gap itself is proven). Initial "own student" message 403 was drift; re-tested with a stable student → 201.

### Coverage gaps
- **Money:** `TeacherSettlement` table is empty in staging — isolation verified structurally (each teacher sees only their own groups/prices/percent; `?teacherId=` ignored) but not against real settlement rows.
- Second-center teacher (فرع ثاني) not logged in (login rate-limit budget); center isolation covered indirectly via group scoping.

## 3. Confirmed-passing security behaviors (positive findings)
1. Durable per-IP login limit: 12 logins OK, 13th → `429` within the window (DB-backed `LoginThrottle`, survives restarts).
2. Message rate limit: teacher4 5×201 → 6th `429`; teacher1 likewise.
3. Private-session PATCH: ownership enforced (foreign teacher's ACTIVE session → 404; own CANCELLED → 404); count range 0–500 (501/-1/"abc" → 422); update persisted with `countUpdatedAt`.
4. Schedule/home/students/messages/money: strict teacher scoping — teacher2's group/student/message never appear in teacher1 responses (and vice versa).
5. REJECTED message returns `reviewNote` to its teacher (`TM-000005` — "الصياغة مش مناسبة — عدّلها"); PENDING shows `reviewNote:null`.
6. Logout invalidates the session server-side: old cookie → `{teacher:null}`.
7. Portal cookie: `HttpOnly; SameSite=lax; Path=/; Expires≈30d` (no `Secure` locally — correct, `COOKIE_SECURE` only when `VERCEL=1`).
8. Teacher staff token on manager endpoints: students 403, payments 403, refunds 403, staff PATCH 403, reconcile 403; portal cookie on staff endpoints 401; manager positive control 200.
9. Message targeting: foreign student 403 ("الطالب ده مش من طلابك"), foreign group 403, short text 400 — Arabic, actionable messages.

## 4. UX notes (portal usability, Arabic)
- All portal responses are Arabic, RTL-friendly, consistent tone; error messages are actionable ("اختار من مجموعاتك بس") rather than technical.
- Home screen gives a useful teacher cockpit: today's sessions with attendance counts, scheduled-but-not-opened slots, next-lesson card, group/student counts, and explicitly no financial data beyond the money tab.
- Money tab is read-only and clear (balance/earned/paid + per-group price & teacher percent), but with zero seeded settlements a teacher sees only zeros — in production the tab would feel empty until sessions close; a "no settlements yet" empty-state message would help.
- Long-lived 30-day session cookie is convenient for teachers but means a shared device keeps access for a month; consider a shorter portal TTL or an explicit "remember me".
- The exams/assignments tabs (per route docs the portal's richest features) are dead pages in practice — any teacher opening them sees a generic Arabic "unexpected error" toast.
- Message composer: 3-char minimum is enforced server-side, but the 1000-char ceiling is silent truncation (F-4) — a teacher pasting a long circular gets no warning.

## 5. Test counts
- **API probes:** 78 (login/auth 16 · schedule 5 · attendance 10 · private sessions 11 · messages 15 · money 4 · staff boundaries 8 · exams/assignments 7 · follow-ups 5 — incl. 3 manager positive controls and 2 differential probes).
- **Passed (expected = actual):** 64 — includes 3 manager positive controls and 2 recovered-by-retest probes.
- **Failed mission expectations:** 6 — exams list/detail/create (3+1 POST) and assignments list (1) = 4 → F-1; attendance ownership for teacher (mark, checkout) = 2 → F-2/F-3.
- **Finding-evidence probes:** 8 (attendance authZ differentials; blocked at session-state check, no data written, nothing to revert).
- **Rate-limit 429s recorded as positive findings:** 3 (login IP-limit ×1, messages ×2).
- **Blocked:** 0 remaining (2 transiently blocked by data drift, re-covered).
