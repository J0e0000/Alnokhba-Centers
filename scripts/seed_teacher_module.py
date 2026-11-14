# بذر بيانات اختبار موديول طلبات المدرسين في قاعدة التطوير المحلية (db/custom.db)
# تشغيل مرة واحدة (أو idempotent — يمسح القديم بنفس المعرفات ويعيد الزرع)
import sqlite3, hashlib, os, sys

DB = "db/custom.db"
CENTER_ID = "ctr_trtest01"
GRADE_ID = "grd_trtest01"
SUBJ_MATH = "sub_tr_math"
SUBJ_AR = "sub_tr_arabic"
T1_ID = "tch_tr_ahmed"
T2_ID = "tch_tr_sara"
G1_ID = "grp_tr_math_g1"
G2_ID = "grp_tr_arabic_g2"
ROOM_SMALL = "rm_tr_small"
ROOM_BIG = "rm_tr_big"
ROOM_FREE = "rm_tr_free"
SLOT1_ID = "slt_tr_sun_10"
SLOT2_ID = "slt_tr_tue_12"
SLOT3_ID = "slt_tr_sun_1030"

def scrypt_hash(password: str) -> str:
    salt = os.urandom(16).hex()
    h = hashlib.scrypt(password.encode(), salt=salt.encode('utf-8'), n=16384, r=8, p=1, dklen=64).hex()
    return f"scrypt:{salt}:{h}"

c = sqlite3.connect(DB)
c.row_factory = sqlite3.Row

# نظافة: امسح بيانات الاختبار القديمة لو موجودة (بالترتيب عشان المفاتيح)
for sql in [
    "DELETE FROM TeacherRequest WHERE centerId=?", "DELETE FROM StaffNotification WHERE centerId=?",
    "DELETE FROM ScheduleSlot WHERE centerId=?", "DELETE FROM Room WHERE centerId=?",
    "DELETE FROM \"Group\" WHERE centerId=?", "DELETE FROM Teacher WHERE centerId=?",
    "DELETE FROM Subject WHERE centerId=?", "DELETE FROM Grade WHERE centerId=?",
    "DELETE FROM AuthSession WHERE userId IN (SELECT id FROM User WHERE username LIKE 'tr_%')",
    "DELETE FROM User WHERE username LIKE 'tr_%'",
    "DELETE FROM Center WHERE id=?",
]:
    try:
        if "?" in sql:
            c.execute(sql, (CENTER_ID,))
        else:
            c.execute(sql)
    except Exception as e:
        print("skip:", sql.split("FROM")[0].strip(), e)

c.execute("INSERT INTO Center (id, name, slug, status, createdAt, updatedAt) VALUES (?, ?, ?, 'ACTIVE', datetime('now'), datetime('now'))",
          (CENTER_ID, "سنتر اختبار الطلبات", "tr-test"))
c.execute("INSERT INTO Grade (id, centerId, name, \"order\") VALUES (?, ?, 'الصف الثانوي الأول', 1)", (GRADE_ID, CENTER_ID))
c.execute("INSERT INTO Subject (id, centerId, name) VALUES (?, ?, 'الرياضيات')", (SUBJ_MATH, CENTER_ID))
c.execute("INSERT INTO Subject (id, centerId, name) VALUES (?, ?, 'اللغة العربية')", (SUBJ_AR, CENTER_ID))
c.execute("INSERT INTO Teacher (id, centerId, name, isActive) VALUES (?, ?, 'أ/ أحمد تجريبي', 1)", (T1_ID, CENTER_ID))
c.execute("INSERT INTO Teacher (id, centerId, name, isActive) VALUES (?, ?, 'أ/ سارة تجريبي', 1)", (T2_ID, CENTER_ID))
c.execute("INSERT INTO Room (id, centerId, name, capacity, note, \"order\", isActive) VALUES (?, ?, 'قاعة صغيرة', 15, 'من غير مكيف', 0, 1)", (ROOM_SMALL, CENTER_ID))
c.execute("INSERT INTO Room (id, centerId, name, capacity, note, \"order\", isActive) VALUES (?, ?, 'قاعة كبيرة', 40, 'مكيف + بروجيكتور', 1, 1)", (ROOM_BIG, CENTER_ID))
c.execute("INSERT INTO Room (id, centerId, name, capacity, note, \"order\", isActive) VALUES (?, ?, 'قاعة حرة', NULL, NULL, 2, 1)", (ROOM_FREE, CENTER_ID))
# مجموعة 1: أحمد — رياضيات — 12 طالب مسجل (على سعة قاعة صغيرة 15)
c.execute("INSERT INTO \"Group\" (id, centerId, name, gradeId, subjectId, teacherId, sessionPrice, teacherPercent, room, isActive, createdAt) VALUES (?, ?, 'م1', ?, ?, ?, 5000, 50, 'قاعة صغيرة', 1, datetime('now'))",
          (G1_ID, CENTER_ID, GRADE_ID, SUBJ_MATH, T1_ID))
