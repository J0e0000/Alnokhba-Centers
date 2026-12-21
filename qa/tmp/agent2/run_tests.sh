#!/usr/bin/env bash
# Agent 2 — Teacher journey QA against staging http://127.0.0.1:4311
# Log: /home/z/my-project/qa/tmp/agent2/evidence.log
set -u
BASE="http://127.0.0.1:4311"
LOG=/home/z/my-project/qa/tmp/agent2/evidence.log
JAR=/home/z/my-project/qa/tmp/agent2/jars
mkdir -p "$JAR"
: > "$LOG"

T1_PHONE="01000000001"; T1_CODE="1101"
T2_PHONE="01000000002"; T2_CODE="1102"
T4_PHONE="01000000004"; T4_CODE="1104"
T5_PHONE="01000000005"; T5_CODE="1105"
T6_PHONE="01000000006"; T6_CODE="1106"
T8_PHONE="01000000008"; T8_CODE="1108"

# staff tokens (from qa/staging-credentials.json)
STAFF_T1="5e371081c7ec41680029763c122d249d0a843d8277c4e2cf"
STAFF_T2="6fc1a821b80c66aaa031e7ad355a7a9629c730214b7054e8"
STAFF_MGR="abdcc18cc4782797bb8095b5a5e9714ce804895d50daa742"

# well-known ids from read-only DB inspection
SES_T1_TODAY="cmxwusxzf01y8vlkhjpzbqhyt"     # g1 (teacher1) OPEN today
SES_T2_TODAY="cmxwusxzg01yavlkh0vcbdwv9"     # g2 (teacher2) OPEN today
PS_T5="cmxwusylt0ai8vlkhapmah1u4"            # private session teacher5 ACTIVE
PS_T6="cmxwusylu0aiavlkhqxwtuip3"            # private session teacher6 ACTIVE (count=22)
PS_T8_CANCELLED="cmxwusylx0aigvlkhlopjiiy3"  # private session teacher8 CANCELLED
GRP_T1="cmxwusxuy0024vlkhbg1l3ghi"           # g1 فيزياء (teacher1)
GRP_T2="cmxwusxuy0026vlkh6n9schhp"           # g2 رياضيات (teacher2)
GRP_T4="cmxwusxv0002avlkhgttcl3m9"           # g4 عربي (teacher4)
STAFF_USER_T2_ID="cmxwusxt1000yvlkhu632sngu" # staff user row for teacher2 (PATCH staff test)

n=0
sec() { echo "" >> "$LOG"; echo "############ $* ############" >> "$LOG"; }
# req <label> <method> <url> [curl extra args...]
req() {
  local label="$1" method="$2" url="$3"; shift 3
  n=$((n+1))
  local out st
  out=$(curl -s -X "$method" -o /tmp/a2_body.json -w "%{http_code}" "$@" "$url" 2>>"$LOG")
  st=$out
  local body
  body=$(head -c 700 /tmp/a2_body.json | tr '\n' ' ')
  echo "[$n] $label -> HTTP $st" >> "$LOG"
  echo "    BODY: $body" >> "$LOG"
  echo "$st"
}

jsonget() { jq -r "$1" /tmp/a2_body.json 2>/dev/null; }

sec "S1 LOGIN FLOW"

# L1 correct login teacher1
L1=$(curl -s -X POST -c "$JAR/t1.jar" -H 'Content-Type: application/json' \
  -D /tmp/a2_hdr.txt -o /tmp/a2_body.json -w "%{http_code}" \
  -d "{\"action\":\"login\",\"phone\":\"$T1_PHONE\",\"code\":\"$T1_CODE\"}" "$BASE/api/teacher-portal")
echo "[L1] t1 correct login -> HTTP $L1" >> "$LOG"; head -c 300 /tmp/a2_body.json >> "$LOG"; echo >> "$LOG"
grep -i "set-cookie" /tmp/a2_hdr.txt >> "$LOG"

