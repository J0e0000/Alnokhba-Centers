// T7 — Data integrity (READ-ONLY SQL) + T8 reconcile issue dump
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";

const db = new DatabaseSync("/home/z/my-project/qa/staging.db", { readOnly: true });
const out = {};
const q = (sql, ...p) => db.prepare(sql).all(...p);

// 0) schema helpers
out.studentCols = q("SELECT name FROM pragma_table_info('Student')").map(r => r.name).join(",");
out.receiptCols = q("SELECT name FROM pragma_table_info('Receipt')").map(r => r.name).join(",");
out.txnCols = q("SELECT name FROM pragma_table_info('StudentTransaction')").map(r => r.name).join(",");

// 1) balance vs SUM(amount) for 20 sampled students (balance computed from ledger)
try {
  const stored = q("SELECT id, name, balance FROM Student LIMIT 5"); // probe if balance column exists
  out.hasBalanceColumn = stored.length > 0 && "balance" in stored[0];
} catch { out.hasBalanceColumn = false; }
const sampled = q("SELECT id FROM Student WHERE centerId='cmxwusxme0000vlkhfzvjspcy' ORDER BY id LIMIT 20").map(r => r.id);
const sums = q(`SELECT studentId, SUM(amount) s, COUNT(*) n FROM StudentTransaction WHERE studentId IN (${sampled.map(() => "?").join(",")}) GROUP BY studentId`, ...sampled);
out.sampledStudents = 20;
out.studentsWithTxns = sums.length;
// no stored balance column → balance is derived; instead verify ledger-only invariant below

// 2) receipt chain: before + amount = after for ALL receipts (joined to txns)
try {
  const chain = q(`SELECT r.id, r.before, r.after, t.amount FROM Receipt r JOIN StudentTransaction t ON t.receiptId = r.id WHERE t.centerId='cmxwusxme0000vlkhfzvjspcy'`);
  const broken = chain.filter(x => (x.before ?? 0) + (x.amount ?? 0) !== (x.after ?? 0));
  out.receiptChainChecked = chain.length;
  out.receiptChainBroken = broken.length;
  out.receiptChainBrokenSample = broken.slice(0, 3);
} catch (e) { out.receiptChainErr = String(e).slice(0, 120); }

// 3) orphan studentTransaction.sessionId
const orphan = q(`SELECT COUNT(*) n FROM StudentTransaction t LEFT JOIN SessionInstance s ON s.id = t.sessionId WHERE t.sessionId IS NOT NULL AND s.id IS NULL`);
out.orphanSessionTxns = orphan[0].n;

// 4) duplicate attendance (sessionId+studentId)
try {
  const dup = q(`SELECT sessionId, studentId, COUNT(*) n FROM Attendance WHERE sessionId IS NOT NULL AND studentId IS NOT NULL GROUP BY sessionId, studentId HAVING n > 1 LIMIT 5`);
  out.duplicateAttendanceGroups = dup.length;
  out.duplicateAttendanceSample = dup;
} catch (e) { out.dupAttErr = String(e).slice(0, 120); }

// 5) refunds: cashTxnId rows exist and are negative
try {
  const rr = q(`SELECT id, amount, cashAmount, walletAmount, status, cashTxnId FROM Refund`);
  const withCash = rr.filter(r => r.cashTxnId);
  const missing = withCash.filter(r => { try { return q("SELECT COUNT(*) n FROM StudentTransaction WHERE id = ?", r.cashTxnId)[0].n === 0; } catch { return -1; } });
  const notNeg = withCash.filter(r => { const t = q("SELECT amount FROM StudentTransaction WHERE id = ?", r.cashTxnId)[0]; return t && t.amount >= 0; });
  out.refundsTotal = rr.length;
  out.refundsWithCashTxn = withCash.length;
  out.refundCashTxnMissing = missing.length;
  out.refundCashTxnNotNegative = notNeg.length;
  out.refundStatusCounts = rr.reduce((a, r) => { a[r.status] = (a[r.status] || 0) + 1; return a; }, {});
} catch (e) { out.refundErr = String(e).slice(0, 120); }