# مجموعة 2: سارة — عربي — 30 طالب (أكبر من سعة قاعة كبيرة 40؟ لأ — 30 أقل من 40؛ نستخدمها للتجاوز في COUNT_CHANGE لـ 50)
c.execute("INSERT INTO \"Group\" (id, centerId, name, gradeId, subjectId, teacherId, sessionPrice, teacherPercent, room, isActive, createdAt) VALUES (?, ?, 'ع1', ?, ?, ?, 4000, 50, 'قاعة كبيرة', 1, datetime('now'))",
          (G2_ID, CENTER_ID, GRADE_ID, SUBJ_AR, T2_ID))
# طلاب وهميين لتعداد المجموعات (العدد المتوقع الافتراضي = عدد المسجلين)
for i in range(12):
    sid = f"stu_tr_m1_{i}"
    c.execute("INSERT OR IGNORE INTO Student (id, centerId, code, qrToken, name, gradeId, status, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', datetime('now'), datetime('now'))",
              (sid, CENTER_ID, f"90{i:03d}", f"tok_{sid}_{i}", f"طالب م1 رقم {i+1}", GRADE_ID))
    c.execute("INSERT OR IGNORE INTO StudentGroup (id, studentId, groupId, status, createdAt) VALUES (?, ?, ?, 'ACTIVE', datetime('now'))", (f"sg_m1_{i}", sid, G1_ID))
for i in range(30):
    sid = f"stu_tr_a1_{i}"
    c.execute("INSERT OR IGNORE INTO Student (id, centerId, code, qrToken, name, gradeId, status, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', datetime('now'), datetime('now'))",
              (sid, CENTER_ID, f"91{i:03d}", f"tok_{sid}_{i}", f"طالب ع1 رقم {i+1}", GRADE_ID))
    c.execute("INSERT OR IGNORE INTO StudentGroup (id, studentId, groupId, status, createdAt) VALUES (?, ?, ?, 'ACTIVE', datetime('now'))", (f"sg_a1_{i}", sid, G2_ID))
# الحصص: الأحد 10:00-11:30 (أحمد/م1/قاعة صغيرة) — الثلاثاء 12:00-13:30 (أحمد/م1/بدون قاعة) — الأحد 10:30-12:00 (سارة/ع1/قاعة كبيرة)
c.execute("INSERT INTO ScheduleSlot (id, centerId, dayOfWeek, startTime, endTime, groupId, room, isActive, createdAt, updatedAt) VALUES (?, ?, 0, '10:00', '11:30', ?, 'قاعة صغيرة', 1, datetime('now'), datetime('now'))", (SLOT1_ID, CENTER_ID, G1_ID))
c.execute("INSERT INTO ScheduleSlot (id, centerId, dayOfWeek, startTime, endTime, groupId, room, isActive, createdAt, updatedAt) VALUES (?, ?, 2, '12:00', '13:30', ?, NULL, 1, datetime('now'), datetime('now'))", (SLOT2_ID, CENTER_ID, G1_ID))
c.execute("INSERT INTO ScheduleSlot (id, centerId, dayOfWeek, startTime, endTime, groupId, room, isActive, createdAt, updatedAt) VALUES (?, ?, 0, '10:30', '12:00', ?, 'قاعة كبيرة', 1, datetime('now'), datetime('now'))", (SLOT3_ID, CENTER_ID, G2_ID))

users = [
    ("tr_mgr", "المدير التجريبي", "MANAGER", None),
    ("tr_rec", "الاستقبال التجريبي", "RECEPTIONIST", None),
    ("tr_t1", "أ/ أحمد تجريبي", "TEACHER", T1_ID),
    ("tr_t2", "أ/ سارة تجريبي", "TEACHER", T2_ID),
]
for username, name, role, tref in users:
    c.execute("INSERT INTO User (id, centerId, username, passwordHash, name, role, isActive, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, 1, datetime('now'), datetime('now'))",
              (f"usr_{username}", CENTER_ID, username, scrypt_hash("test1234"), name, role))
    if tref:
        c.execute("UPDATE User SET teacherRefId=? WHERE id=?", (tref, f"usr_{username}"))

c.commit()
print("SEEDED OK")
print("  center:", CENTER_ID)
print("  users: tr_mgr / tr_rec / tr_t1 / tr_t2 — password test1234")
print("  slots:", SLOT1_ID, SLOT2_ID, SLOT3_ID)
