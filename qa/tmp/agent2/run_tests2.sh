#!/usr/bin/env bash
# Agent 2 — part 2: messages, money, staff boundaries, exams/assignments
set -u
BASE="http://127.0.0.1:4311"
LOG=/home/z/my-project/qa/tmp/agent2/evidence.log
JAR=/home/z/my-project/qa/tmp/agent2/jars

STAFF_T1="5e371081c7ec41680029763c122d249d0a843d8277c4e2cf"
STAFF_T2="6fc1a821b80c66aaa031e7ad355a7a9629c730214b7054e8"
STAFF_MGR="abdcc18cc4782797bb8095b5a5e9714ce804895d50daa742"

GRP_T1="cmxwusxuy0024vlkhbg1l3ghi"
GRP_T2="cmxwusxuy0026vlkh6n9schhp"
GRP_T4="cmxwusxv0002avlkhgttcl3m9"
SES_T2_TODAY="cmxwusxzg01yavlkh0vcbdwv9"
STAFF_USER_T2_ID="cmxwusxt1000yvlkhu632sngu"

n=1000
sec() { echo "" >> "$LOG"; echo "############ $* ############" >> "$LOG"; }
req() {
  local label="$1" method="$2" url="$3"; shift 3
  n=$((n+1))
  local out st body
  out=$(curl -s -X "$method" -o /tmp/a2_body.json -w "%{http_code}" "$@" "$url" 2>>"$LOG")
  st=$out
  body=$(head -c 700 /tmp/a2_body.json | tr '\n' ' ')
  echo "[$n] $label -> HTTP $st" >> "$LOG"
  echo "    BODY: $body" >> "$LOG"
  echo "$st"
}
jsonget() { jq -r "$1" /tmp/a2_body.json 2>/dev/null; }
big() { python3 -c "print('مراجعة الواجب المنزلي للطلاب وشرح الفكرة الأساسية في الحصة القادمة مع التركيز على المسائل الصعبة في الفصل الخامس والتذكير بالامتحان الشهري المقبل للطلاب جميعا بدون استثناء مع مراجعة أسئلة السنوات السابقة كاملة وتحضير الملزمة الجديدة من الإدارة. '*40)"; }

sec "S5 MESSAGES (continued)"
# extract own student (t1) and foreign student (t2 group only)
OWN_SID=$(jq -r '[.groups[].students[]][0].id' /tmp/a2_students_t1.json)
OWN_SNAME=$(jq -r '[.groups[].students[]][0].name' /tmp/a2_students_t1.json)
T1_IDS=$(jq -r '[.groups[].students[].id] | join(",")' /tmp/a2_students_t1.json)
FRN_SID=$(jq -r --arg t1ids "$T1_IDS" '[.groups[].students[] | select(.id as $i | $t1ids | split(",") | index($i) | not)][0].id' /tmp/a2_students_t2.json)
FRN_SNAME=$(jq -r --arg t1ids "$T1_IDS" '[.groups[].students[] | select(.id as $i | $t1ids | split(",") | index($i) | not)][0].name' /tmp/a2_students_t2.json)
echo "[S5] OWN_SID=$OWN_SID ($OWN_SNAME) FRN_SID=$FRN_SID ($FRN_SNAME)" >> "$LOG"

# S3x: REAL foreign-student mark by teacher1 staff token on teacher2's session — the decisive probe.
# Expected (per spec): 403/404. If 200 → privilege-escalation + financial side-effect bug.
# Immediately reverted with manager DELETE (reverses charge) if it succeeded.
S3X=$(req "S3x POST mark (t1 STAFF token, FOREIGN t2 session, REAL t2-group student)" POST "$BASE/api/attendance/mark" \
  -H 'Content-Type: application/json' -H "Cookie: nokhba_session=$STAFF_T1" \
  -d "{\"sessionId\":\"$SES_T2_TODAY\",\"studentId\":\"$FRN_SID\",\"status\":\"PRESENT\"}")
echo "S3X_STATUS=$S3X FRN_SID=$FRN_SID" >> "$LOG"
if [ "$S3X" = "200" ]; then
  ATTID=$(jsonget '.attendanceId')
  echo "S3X SUCCESS — attendanceId=$ATTID — reverting via manager DELETE" >> "$LOG"
  req "S3x-revert DELETE mark by MANAGER (reverse charge)" DELETE "$BASE/api/attendance/mark?attendanceId=$ATTID" \
    -H "Cookie: nokhba_session=$STAFF_MGR"
