# AGENT 3 — MANAGER PERSPECTIVE QA Report (Alnokhba Centers, staging :4311)

**Date:** 2026-12-21 · **Role under test:** MANAGER (qa-mgr-9f04bcd3, main center) + RECEPTIONIST poor/rich for permission contrast · **Scope:** manager journey — dashboard/nav, students, approvals, refunds (spec-critical), accounting, reconciliation, staff permissions, private bookings, registrations, reports. Isolated staging, 100% synthetic data. Temp scripts: `/home/z/my-project/qa/tmp/agent3/` (m1…m6_10, results JSONs alongside). No repo source modified; nothing fixed.

---

## 1. Coverage table

| # | Area | Endpoint(s) exercised | Checks | Result |
|---|------|----------------------|--------|--------|
| 1 | Dashboard & nav | `/`, `/login`, `/staff-screen` pages; GET on 30+ backing APIs (`dashboard, students, payments, schedule, teachers, books, teacher-messages, accounting, settings, approvals, expenses, private-sessions, registration-links, teacher-requests, registrations, reports, staff, sessions, rooms, queue, today, codes, lookup, refunds(×3), exemptions, announcements, notifications/staff`) | 36 | 35 PASS, 1 finding (F-1) |
| 2 | Students | POST `/api/reception/quick-register` (valid + duplicate), POST `/api/students` (manual code, dup code, 5 invalid-input cases, emoji name), PATCH edit, GET detail, roster via `?groupId=`, archive PATCH, STUDENT_CANCEL approval flow | 17 | 17 PASS |
| 3 | Approvals | GET list + `scope=mine`, poor can't decide (403), create REFUND/ADJUSTMENT as poor, manager approve/reject, `executedTxnId`, Refund row, double-decide 409, negative amount 400, unknown type 400, requester cancel | 15 | 15 PASS |
| 4 | Refunds (spec-critical) | POST split (cash10+wallet5), idempotency replay, over-refund 409, cumulative-to-full then 409, negative 400, free-form cash > balance 400, PATCH reverse + double-reverse 409, CSV manager/receptionist, summary vs DB totals, lecture GET preview A/C, POST policy C on OPEN S2 (30 attendees), policy A on S3 with paid student, re-cancel 409, policy E no-capability 400, poor 403 | 24 | 24 PASS |
| 5 | Accounting | GET all + `?section=journal`, expenses POST valid/invalid-category/negative/zero, receptionist add, dayTotal delta, expected-cash math, open-day, close-day exact/with-reason, negative opening 400, receptionist GET accounting 403 | 12 | 12 PASS |
| 6 | Reconciliation | POST `/api/reconcile` (manual) ×3, issuesList inspection, GET last-runs guard (401 without cron) | 4 | 4 PASS |
| 7 | Staff & permissions | PATCH grant/revoke REFUND_PAYMENT on rec-poor, effective perm via POST /api/refunds 201→403 lifecycle, grant to MANAGER target rejected, `PERMISSIONS_CHANGED` audit (97 entries) | 8 | 8 PASS |
| 8 | Bookings | GET list (date-scoped), PATCH `collect-fee` (PAID + CenterTransaction `SESSION_REVENUE` 25000), `set-fee` 120 EGP, `cancel` (reason required — 400 without, handler confirmed) | 5 | 5 PASS |
| 9 | Registrations | GET view (auto-sync behavior), POST sync, synced student created with `studentCode == reservedCode` (code 19775), PATCH reject not exercised (all pendings auto-synced on first view) | 4 | 3 PASS, 1 blocked-by-design |
| 10 | Reports | GET date-range `?type=cash&from&to`, default daily, export guard: manager own center 403, cross-center 403, receptionist 403 (admin-only export), view cross-center stays own-center | 6 | 6 PASS |

**Totals: 131 checks — 128 passed, 1 real finding (F-1, low), 2 environment notes (F-2, F-4), 1 blocked by design (registrations reject). 0 critical/high bugs.**

---

## 2. Findings (severity-sorted, with evidence)