# L2-L4 wrong code 3x (teacher1 phone, nonexistent code 9999)
for i in 1 2 3; do
  st=$(req "L$((i+1)) wrong-code attempt $i (phone=t1 code=9999)" POST "$BASE/api/teacher-portal" \
    -H 'Content-Type: application/json' -d "{\"action\":\"login\",\"phone\":\"$T1_PHONE\",\"code\":\"9999\"}")
done

# L5 wrong phone with correct code
req "L5 wrong-phone (phone=01200000000 code=1101)" POST "$BASE/api/teacher-portal" \
  -H 'Content-Type: application/json' -d '{"action":"login","phone":"01200000000","code":"1101"}'

# L6 re-login teacher1 after failures
req "L6 t1 re-login after failures" POST "$BASE/api/teacher-portal" -c "$JAR/t1.jar" \
  -H 'Content-Type: application/json' -d "{\"action\":\"login\",\"phone\":\"$T1_PHONE\",\"code\":\"$T1_CODE\"}"

# L7 session persistence
req "L7 GET home with t1 cookie (session persistence)" GET "$BASE/api/teacher-portal" -b "$JAR/t1.jar"
echo "    teacher.name=$(jsonget '.teacher.name') center=$(jsonget '.teacher.center.name')" >> "$LOG"

# L8 logout
req "L8 logout t1" POST "$BASE/api/teacher-portal" -b "$JAR/t1.jar" -c "$JAR/t1.jar" \
  -H 'Content-Type: application/json' -d '{"action":"logout"}'

# L9 old cookie must now be dead
req "L9 GET home with old t1 cookie after logout" GET "$BASE/api/teacher-portal" -b "$JAR/t1.jar"
echo "    teacher=$(jsonget '.teacher')" >> "$LOG"

# L10 login t1 again (for the rest of the tests)
req "L10 t1 login again" POST "$BASE/api/teacher-portal" -c "$JAR/t1.jar" \
  -H 'Content-Type: application/json' -d "{\"action\":\"login\",\"phone\":\"$T1_PHONE\",\"code\":\"$T1_CODE\"}"

# L11-L15 other teachers
req "L11 t2 login" POST "$BASE/api/teacher-portal" -c "$JAR/t2.jar" \
  -H 'Content-Type: application/json' -d "{\"action\":\"login\",\"phone\":\"$T2_PHONE\",\"code\":\"$T2_CODE\"}"
req "L12 t5 login" POST "$BASE/api/teacher-portal" -c "$JAR/t5.jar" \
  -H 'Content-Type: application/json' -d "{\"action\":\"login\",\"phone\":\"$T5_PHONE\",\"code\":\"$T5_CODE\"}"
req "L13 t6 login" POST "$BASE/api/teacher-portal" -c "$JAR/t6.jar" \
  -H 'Content-Type: application/json' -d "{\"action\":\"login\",\"phone\":\"$T6_PHONE\",\"code\":\"$T6_CODE\"}"
req "L14 t8 login" POST "$BASE/api/teacher-portal" -c "$JAR/t8.jar" \
  -H 'Content-Type: application/json' -d "{\"action\":\"login\",\"phone\":\"$T8_PHONE\",\"code\":\"$T8_CODE\"}"
req "L15 t4 login" POST "$BASE/api/teacher-portal" -c "$JAR/t4.jar" \
  -H 'Content-Type: application/json' -d "{\"action\":\"login\",\"phone\":\"$T4_PHONE\",\"code\":\"$T4_CODE\"}"

# L16 13th login attempt within 10 min -> expect 429 (IP durable limit)
req "L16 13th login attempt (IP durable limit probe, code=7777)" POST "$BASE/api/teacher-portal" \
  -H 'Content-Type: application/json' -d '{"action":"login","phone":"01500000000","code":"7777"}'