// 6) payments idemKey duplicates
try {
  const d = q(`SELECT idemKey, COUNT(*) n FROM StudentTransaction WHERE idemKey IS NOT NULL GROUP BY idemKey HAVING n > 1 LIMIT 5`);
  out.duplicateTxnIdemKeys = d.length;
} catch (e) { out.idemErr = String(e).slice(0, 120); }
try {
  const d = q(`SELECT idemKey, COUNT(*) n FROM Refund WHERE idemKey IS NOT NULL GROUP BY idemKey HAVING n > 1 LIMIT 5`);
  out.duplicateRefundIdemKeys = d.length;
} catch {}

// 7) refund over-refund check: SUM(refunds) per origTxn > txn amount
try {
  const ov = q(`SELECT r.origTxnId, t.amount amt, SUM(r.amount) refunded FROM Refund r JOIN StudentTransaction t ON t.id = r.origTxnId WHERE r.status='COMPLETED' AND r.origTxnId IS NOT NULL GROUP BY r.origTxnId HAVING refunded > ABS(amt) LIMIT 5`);
  out.overRefundedOrigTxns = ov.length;
} catch (e) { out.overErr = String(e).slice(0, 100); }

// 8) T8: reconciliation issues from latest run (evidence of planted WARNs)
try {
  out.lastRuns = q(`SELECT id, status, createdAt, criticalCount, warnCount, infoCount FROM ReconciliationRun WHERE centerId='cmxwusxme0000vlkhfzvjspcy' ORDER BY createdAt DESC LIMIT 3`);
} catch {
  out.lastRunsCols = q("SELECT name FROM pragma_table_info('ReconciliationRun')").map(r => r.name).join(",");
  out.lastRuns = q(`SELECT * FROM ReconciliationRun WHERE centerId='cmxwusxme0000vlkhfzvjspcy' ORDER BY createdAt DESC LIMIT 2`);
}
try {
  out.issues = q(`SELECT kind, severity, COUNT(*) n FROM ReconciliationIssue WHERE centerId='cmxwusxme0000vlkhfzvjspcy' GROUP BY kind, severity`);
  out.issuesSample = q(`SELECT kind, severity, entity, entityId, label FROM ReconciliationIssue WHERE centerId='cmxwusxme0000vlkhfzvjspcy' ORDER BY createdAt DESC LIMIT 8`);
} catch (e) { out.issuesErr = String(e).slice(0, 120); }

// 9) cash days (planted variance evidence)
try {
  out.cashDays = q(`SELECT date, opened, counted FROM CashDay WHERE centerId='cmxwusxme0000vlkhfzvjspcy' ORDER BY date DESC LIMIT 5`);
} catch (e) {
  out.cashDayCols = q("SELECT name FROM pragma_table_info('CashDay')").map(r => r.name).join(",");
}

// 10) XSS student stored raw (evidence)
try {
  out.xssStudent = q(`SELECT id, name, substr(notes,1,60) notes FROM Student WHERE id = 'cmxwvdair00lwvlwof8pv3l3r'`);
  out.xssReasonLen = q(`SELECT MAX(LENGTH(reason)) mx FROM Refund WHERE reason LIKE '%XXXX%'`)[0];
} catch {}

// 11) ledger totals sanity: negative payments? zero-amount payments?
try {
  out.negPayments = q(`SELECT COUNT(*) n FROM StudentTransaction WHERE type='PAYMENT' AND amount <= 0`)[0].n;
  out.types = q(`SELECT type, COUNT(*) n, MIN(amount) mn, MAX(amount) mx FROM StudentTransaction GROUP BY type`);
} catch {}

fs.writeFileSync("/home/z/my-project/qa/tmp/agent4/t7-integrity.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 1).slice(0, 3500));
console.log("DONE_T7");
