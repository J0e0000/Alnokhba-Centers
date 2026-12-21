#!/usr/bin/env python3
"""Read-only inspection of staging SQLite DB for teacher-journey QA (Agent 2)."""
import sqlite3, json

con = sqlite3.connect("file:/home/z/my-project/qa/tmp/agent2/dbcopy/custom.db?mode=ro", uri=True)
cur = con.cursor()

def q(sql, args=()):
    cur.execute(sql, args)
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]

print("=== TEACHERS ===")
for t in q("SELECT id,name,phone,loginCode,isActive,centerId FROM Teacher ORDER BY id"):
    print(t)

print("\n=== GROUPS per teacher (isActive) ===")
for g in q("""SELECT g.id,g.name,g.teacherId,g.isActive,g.centerId,
              (SELECT COUNT(*) FROM StudentGroup sg WHERE sg.groupId=g.id AND sg.status='ACTIVE') activeStudents
              FROM GroupModel g WHERE g.isActive=1 ORDER BY g.teacherId"""):
    print(g)

print("\n=== SESSION INSTANCES (today/future, by group) ===")
for s in q("""SELECT si.id, si.date, si.startTime, si.status, si.groupId, g.teacherId, g.name
              FROM SessionInstance si JOIN GroupModel g ON g.id=si.groupId
              ORDER BY si.date DESC LIMIT 25"""):
    print(s)

print("\n=== PRIVATE SESSIONS ===")
for s in q("""SELECT id,teacherId,centerId,status,date,startTime,attendanceCount FROM PrivateSession ORDER BY teacherId,status,date LIMIT 60"""):
    print(s)

print("\n=== TEACHER MESSAGES ===")
for m in q("""SELECT id,seq,teacherId,status,substr(messageText,1,40) txt,reviewNote,recipientCount,requestedAt
              FROM TeacherMessage ORDER BY teacherId,seq LIMIT 60"""):
    print(m)

print("\n=== TEACHER SETTLEMENTS count/sum per teacher ===")
for s in q("""SELECT teacherId, type, COUNT(*) n, ROUND(SUM(amount),2) total FROM TeacherSettlement GROUP BY teacherId, type"""):
    print(s)

print("\n=== STAFF USER accounts (TEACHER role) ===")
for u in q("SELECT id,username,role,centerId,teacherRefId,isActive,permissions FROM User WHERE role='TEACHER'"):
    print(u)

print("\n=== SCHEDULE SLOTS per group ===")
for s in q("""SELECT ss.id,ss.groupId,ss.dayOfWeek,ss.startTime,ss.endTime,ss.isActive,g.teacherId,g.name groupName
              FROM ScheduleSlot ss JOIN GroupModel g ON g.id=ss.groupId ORDER BY g.teacherId, ss.dayOfWeek LIMIT 60"""):
    print(s)

con.close()
