// Real PostgreSQL (PGlite) with every backend migration applied, plus a
// minimal attendance fixture: one department, room, course offering,
// timetable entry, teachers and an enrolled roster.
import { PGlite } from '@electric-sql/pglite';
import { readFile, readdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

export async function attendanceDatabase() {
  const pg = new PGlite();
  await pg.exec(`CREATE TABLE organization(id text primary key,name text,slug text,"createdAt" timestamptz default now());
    CREATE TABLE "user"(id text primary key,name text,email text,banned boolean default false);
    CREATE TABLE member(id text primary key,"userId" text,"organizationId" text,role text,"createdAt" timestamptz default now());`);
  const dir = new URL('../../../backend/migrations/', import.meta.url);
  for (const file of (await readdir(dir)).sort()) await pg.exec(await readFile(new URL(file, dir), 'utf8'));
  const query = async (sql, params = []) => {
    const result = await pg.query(sql, params);
    return { ...result, rowCount: result.rows.length || result.affectedRows || 0 };
  };
  // PGlite is single-connection; a "client" shares the same session.
  const client = { query, release() {} };
  return { pg, query, client };
}

export async function seedAttendance(query, { students = 3 } = {}) {
  const ids = {
    org: 'org-a', department: randomUUID(), room: randomUUID(), otherRoom: randomUUID(), semester: randomUUID(),
    course: randomUUID(), offering: randomUUID(), entry: randomUUID(), teacher: randomUUID(), coTeacher: randomUUID(),
    students: [],
  };
  await query(`INSERT INTO organization(id,name) VALUES($1,'A')`, [ids.org]);
  await query(`INSERT INTO "user"(id,name) VALUES('teacher-user','T'),('co-teacher-user','C')`);
  await query(`INSERT INTO departments(id,organization_id,code,name) VALUES($1,$2,'D','Dept')`, [ids.department, ids.org]);
  for (const [teacher, user] of [[ids.teacher, 'teacher-user'], [ids.coTeacher, 'co-teacher-user']]) {
    const person = randomUUID();
    await query(`INSERT INTO people(id,organization_id,department_id,person_type,name) VALUES($1,$2,$3,'faculty','F')`, [person, ids.org, ids.department]);
    await query(`INSERT INTO teachers(id,organization_id,department_id,person_id,user_id) VALUES($1,$2,$3,$4,$5)`, [teacher, ids.org, ids.department, person, user]);
  }
  await query(`INSERT INTO rooms(id,organization_id,department_id,code,name) VALUES($1,$3,$4,'R1','Room 1'),($2,$3,$4,'R2','Room 2')`,
    [ids.room, ids.otherRoom, ids.org, ids.department]);
  await query(`INSERT INTO academic_semesters(id,organization_id,department_id,name,starts_on,ends_on) VALUES($1,$2,$3,'Term','2026-01-01','2026-12-31')`,
    [ids.semester, ids.org, ids.department]);
  await query(`INSERT INTO courses(id,organization_id,department_id,code,title) VALUES($1,$2,$3,'C1','Course')`, [ids.course, ids.org, ids.department]);
  await query(`INSERT INTO course_offerings(id,organization_id,department_id,course_id,semester_id,teacher_id) VALUES($1,$2,$3,$4,$5,$6)`,
    [ids.offering, ids.org, ids.department, ids.course, ids.semester, ids.teacher]);
  await query(`INSERT INTO course_offering_teachers(offering_id,teacher_id,role) VALUES($1,$2,'lead'),($1,$3,'co_teacher') ON CONFLICT DO NOTHING`,
    [ids.offering, ids.teacher, ids.coTeacher]);
  await query(`INSERT INTO timetable_entries(id,organization_id,department_id,offering_id,room_id,day_of_week,start_time,end_time,effective_from)
    VALUES($1,$2,$3,$4,$5,1,'09:00','10:30','2026-01-01')`, [ids.entry, ids.org, ids.department, ids.offering, ids.room]);
  for (let index = 0; index < students; index += 1) {
    const student = randomUUID();
    ids.students.push(student);
    await query(`INSERT INTO people(id,organization_id,department_id,person_type,name,registration_number) VALUES($1,$2,$3,'student',$4,$4)`,
      [student, ids.org, ids.department, `Student ${index}`]);
    await query(`INSERT INTO course_enrollments(offering_id,student_id) VALUES($1,$2)`, [ids.offering, student]);
  }
  return ids;
}

/** Inserts an active session directly, as the start route would. */
export async function insertActiveSession(query, ids, {
  teacherId = ids.teacher, roomId = ids.room, cameraId = null, startOffset = '-10 minutes', endOffset = '+60 minutes',
  classNumber = 1, userId = 'teacher-user', scheduledStart = null,
} = {}) {
  const id = randomUUID();
  await query(`INSERT INTO class_sessions(id,organization_id,department_id,timetable_entry_id,offering_id,class_number,teacher_id,
      scheduled_room_id,actual_room_id,camera_id,scheduled_start,scheduled_end,actual_start,actual_end,state,started_by_user_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,COALESCE($14::timestamptz,NOW()+$11::interval),COALESCE($14::timestamptz,NOW()+$11::interval)+interval '90 minutes',
      NOW()+$11::interval,NOW()+$12::interval,'active',$13)`,
  [id, ids.org, ids.department, ids.entry, ids.offering, classNumber, teacherId, ids.room, roomId, cameraId, startOffset, endOffset, userId, scheduledStart]);
  await query(`INSERT INTO attendance_records(session_id,student_id,status,evidence_status)
    SELECT $1,student_id,'unresolved','not_seen' FROM course_enrollments WHERE offering_id=$2`, [id, ids.offering]);
  return id;
}
