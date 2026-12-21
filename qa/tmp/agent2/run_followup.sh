#!/usr/bin/env bash
# Agent 2 — follow-ups: exam POST proper shape, staff PATCH proper path, t2 own-student messages
set -u
BASE="http://127.0.0.1:4311"
LOG=/home/z/my-project/qa/tmp/agent2/evidence.log
JAR=/home/z/my-project/qa/tmp/agent2/jars
STAFF_T1="5e371081c7ec41680029763c122d249d0a843d8277c4e2cf"
GRP_T1="cmxwusxuy0024vlkhbg1l3ghi"
GRP_T2="cmxwusxuy0026vlkh6n9schhp"
req() { local label="$1" method="$2" url="$3"; shift 3
  local st body
  st=$(curl -s -X "$method" -o /tmp/a2f_body.json -w "%{http_code}" "$@" "$url" 2>>"$LOG")
  body=$(head -c 600 /tmp/a2f_body.json | tr '\n' ' ')
  echo "[F] $label -> HTTP $st" >> "$LOG"; echo "    BODY: $body" >> "$LOG"; echo "$st"; }
big() { python3 -c "print('مراجعة الواجب المنزلي للطلاب وشرح الفكرة الأساسية في الحصة القادمة مع التركيز على المسائل الصعبة في الفصل الخامس والتذكير بالامتحان الشهري المقبل للطلاب جميعا بدون استثناء مع مراجعة أسئلة السنوات السابقة كاملة وتحضير الملزمة الجديدة من الإدارة. '*40)"; }

OWN2=cmxwusxvw009rvlkhp8feszj3   # طالب QA 20250 — in teacher2's group r1
LONG=$(big)
F1=$(req "F1 POST exam own group correctAnswer=index (expect 500 db.exam undefined)" POST "$BASE/api/teacher-portal/exams" -b "$JAR/t1.jar" \
  -H 'Content-Type: application/json' \
  -d "{\"groupId\":\"$GRP_T1\",\"title\":\"اختبار QA فيزياء\",\"startAt\":\"2026-12-22T10:00:00.000Z\",\"endAt\":\"2026-12-22T11:00:00.000Z\",\"durationMin\":60,\"publish\":false,\"questions\":[{\"text\":\"وحدة قياس القوة؟\",\"type\":\"MCQ\",\"options\":[\"نيوتن\",\"جول\",\"واط\"],\"correctAnswer\":0,\"points\":5}]}")
F2=$(req "F2 PATCH /api/staff (t1 staff, proper path, expect 403 requireManager)" PATCH "$BASE/api/staff" \
  -H 'Content-Type: application/json' -H "Cookie: nokhba_session=$STAFF_T1" -d '{"name":"اختبار عبث"}')
F3=$(req "F3 POST msg t2 OWN student (expect 201)" POST "$BASE/api/teacher-portal/message-students" -b "$JAR/t2.jar" \
  -H 'Content-Type: application/json' \
  -d "{\"targetType\":\"student\",\"studentId\":\"$OWN2\",\"text\":\"تذكير بامتحان الرياضيات الأسبوع القادم — راجعوا الفصل الثالث\"}")
F4=$(req "F4 POST msg t2 1000+ chars (truncation evidence)" POST "$BASE/api/teacher-portal/message-students" -b "$JAR/t2.jar" \
  -H 'Content-Type: application/json' \
  -d "{\"targetType\":\"student\",\"studentId\":\"$OWN2\",\"text\":\"$LONG\"}")
F5=$(req "F5 GET messages t2 (verify PENDING + truncation + reviewNote)" GET "$BASE/api/teacher-portal/message-students" -b "$JAR/t2.jar")
cp /tmp/a2f_body.json /home/z/my-project/qa/tmp/agent2/msgs_t2_final.json
jq -r '.messages[] | {number,status,reviewNote,len:(.text|length),target}' /home/z/my-project/qa/tmp/agent2/msgs_t2_final.json > /home/z/my-project/qa/tmp/agent2/msgs_t2_summary.txt 2>&1
echo "F-RESULTS: F1=$F1 F2=$F2 F3=$F3 F4=$F4 F5=$F5" >> "$LOG"
cat /home/z/my-project/qa/tmp/agent2/msgs_t2_summary.txt >> "$LOG"