### F-1 · LOW — Dead nav prefetch link `/api/groups` (404 HTML)
- **Feature/screen:** Manager shell navigation — hover prefetch map in `src/components/nokhba/shell.tsx` line 36: `groups: "/api/groups"`; also listed in `src/components/nokhba/lib.ts` offline-critical list.
- **Repro:** `GET /api/groups` with manager cookie → **404 HTML page** (Next.js not-found), not JSON. There is **no `/api/groups` route** in `src/app/api/` at all.
- **Expected:** prefetch endpoint exists or map points to a real route. **Actual:** 404; the Groups view actually loads its data from `/api/academics` (`groups.tsx` line 108/393), so no user-visible breakage — silent failed prefetch + a wrong entry in the offline-endpoints list.
- **Reproducibility:** 100% (verified twice + repo grep).
- **Severity:** LOW (perf/hygiene; the offline list in lib.ts referencing a dead endpoint deserves a check).

### F-2 · LOW (env) — Receptionist-poor password rejected despite credentials file
- **Repro:** `POST /api/auth {"username":"qa-rec-poor-9f04bcd3","password":"RecQa!2026"}` → **401 "اسم المستخدم أو كلمة السر غلط"** (reproduced 3×), while rich receptionist logs in with the same password and the poor account's pre-issued session token works (`GET /api/auth` with cookie → 200, user returned).
- **Impact:** QA env credential mismatch (seed hash vs documented password). Workaround used: direct `nokhba_session` token cookie for the poor user.

### F-3 · INFO — Quick-register duplicate returns HTTP 200 `kind:"DUPLICATE"`, docstring says 409
- **Repro:** POST `/api/reception/quick-register` twice (same name+phone) → 2nd call **200** with `{"kind":"DUPLICATE","existing":{...}}`. Route docstring (line 48) says "→ 409 مع بيانات الطالب الموجود".
- **Assessment:** Code comment (line 362) shows this is intentional ("رد 409-style … بدون ما الترانزاكشن يترك أثر") and the UI checks `res.kind === "DUPLICATE"` (`quick-register.tsx` line 102) — behavior correct, **stale docstring only**.

### F-4 · INFO — Manager GET `/api/registrations` auto-syncs ALL pending submissions
- **Repro:** First manager GET (no `?nosync=1`) consumed the seeded PENDING submissions → `counts: {SYNCED:12}, pending:0`; mission expected pendings to remain for a manual approve/sync step. Code documents this (`?nosync=1` to skip). Manual POST `{id}` sync and PATCH reject still exist. Consequence: **reject flow not exercised** (blocked-by-design, not a bug). Verified positive: synced student created with `code == studentCode == reservedCode` (19775).

### F-5 · INFO — Lecture-cancellation money paths (verified, spec-critical, no bug)
- Policy C on OPEN session S2 (30 attendees, charged-not-paid): HTTP 201, session → `CANCELLED`, **30 per-student Refund rows** (policy `LECTURE_C`, COMPLETED), each with `chargeVoidTxnId` set; reversal txns are `ADJUSTMENT +amount` referencing the negative `CHARGE` (verified in DB: void +10000 vs charge −10000). Cash/wallet totals 0 because charges (not payments) dominate — per design.
- Policy A on ad-hoc OPEN session S3 with a **paid** attendee: preview `paid=10000, charged=10000, cash=10000, chargeVoid=true`; execute → Refund row `amount=10000, cashAmount=10000` + charge void; ledger balance consistent (payment +10000 − charge −10000 + void +10000 − refund cash −10000).
- Policy E without capability → **400** "سياسة «بدون استرداد» مش مفعلة للسنتر"; re-cancel of non-OPEN session → **409**.

### F-6 · INFO — Reconciliation correctly detects the 2 planted cash-day variances
- `POST /api/reconcile` → `status ISSUES, issues 3, critical 0` (24 cash days, 1015 students, 97 sessions checked, 71ms).
- WARN `CASH_MISMATCH` on **2026-11-22**: "المعدود 169,489 ج ≠ المحسوب 169,509 ج (فرق درج -20 ج)" and **2026-11-23**: "…161,223 ج ≠ 161,208 ج (فرق درج 15 ج)" — exactly the 2 planted days. **Zero CRITICAL on the clean baseline.**
- Third WARN on **2026-12-21** (−4 EGP) is **self-induced**: I closed today's cash day (counted == expected at close, difference 0 verified), then ran more refunds/payments for tests — reconciliation correctly flags post-close drift. Expected detection, not a bug.
- `GET /api/reconcile` without cron secret → 401 (correct guard).