else
  echo "S3X did not succeed (status $S3X) — nothing to revert" >> "$LOG"
fi


req "S5c POST msg own student (expect 201 PENDING)" POST "$BASE/api/teacher-portal/message-students" -b "$JAR/t1.jar" \
  -H 'Content-Type: application/json' \
  -d "{\"targetType\":\"student\",\"studentId\":\"$OWN_SID\",\"text\":\"تذكير QA: امتحان الفيزياء غدًا الساعة العاشرة صباحًا في القاعة الرئيسية\"}"
req "S5d POST msg FOREIGN student (expect 403)" POST "$BASE/api/teacher-portal/message-students" -b "$JAR/t1.jar" \
  -H 'Content-Type: application/json' \
  -d "{\"targetType\":\"student\",\"studentId\":\"$FRN_SID\",\"text\":\"رسالة لطالب ليس من طلابي\"}"
req "S5e POST msg too-short text (2 chars, expect 400)" POST "$BASE/api/teacher-portal/message-students" -b "$JAR/t1.jar" \
  -H 'Content-Type: application/json' \
  -d "{\"targetType\":\"student\",\"studentId\":\"$OWN_SID\",\"text\":\"ab\"}"
LONG=$(big)
req "S5f POST msg 1001+ chars (server slices to 1000)" POST "$BASE/api/teacher-portal/message-students" -b "$JAR/t1.jar" \
  -H 'Content-Type: application/json' \
  -d "{\"targetType\":\"student\",\"studentId\":\"$OWN_SID\",\"text\":\"$LONG\"}"
req "S5g POST msg FOREIGN group (expect 403)" POST "$BASE/api/teacher-portal/message-students" -b "$JAR/t1.jar" \
  -H 'Content-Type: application/json' \
  -d "{\"targetType\":\"group\",\"groupId\":\"$GRP_T2\",\"text\":\"رسالة لمجموعة ليست مجموعتي\"}"
req "S5h GET messages t1 (verify PENDING + list)" GET "$BASE/api/teacher-portal/message-students" -b "$JAR/t1.jar"
cp /tmp/a2_body.json /tmp/a2_msgs_t1.json
req "S5i t1 6th message in hour (expect 429)" POST "$BASE/api/teacher-portal/message-students" -b "$JAR/t1.jar" \
  -H 'Content-Type: application/json' \
  -d "{\"targetType\":\"group\",\"groupId\":\"$GRP_T1\",\"text\":\"محاولة سادسة بعد استهلاك الحد\"}"
req "S5j GET messages t2 (REJECTED + reviewNote)" GET "$BASE/api/teacher-portal/message-students" -b "$JAR/t2.jar"
cp /tmp/a2_body.json /tmp/a2_msgs_t2.json

sec "S5R RATE LIMIT 5/HOUR (teacher4 clean run)"
for i in 1 2 3 4 5; do
  req "S5R t4 message $i (expect 201)" POST "$BASE/api/teacher-portal/message-students" -b "$JAR/t4.jar" \
    -H 'Content-Type: application/json' \
    -d "{\"targetType\":\"group\",\"groupId\":\"$GRP_T4\",\"text\":\"اختبار معدل الإرسال رقم $i من مدرس عربي\"}"
done
req "S5R t4 message 6th (expect 429)" POST "$BASE/api/teacher-portal/message-students" -b "$JAR/t4.jar" \
  -H 'Content-Type: application/json' \
  -d "{\"targetType\":\"group\",\"groupId\":\"$GRP_T4\",\"text\":\"اختبار معدل الإرسال السادس يجب رفضه\"}"

sec "S6 MONEY"
req "S6a GET money t1" GET "$BASE/api/teacher-portal/money" -b "$JAR/t1.jar"
cp /tmp/a2_body.json /tmp/a2_money_t1.json
req "S6b GET money t2" GET "$BASE/api/teacher-portal/money" -b "$JAR/t2.jar"
cp /tmp/a2_body.json /tmp/a2_money_t2.json
req "S6c GET money t1?teacherId=t2 (tamper attempt)" GET "$BASE/api/teacher-portal/money?teacherId=cmxwusxr7000gvlkhiluxrc3h" -b "$JAR/t1.jar"
cp /tmp/a2_body.json /tmp/a2_money_tamper.json
req "S6d GET money NO cookie" GET "$BASE/api/teacher-portal/money"