sec "S2 SCHEDULE ISOLATION"
req "S2a GET schedule t1" GET "$BASE/api/teacher-portal/schedule" -b "$JAR/t1.jar"
cp /tmp/a2_body.json /tmp/a2_sched_t1.json
req "S2b GET schedule t2" GET "$BASE/api/teacher-portal/schedule" -b "$JAR/t2.jar"
cp /tmp/a2_body.json /tmp/a2_sched_t2.json
req "S2c GET home t1 (today sessions)" GET "$BASE/api/teacher-portal" -b "$JAR/t1.jar"
cp /tmp/a2_body.json /tmp/a2_home_t1.json
req "S2d GET home t2" GET "$BASE/api/teacher-portal" -b "$JAR/t2.jar"
cp /tmp/a2_body.json /tmp/a2_home_t2.json
req "S2e GET schedule NO cookie" GET "$BASE/api/teacher-portal/schedule"
echo "S2 analysis in analysis.txt" >> "$LOG"

sec "S3 ATTENDANCE BOUNDARIES"
# teacher staff token on own session
req "S3a POST mark (t1 STAFF token, OWN session, own-student placeholder)" POST "$BASE/api/attendance/mark" \
  -H 'Content-Type: application/json' -H "Cookie: nokhba_session=$STAFF_T1" \
  -d "{\"sessionId\":\"$SES_T1_TODAY\",\"studentId\":\"unknown-student\",\"status\":\"PRESENT\"}"
req "S3b POST mark bulk (t1 STAFF token, OWN session, fake-only studentIds → zero-write proof)" POST "$BASE/api/attendance/mark" \
  -H 'Content-Type: application/json' -H "Cookie: nokhba_session=$STAFF_T1" \
  -d "{\"sessionId\":\"$SES_T1_TODAY\",\"bulk\":true,\"studentIds\":[\"unknown-student\"]}"
req "S3b2 POST mark bulk (MANAGER token, own session, fake-only — control)" POST "$BASE/api/attendance/mark" \
  -H 'Content-Type: application/json' -H "Cookie: nokhba_session=$STAFF_MGR" \
  -d "{\"sessionId\":\"$SES_T1_TODAY\",\"bulk\":true,\"studentIds\":[\"unknown-student\"]}"
req "S3c POST mark (t1 STAFF token, FOREIGN session t2)" POST "$BASE/api/attendance/mark" \
  -H 'Content-Type: application/json' -H "Cookie: nokhba_session=$STAFF_T1" \
  -d "{\"sessionId\":\"$SES_T2_TODAY\",\"studentId\":\"unknown-student\",\"status\":\"PRESENT\"}"
req "S3d POST checkout (t1 STAFF token, own session, FAKE attendanceId)" POST "$BASE/api/attendance/checkout" \
  -H 'Content-Type: application/json' -H "Cookie: nokhba_session=$STAFF_T1" \
  -d "{\"sessionId\":\"$SES_T1_TODAY\",\"attendanceId\":\"fakeatt000000000000000000\"}"
req "S3e POST checkout (MANAGER token, same FAKE attendanceId — control)" POST "$BASE/api/attendance/checkout" \
  -H 'Content-Type: application/json' -H "Cookie: nokhba_session=$STAFF_MGR" \
  -d "{\"sessionId\":\"$SES_T1_TODAY\",\"attendanceId\":\"fakeatt000000000000000000\"}"
req "S3f POST checkout undo (t1 STAFF token, fake id)" POST "$BASE/api/attendance/checkout" \
  -H 'Content-Type: application/json' -H "Cookie: nokhba_session=$STAFF_T1" \
  -d "{\"sessionId\":\"$SES_T1_TODAY\",\"attendanceId\":\"fakeatt000000000000000000\",\"action\":\"undo\"}"