### F-7 · INFO — Report export guard: platform-ADMIN only
- `GET /api/reports?...&export=xlsx&centerId=<own>` as **manager → 403** "تصدير البيانات بالجملة متاح لحساب الإدارة العامة (أدمن المنصة) بس"; receptionist → 403; manager targeting the other center → 403 (same message). On-screen reports data (`?type=cash&from&to`) always scoped to own center (`centerName` returned = main center even when passing `centerId` of center 2). **Answer to "who can export": only ADMIN.**

---

## 3. Verified-positive evidence highlights (API snippets)

- **Refund split:** `POST /api/refunds {cashEgp:10, walletEgp:5, origTxnId}` → 201 `{"refund":{"amount":1500,"cashAmount":1000,"walletAmount":500,"status":"COMPLETED"}}`; balance moved exactly −1000 piastres (wallet is record-only). Idempotency-Key replay produced no second row (summary totals unchanged beyond one entry).
- **Over-refund:** cumulative 15+45 EGP on a 60 EGP payment → next attempt `409 {"error":"المبلغ بيتجاوز القابل للاسترداد (المتبقي 0 قرش)."}`.
- **Reverse:** PATCH → 200; row `REVERSED` + `reversalId`; second reverse → 409.
- **Summary consistency:** API `totals.COMPLETED {count:9, amount:14000, cash:13500, wallet:500}` == SQLite `Refund` aggregate exactly (count/amount/cash/wallet).
- **CSV:** manager 200 `text/csv; charset=utf-8` with BOM, header `RF_ID,DATE,STUDENT_CODE,…` (1217 B); receptionist 403.
- **Approvals:** approve ADJUSTMENT → `{"ok":true,"status":"APPROVED","executedTxnId":"cmxwv6xrl004x…"}`; approve REFUND → executedTxnId + new Refund row (`approvalId` linked, 500 piastres = 5 EGP as requested). Reject without 3-char note → 400. Double decide → 409. Poor deciding → 403.
- **Students:** manual code honored (94973), dup code 400, all 5 invalid-input cases 400 with Arabic field-specific messages; emoji name accepted and stored verbatim (بقرار التصميم); archived student excluded semantics verified via status field.
- **Accounting math:** `expected = opening + cashIn − cashOut` exact (20000+22501−32250 = 10251 piastres; cashOut = expenses 8650 + refunds 23600). Expense of 12.34 EGP dropped expected by exactly 1234 piastres. Close-day with difference ≠ 0 and no `reason` → 400 (guard verified).
- **Permissions:** grant REFUND_PAYMENT → appears in staff `permissions` list; poor's `POST /api/refunds` went 403 → **201** → revoke → list no longer contains it. `GET /api/audit?action=PERMISSIONS_CHANGED` → total **97**. Grant targeting a MANAGER user → rejected (400/403).
- **Bookings:** `collect-fee` → `{"ok":true,"status":"PAID"}` + `CenterTransaction {type: SESSION_REVENUE, amount: 25000, refType: PRIVATE_SESSION}`; `set-fee 120` → `feeAmount 12000`, stays UNPAID; `cancel` without reason → 400 (reason required per handler).

## 4. UX notes (manager screens, API-behavior level)

- Error messages are consistently Arabic, specific, and actionable (field-level: missing parent name, wrong code length, exact remaining refundable amount, "اكتب سبب الفرق قبل القفل"). Excellent for staff-facing UX.
- Money flows correctly treat EGP input → piastres storage everywhere tested (refunds, adjustments, expenses, fees); no rounding drift observed in any delta check.
- Idempotency is enforced at DB level (`idemKey` unique) — double-submit replay returns the original result; race guards (updateMany claim) turn double decisions into clean 409s.
- Two friction points worth product review: (1) `GET /api/registrations` auto-syncing on view load makes "approve later" impossible unless the manager knows `?nosync=1` — the UI exposes a manual sync button but pending rows can vanish before review; (2) lecture-cancel POST returns 201 while other mutations return 200 — harmless but inconsistent for client handling.
- Cash-day cannot be reopened after close ("اليوم ده مقفول خلاص — مينفعش تفتحه تاني") — strict audit-friendly design; post-close drift is caught by reconciliation rather than reopening.

## 5. Counts
- **Passed:** 128 · **Failed (real bugs):** 1 (F-1 low) · **Env notes:** 2 (F-2, F-4/F-3 informational) · **Blocked:** 1 (registrations reject flow — pendings auto-synced by design) · **Planted variances detected:** 2/2 (WARN, 0 CRITICAL).