sec "S7 STAFF ENDPOINT BOUNDARIES (t1 STAFF token — all must be 401/403)"
req "S7a GET /api/students (t1 staff)" GET "$BASE/api/students" -H "Cookie: nokhba_session=$STAFF_T1"
req "S7b POST /api/payments PAYMENT (t1 staff)" POST "$BASE/api/payments" \
  -H 'Content-Type: application/json' -H "Cookie: nokhba_session=$STAFF_T1" \
  -d '{"type":"PAYMENT","studentId":"cmxwusxvm002tvlkhmxc5q9mn","amount":10,"method":"CASH"}'
req "S7c POST /api/refunds (t1 staff)" POST "$BASE/api/refunds" \
  -H 'Content-Type: application/json' -H "Cookie: nokhba_session=$STAFF_T1" \
  -d '{"studentId":"cmxwusxvm002tvlkhmxc5q9mn","amount":10,"reason":"qa"}'
req "S7d PATCH /api/staff/<t2-user> (t1 staff)" PATCH "$BASE/api/staff/$STAFF_USER_T2_ID" \
  -H 'Content-Type: application/json' -H "Cookie: nokhba_session=$STAFF_T1" \
  -d '{"name":"اختبار عبث"}'
req "S7e POST /api/reconcile (t1 staff)" POST "$BASE/api/reconcile" \
  -H 'Content-Type: application/json' -H "Cookie: nokhba_session=$STAFF_T1" \
  -d '{"date":"2026-12-21"}'
req "S7f GET /api/students (t1 PORTAL cookie — different realm, expect 401)" GET "$BASE/api/students" -b "$JAR/t1.jar"
req "S7g GET /api/teacher-portal/money (t2 STAFF token — staff realm, expect 401)" GET "$BASE/api/teacher-portal/money" -H "Cookie: nokhba_session=$STAFF_T2"
req "S7h POST /api/teacher-portal/message-students (no cookie, expect 401)" POST "$BASE/api/teacher-portal/message-students" \
  -H 'Content-Type: application/json' -d '{"targetType":"group","groupId":"x","text":"بدون دخول"}'

sec "S8 EXAMS / ASSIGNMENTS"
req "S8a GET exams list t1" GET "$BASE/api/teacher-portal/exams" -b "$JAR/t1.jar"
req "S8b GET exam by fake id t1" GET "$BASE/api/teacher-portal/exams?id=fakeexam0000000000000000" -b "$JAR/t1.jar"
req "S8c POST create exam own group t1" POST "$BASE/api/teacher-portal/exams" -b "$JAR/t1.jar" \
  -H 'Content-Type: application/json' \
  -d "{\"groupId\":\"$GRP_T1\",\"title\":\"اختبار QA فيزياء\",\"startAt\":\"2026-12-22T10:00:00.000Z\",\"endAt\":\"2026-12-22T11:00:00.000Z\",\"durationMin\":60,\"publish\":false,\"questions\":[{\"text\":\"وحدة قياس القوة؟\",\"type\":\"MCQ\",\"options\":[\"نيوتن\",\"جول\",\"واط\"],\"correctAnswer\":\"نيوتن\",\"points\":5}]}"
req "S8d GET assignments list t1" GET "$BASE/api/teacher-portal/assignments" -b "$JAR/t1.jar"
req "S8e POST create assignment own group t1" POST "$BASE/api/teacher-portal/assignments" -b "$JAR/t1.jar" \
  -H 'Content-Type: application/json' \
  -d "{\"groupId\":\"$GRP_T1\",\"title\":\"واجب QA فيزياء\",\"deadline\":\"2026-12-25T20:00:00.000Z\",\"publish\":false,\"questions\":[{\"text\":\"سرعة الضوء؟\",\"type\":\"MCQ\",\"options\":[\"3×10^8\",\"3×10^6\"],\"correctAnswer\":\"3×10^8\",\"points\":5}]}"
req "S8f GET exams NO cookie (expect 401)" GET "$BASE/api/teacher-portal/exams"

sec "DONE"
echo "total requests: $n" >> "$LOG"
