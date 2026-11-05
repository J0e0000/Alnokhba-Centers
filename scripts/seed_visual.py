#!/usr/bin/env python3
"""بذر بيانات عرض بصرية للجدول — local dev db فقط (فارغ أصلًا).
هدفه إظهار شبكة الجدول بمزيج: حصص مضبوطة على البلوكات + حصص معتدية + لينات متعارضة."""
import sqlite3, uuid

DB = "/home/z/my-project/db/custom.db"
CENTER = "c_visual"

def cid(p): return f"{p}_{uuid.uuid4().hex[:10]}"

c = sqlite3.connect(DB)
cur = c.cursor()

# تنظيف لو سبق بذر
for t in ["ScheduleSlot","\"Group\"","Subject","Grade","Teacher","Room","User","Center"]:
    try: cur.execute(f"DELETE FROM {t}")
    except Exception as e: print("skip", t, e)

cur.execute("INSERT INTO Center (id,name,slug,primaryColor,secondaryColor,accentColor,createdAt,updatedAt) VALUES (?,?,?,?,?,?,datetime('now'),datetime('now'))",
            (CENTER,"سنتر العرض البصري","visual-demo","#0B1B4F","#2563EB","#10B981"))
cur.execute("INSERT INTO User (id,centerId,username,passwordHash,name,role,canAddStudents,isActive,autoPrintReceipt,receiptFormat,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?,datetime('now'),datetime('now'))",
            ("u_visual",CENTER,"visual","scrypt:24c5a57fc7dac27e330bf13f1101865f:3fa935406af4f0b45c6641f5bd089a7eec356a6a16692153cb3f7945eff80cbbf4d43d5fae8a2ae854f1755f3a5762abdab3513e864eb536befac290dd9753dc","مدير العرض","MANAGER",1,1,0,"THERMAL"))

rooms = [("قاعة 1",24),("قاعة 2",16),("قاعة 3",12)]
for i,(n,cap) in enumerate(rooms):
    cur.execute('INSERT INTO Room (id,centerId,name,capacity,"order",isActive,createdAt) VALUES (?,?,?,?,?,?,datetime(\'now\'))',
                (cid("room"),CENTER,n,cap,i,1))

grades = ["الصف الأول الإعدادي","الصف الثالث الثانوي"]
gids = {}
for i,g in enumerate(grades):
    gid = cid("grade"); gids[g]=gid
    cur.execute('INSERT INTO Grade (id,centerId,name,"order") VALUES (?,?,?,?)',(gid,CENTER,g,i))

subjects = ["فيزياء","رياضة","كيمياء","لغة عربية","إنجليزي"]
sids = {}
for s in subjects:
    sid = cid("subj"); sids[s]=sid
    cur.execute("INSERT INTO Subject (id,centerId,name) VALUES (?,?,?)",(sid,CENTER,s))

teachers = ["أ. محمد علي","أ. سارة حسن","أ. كريم فؤاد"]
tids = {}
for i,t in enumerate(teachers):
    tid = cid("tch"); tids[t]=tid
    cur.execute("INSERT INTO Teacher (id,centerId,name,phone,isActive) VALUES (?,?,?,?,1)",(tid,CENTER,t,f"01000000{i}0{i}"))

# مجموعات: (اسم, صف, مادة, مدرس, سعر, نسبة)
groups = [
    ("A",grades[1],"فيزياء",teachers[0],6000,55),
    ("B",grades[1],"رياضة",teachers[1],6000,50),
    ("C",grades[0],"كيمياء",teachers[2],5000,50),
    ("D",grades[0],"لغة عربية",teachers[1],4500,45),
    ("E",grades[1],"إنجليزي",teachers[2],5500,50),
    ("F",grades[0],"فيزياء",teachers[0],5000,55),
]
groups_by_subj = {}
for (n,gr,sub,tch,price,pct) in groups:
    gid = cid("grp")
    cur.execute('INSERT INTO "Group" (id,centerId,name,gradeId,subjectId,teacherId,sessionPrice,teacherPercent,isActive,createdAt) VALUES (?,?,?,?,?,?,?,?,1,datetime(\'now\'))',
                (gid,CENTER,n,gids[gr],sids[sub],tids[tch],price,pct))
    groups_by_subj[sub+" "+n] = gid

# الحصص: (يوم, من, إلى, مجموعة, قاعة) — مزيج مقصود:
#   مضبوطة على البلوك · معتدية على بلوكين · متقاطعة بنفس القاعة (لينات)
slot_defs = [
    # الخميس (النهاردة 2026-11-05 → dow=4)
    (4,"08:00","10:00","فيزياء A","قاعة 1"),
    (4,"09:30","11:30","رياضة B","قاعة 2"),      # معتدية على بلوكين
    (4,"10:00","12:00","كيمياء C","قاعة 1"),
    (4,"13:15","15:45","لغة عربية D","قاعة 3"),  # وقت غريب
    (4,"16:00","18:00","إنجليزي E","قاعة 1"),
    (4,"16:30","17:30","فيزياء F","قاعة 1"),     # تقاطع → لينين بنفس القاعة
    (4,"18:00","20:00","رياضة B","قاعة 2"),
    (4,"19:00","21:00","كيمياء C","قاعة 3"),
    # باقي الأيام عشان أي تاب يبان فيه حاجة
]
for dow in range(7):
    if dow == 4: continue
    slot_defs += [
        (dow,"08:00","10:00","فيزياء A","قاعة 1"),
        (dow,"10:00","12:00","رياضة B","قاعة 2"),
        (dow,"11:00","13:00","كيمياء C","قاعة 1"),   # معتدية
        (dow,"16:00","18:00","لغة عربية D","قاعة 1"),
        (dow,"16:00","18:00","إنجليزي E","قاعة 2"),
        (dow,"17:00","19:00","فيزياء F","قاعة 3"),   # معتدية
    ]

for (dow,st,en,grp,room) in slot_defs:
    cur.execute("INSERT INTO ScheduleSlot (id,centerId,dayOfWeek,startTime,endTime,groupId,room,isActive,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,datetime('now'),datetime('now'))",
                (cid("slot"),CENTER,dow,st,en,groups_by_subj[grp],room,1))

c.commit()
print("slots:", cur.execute("SELECT COUNT(*) FROM ScheduleSlot").fetchone()[0])
print("rooms:", cur.execute("SELECT COUNT(*) FROM Room").fetchone()[0])
print("groups:", cur.execute('SELECT COUNT(*) FROM "Group"').fetchone()[0])
c.close()
print("SEEDED ✓  login: visual / test1234")
