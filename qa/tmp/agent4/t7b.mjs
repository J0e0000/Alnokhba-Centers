// T7b — corrected receipt-chain check + signup rate limit (valid usernames)
import { DatabaseSync } from "node:sqlite";
import { req } from "./harness.mjs";

const db = new DatabaseSync("/home/z/my-project/qa/staging.db", { readOnly: true });
const q = (sql, ...p) => db.prepare(sql).all(...p);
console.log("ReceiptCols:", q("SELECT name FROM pragma_table_info('Receipt')").map(r => r.name).join(","));
console.log("TxnCols:", q("SELECT name FROM pragma_table_info('StudentTransaction')").map(r => r.name).join(","));
// receipt chain: use whatever before/after columns exist on txn side
const has = (t, c) => q("SELECT name FROM pragma_table_info(?)").some(r => r.name === c);
try {
  const chain = q(`SELECT t.id, t.before, t.after, t.amount FROM StudentTransaction t WHERE t.receiptId IS NOT NULL`);
  const broken = chain.filter(x => (x.before ?? 0) + (x.amount ?? 0) !== (x.after ?? 0));
  console.log("CHAIN_TXN_WITH_RECEIPT:", chain.length, "BROKEN:", broken.length, JSON.stringify(broken.slice(0, 3)));
  // global ledger continuity per student: |after - before - amount| must be 0
  const all = q(`SELECT COUNT(*) n FROM StudentTransaction WHERE (before IS NULL) OR (after - before != amount)`);
  console.log("LEDGER_CONTINUITY_VIOLATIONS:", all[0]);
} catch (e) { console.log("CHAIN_ERR:", String(e).slice(0, 150)); }
// receipt numbering uniqueness per center
try {
  const dup = q(`SELECT centerId, number, COUNT(*) n FROM Receipt GROUP BY centerId, number HAVING n > 1 LIMIT 3`);
  console.log("DUP_RECEIPT_NUMBERS:", dup.length, JSON.stringify(dup));
} catch (e) { console.log("RCPT_ERR:", String(e).slice(0, 150)); }

// signup rate limit with valid usernames ([a-z0-9_.]{3,20})
const su = [];
for (let i = 0; i < 7; i++) {
  const r = await req("POST", "/api/auth", { body: { action: "signup", name: "QA ساينب " + i, username: "qa4su" + String(Date.now()).slice(-8) + i, password: "SignupQa!2026x", phone: "01000000" + String(600 + i) } });
  su.push(r.status);
  await new Promise(res => setTimeout(res, 60));
}
console.log("SIGNUP_7X_VALID:", JSON.stringify(su), "got429:", su.includes(429), "first429At:", su.indexOf(429) + 1);