req "S3g POST mark (teacher PORTAL cookie only — must be 401)" POST "$BASE/api/attendance/mark" \
  -H 'Content-Type: application/json' -b "$JAR/t1.jar" \
  -d "{\"sessionId\":\"$SES_T1_TODAY\",\"studentId\":\"unknown-student\",\"status\":\"PRESENT\"}"
req "S3h GET students (t1 STAFF token — VIEW_STUDENTS boundary)" GET "$BASE/api/students" -H "Cookie: nokhba_session=$STAFF_T1"
req "S3i GET students (MANAGER token — positive control)" GET "$BASE/api/students" -H "Cookie: nokhba_session=$STAFF_MGR"
cp /tmp/a2_body.json /tmp/a2_mgr_students.json

sec "S4 PRIVATE SESSIONS"
req "S4a GET private-session t5 (own list)" GET "$BASE/api/teacher-portal/private-session" -b "$JAR/t5.jar"
req "S4b PATCH t5 own count=30" PATCH "$BASE/api/teacher-portal/private-session" -b "$JAR/t5.jar" \
  -H 'Content-Type: application/json' -d "{\"sessionId\":\"$PS_T5\",\"attendanceCount\":30}"
req "S4c PATCH t5 count=501" PATCH "$BASE/api/teacher-portal/private-session" -b "$JAR/t5.jar" \
  -H 'Content-Type: application/json' -d "{\"sessionId\":\"$PS_T5\",\"attendanceCount\":501}"
req "S4d PATCH t5 count=-1" PATCH "$BASE/api/teacher-portal/private-session" -b "$JAR/t5.jar" \
  -H 'Content-Type: application/json' -d "{\"sessionId\":\"$PS_T5\",\"attendanceCount\":-1}"
req "S4e PATCH t5 count=\"abc\"" PATCH "$BASE/api/teacher-portal/private-session" -b "$JAR/t5.jar" \
  -H 'Content-Type: application/json' -d "{\"sessionId\":\"$PS_T5\",\"attendanceCount\":\"abc\"}"
req "S4f PATCH t5 FOREIGN session (t6 ACTIVE)" PATCH "$BASE/api/teacher-portal/private-session" -b "$JAR/t5.jar" \
  -H 'Content-Type: application/json' -d "{\"sessionId\":\"$PS_T6\",\"attendanceCount\":10}"
req "S4g PATCH t5 FOREIGN CANCELLED session (t8)" PATCH "$BASE/api/teacher-portal/private-session" -b "$JAR/t5.jar" \
  -H 'Content-Type: application/json' -d "{\"sessionId\":\"$PS_T8_CANCELLED\",\"attendanceCount\":10}"
req "S4h PATCH t6 OWN count=25" PATCH "$BASE/api/teacher-portal/private-session" -b "$JAR/t6.jar" \
  -H 'Content-Type: application/json' -d "{\"sessionId\":\"$PS_T6\",\"attendanceCount\":25}"
req "S4i GET private-session t6 (verify count persisted)" GET "$BASE/api/teacher-portal/private-session" -b "$JAR/t6.jar"
req "S4j PATCH t8 OWN CANCELLED session" PATCH "$BASE/api/teacher-portal/private-session" -b "$JAR/t8.jar" \
  -H 'Content-Type: application/json' -d "{\"sessionId\":\"$PS_T8_CANCELLED\",\"attendanceCount\":5}"
req "S4k GET private-session NO cookie" GET "$BASE/api/teacher-portal/private-session"

sec "S5 MESSAGES"
req "S5a GET students t1 (pick own student)" GET "$BASE/api/teacher-portal/students" -b "$JAR/t1.jar"
cp /tmp/a2_body.json /tmp/a2_students_t1.json
req "S5b GET students t2 (pick foreign student)" GET "$BASE/api/teacher-portal/students" -b "$JAR/t2.jar"
cp /tmp/a2_body.json /tmp/a2_students_t2.json
echo "student ids extracted in analysis step" >> "$LOG"
