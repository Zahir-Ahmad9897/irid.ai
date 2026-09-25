// Idempotent UET Mardan resource import from the supplied Fall 2026 timetables.
// Images/embeddings are intentionally not created or persisted.
import dotenv from 'dotenv';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { migrateApplication } from '../src/migrations.js';

dotenv.config({ path: fileURLToPath(new URL('../../backend/.env', import.meta.url)), quiet: true });
dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });
const { db } = await import('../src/db.js');
const organizationId = process.argv[2];
const apply = process.argv.includes('--apply');

const resources = {
  AI: {
    rooms: [['CAI-02', 'CAI 02', 'lecture'], ['CAI-05', 'CAI 05', 'lecture']],
    teachers: ['Fahad Ali', 'Engr. Muhammad Ali', 'Spogmay Muhammad', 'Miss Barkah Khan', 'Umar Sadique', 'Ikram Ullah', 'Mr. Muhammad Younas'],
    courses: [
      [3, 'AI-F26-COA', 'Computer Organization and Architecture', 3, 'lecture', 'Fahad Ali'],
      [3, 'AI-F26-COAL', 'Computer Organization and Architecture Lab', 1, 'lab', 'Fahad Ali'],
      [3, 'AI-F26-DBS', 'Database Systems', 3, 'lecture', 'Engr. Muhammad Ali'],
      [3, 'AI-F26-DBSL', 'Database Systems Lab', 1, 'lab', 'Engr. Muhammad Ali'],
      [3, 'AI-F26-MVC', 'Multivariable Calculus', 3, 'lecture', 'Spogmay Muhammad'],
      [3, 'AI-F26-PP', 'Professional Practices', 3, 'lecture', 'Miss Barkah Khan'],
      [3, 'AI-F26-DSA', 'Data Structures and Algorithms', 3, 'lecture', 'Umar Sadique'],
      [3, 'AI-F26-DSAL', 'Data Structures and Algorithms Lab', 1, 'lab', 'Ikram Ullah'],
      [3, 'AI-F26-FQ2', 'Fehm ul Quran II', 1, 'lecture', 'Mr. Muhammad Younas'],
    ],
  },
  CIVIL: {
    rooms: [['CE-01', 'Civil Room CE-01', 'lecture'], ['CE-02', 'Civil Room CE-02', 'lecture'], ['CE-03', 'Civil Room CE-03', 'lecture'], ['CIV-DRAW', 'Drawing Lab', 'lab'], ['CIV-COMP', 'Civil Computer Lab', 'lab'], ['CIV-SOLID', 'Mechanics of Solid Lab', 'lab'], ['CIV-FLUID', 'Fluid Lab', 'lab'], ['CIV-SURVEY', 'Survey Lab', 'lab'], ['CIV-SOIL', 'Soil Mechanics and Highways Lab', 'lab'], ['CIV-MATERIAL', 'Material Testing Lab', 'lab']],
    teachers: ['Engr. Muhammad Yasir', 'Engr. Osama Farid', 'Dr. Muhammad Alam', 'Miss Laila Afridi', 'Mr. Muhammad Junaid Khan', 'Mr. Amir Ali Khan', 'Mr. Ameer Ul Mulk', 'Dr. Khalid Mahmood', 'Engr. Muhammad Haris', 'Engr. Fazle Qadar', 'Engr. Saba Khan', 'Engr. Maaz Amjad', 'Engr. Hazrat Bilal', 'Engr. Sami Ullah', 'Engr. Abdullah Jan', 'Engr. Muhammad Sheraz', 'Engr. Fahad Ur Rehman'],
    courses: [
      [1,'CIV-F26-EDG','Engineering Drawing',2,'lecture','Engr. Muhammad Yasir'],[1,'CIV-F26-EDGL','Engineering Drawing Lab',1,'lab','Engr. Muhammad Yasir'],[1,'CIV-F26-ICT','Application of ICT',2,'lecture','Engr. Osama Farid'],[1,'CIV-F26-ICTL','Application of ICT Lab',1,'lab','Engr. Osama Farid'],[1,'CIV-F26-QR1','Quantitative Reasoning I',3,'lecture','Dr. Muhammad Alam'],[1,'CIV-F26-FE','Functional English',3,'lecture','Miss Laila Afridi'],[1,'CIV-F26-IS','Islamic Studies',2,'lecture','Mr. Muhammad Junaid Khan'],[1,'CIV-F26-PS','Pakistan Study',2,'lecture','Mr. Amir Ali Khan'],[1,'CIV-F26-OHS','Occupational Health and Safety',1,'lecture','Engr. Muhammad Haris'],
      [3,'CIV-F26-MOS1','Mechanics of Solid I',3,'lecture','Dr. Khalid Mahmood'],[3,'CIV-F26-MOS1L','Mechanics of Solid I Lab',1,'lab','Dr. Khalid Mahmood'],[3,'CIV-F26-FM','Fluid Mechanics',3,'lecture','Engr. Muhammad Haris'],[3,'CIV-F26-FML','Fluid Mechanics Lab',1,'lab','Engr. Fazle Qadar'],[3,'CIV-F26-AC','Advanced Calculus',3,'lecture','Dr. Shazia Habib'],[3,'CIV-F26-SA1','Structural Analysis I',3,'lecture','Dr. Wajid Ali'],[3,'CIV-F26-GEO','Geology for Engineers',2,'lecture','Dr. Wajid Ali'],[3,'CIV-F26-AES','Advanced Engineering Survey',2,'lecture','Engr. Hazrat Bilal'],[3,'CIV-F26-AESL','Advanced Engineering Survey Lab',1,'lab','Engr. Fazle Qadar'],[3,'CIV-F26-BIM','CAD and Introduction to BIM',2,'lecture','Engr. Sami Ullah'],[3,'CIV-F26-BIML','CAD and Introduction to BIM Lab',1,'lab','Engr. Fahad Ur Rehman'],
      [5,'CIV-F26-EW','Expository Writing',3,'lecture','Mr. Ameer Ul Mulk'],[5,'CIV-F26-GE','Geotechnical Engineering',3,'lecture','Engr. Maaz Amjad'],[5,'CIV-F26-GEL','Geotechnical Engineering Lab',1,'lab','Engr. Maaz Amjad'],[5,'CIV-F26-AFM','Advanced Fluid Mechanics',3,'lecture','Engr. Saba Khan'],[5,'CIV-F26-AFML','Advanced Fluid Mechanics Lab',1,'lab','Engr. Saba Khan'],[5,'CIV-F26-RCD1','Reinforced Concrete Design I',3,'lecture','Engr. Sami Ullah'],[5,'CIV-F26-RCD1L','Reinforced Concrete Design I Lab',1,'lab','Engr. Abdullah Jan'],[5,'CIV-F26-NA','Numerical Analysis',3,'lecture','Mr. Abdul Kabir'],
      [7,'CIV-F26-HIE','Hydraulics and Irrigation Engineering',3,'lecture','Engr. Saba Khan'],[7,'CIV-F26-HIEL','Hydraulics and Irrigation Engineering Lab',1,'lab','Engr. Abdullah Jan'],[7,'CIV-F26-RCD2','Reinforced Concrete Design II',3,'lecture','Engr. Sami Ullah'],[7,'CIV-F26-RCD2L','Reinforced Concrete Design II Lab',1,'lab','Engr. Muhammad Sheraz'],[7,'CIV-F26-EE','Engineering Economics',2,'lecture','Engr. Hazrat Bilal'],[7,'CIV-F26-OB','Organizational Behaviour',2,'lecture','Engr. Muhammad Yasir'],[7,'CIV-F26-TRW','Technical Report Writing and Presentation Skills',2,'lecture','Engr. Muhammad Haris'],
    ],
  },
  CS: {
    rooms: [['CS-CR1','CS Classroom 1','lecture'],['CS-CR2','CS Classroom 2','lecture'],['CS-CR3','CS Classroom 3','lecture'],['CS-CR4','CS Classroom 4','lecture'],['CS-CR5','CS Classroom 5','lecture'],['CS-CR6','CS Classroom 6','lecture'],['CS-AIDS','AI and Data Science Lab','lab'],['CS-COMP','Computer Lab CS','lab']],
    teachers: ['Ms. Faiza','Ms. Alishba','Mr. Talha Jan','Prof. Dr. Muhammad Usman','Ms. Hafsa','Dr. Qaiser','Mr. Fayaz','Ms. Laila','Dr. Ayesha','Mr. Fazli Amin','Dr. Murtaza','Mr. Shehzad','Ms. Afifa','Mr. Saboor','Mr. Saeed','Mr. Yousaf','Mr. Muneer','Dr. Raza','Mr. Ibraheem','Mr. Abdul Kabir','Ms. Shazia','Mr. Hasnain','Mr. Taseer','Mr. Irshad','Dr. Shams ur Rahman','Dr. Inayat','Ms. Spogmay','Mr. Zaheen','Mr. Daniyal','Dr. Majid','Dr. Shazia Habib','Dr. Hamid Ullah','Dr. Faheem Ullah'],
    courses: [
      [1,'CS101','Application of ICT',2,'lecture','Ms. Faiza'],[1,'CS101L','Application of ICT Lab',1,'lab','Ms. Faiza'],[1,'CS102','Computer Programming',3,'lecture','Prof. Dr. Muhammad Usman'],[1,'CS102L','Computer Programming Lab',1,'lab','Ms. Faiza'],[1,'BSH104','Calculus and Analytical Geometry',3,'lecture','Dr. Qaiser'],[1,'BSH112','Functional English',3,'lecture','Mr. Fayaz'],[1,'BSH102','Pakistan Studies',2,'lecture','Dr. Ayesha'],[1,'CS-PRECAL','Pre Calculus',3,'lecture','Dr. Murtaza'],
      [3,'CS203','Data Structures',3,'lecture','Mr. Shehzad'],[3,'CS203L','Data Structures Lab',1,'lab','Ms. Afifa'],[3,'CS201','Computer Organization and Assembly Language',3,'lecture','Dr. Raza'],[3,'CS201L','Computer Organization and Assembly Language Lab',1,'lab','Mr. Saboor'],[3,'CS202','Database Systems',3,'lecture','Mr. Yousaf'],[3,'CS202L','Database Systems Lab',1,'lab','Mr. Yousaf'],[3,'BSH240','Multivariable Calculus',3,'lecture','Mr. Abdul Kabir'],[3,'BSH110X','Professional Practices',3,'lecture','Ms. Shazia'],
      [5,'CS-F26-WDD','Web Design and Development',3,'lecture','Mr. Hasnain'],[5,'CS-F26-WDDL','Web Design and Development Lab',1,'lab','Mr. Saeed'],[5,'CS-F26-IS','Information Security',3,'lecture','Mr. Taseer'],[5,'CS-F26-ISL','Information Security Lab',1,'lab','Mr. Irshad'],[5,'CS-F26-AA','Analysis of Algorithms',3,'lecture','Dr. Shams ur Rahman'],[5,'CS-F26-PAI','Programming for Artificial Intelligence',3,'lecture','Mr. Muneer'],[5,'CS-F26-PAIL','Programming for Artificial Intelligence Lab',1,'lab','Ms. Afifa'],[5,'CS-F26-ML','Machine Learning',3,'lecture','Dr. Inayat'],[5,'CS-F26-MLL','Machine Learning Lab',1,'lab','Dr. Inayat'],[5,'CS-F26-IDS','Introduction to Data Science',3,'lecture','Ms. Spogmay'],[5,'CS-F26-IDSL','Introduction to Data Science Lab',1,'lab','Ms. Spogmay'],[5,'CS-F26-DV','Data Visualization',3,'lecture','Mr. Zaheen'],[5,'CS-F26-DVL','Data Visualization Lab',1,'lab','Mr. Daniyal'],[5,'CS-F26-KRR','Knowledge Representation and Reasoning',3,'lecture','Mr. Muneer'],
      [7,'CS417','Cloud Computing',3,'lecture','Mr. Yousaf'],[7,'CS417L','Cloud Computing Lab',1,'lab','Mr. Yousaf'],[7,'CS306','Compiler Construction',3,'lecture','Mr. Ibraheem'],[7,'CS7XX','Machine Learning',3,'lecture','Dr. Inayat'],[7,'CS7XXL','Machine Learning Lab',1,'lab','Dr. Inayat'],[7,'CSXX7','Internet of Things',3,'lecture','Dr. Shams ur Rahman'],[7,'AI-401','Computer Vision',3,'lecture','Mr. Daniyal'],[7,'AI-401L','Computer Vision Lab',1,'lab','Mr. Daniyal'],[7,'AI-402','Natural Language Processing',3,'lecture','Mr. Zaheen'],[7,'DS-401','Big Data Analytics',3,'lecture','Mr. Zaheen'],[7,'DS-401L','Big Data Analytics Lab',1,'lab','Mr. Zaheen'],[7,'DS-402','Data Visualization',3,'lecture','Mr. Daniyal'],[7,'DS-402L','Data Visualization Lab',1,'lab','Mr. Daniyal'],[7,'BSH-7XX','Human Resource Management',3,'lecture','Dr. Majid'],
    ],
  },
  EE: {
    rooms: [['EE-A004','Lecture Theatre EED A-004','lecture'],['EE-A102','EED Room A102','lecture'],['EE-A103','EED Room A103','lecture'],['EE-A108','PSA Lab EED A108','lab'],['EE-A109','DLD Lab EED A109','lab'],['EE-A110','Control System Lab A110','lab'],['EE-A111','Machine Lab A111','lab'],['EE-A112','Power Electronics Lab A112','lab'],['EE-A113','Communication Lab A113','lab'],['EE-A114','Workshop Lab A114','lab']],
    teachers: ['Dr. Ikram Ullah','Mr. Salman Nasir','Engr. Bilal Khan','Engr. Salman Saleem','Engr. Mian Amir Ayaz','Dr. Fazal Muhammad','Dr. Aimal Daud','Dr. Haseeb Ahmad Khan','Engr. Zaid Yousaf','M. Awais Khan','Dr. Ajmal Farooq','Prof. Dr. Imran Khan','Dr. Gulrukh','Dr. Shayan Tariq Jan','Dr. Jawad Ali'],
    courses: [[3,'BSH-340','Complex Variables and Transforms',3,'lecture','Dr. Ikram Ullah'],[3,'BSH-210','Communication and Presentation Skills',3,'lecture','Mr. Salman Nasir'],[3,'EE-201','Digital Logic Design',3,'lecture','Engr. Bilal Khan'],[3,'EE-201L','Digital Logic Design Lab',1,'lab','Engr. Salman Saleem'],[3,'EE-203','Data Structures and Algorithms',3,'lecture','Engr. Mian Amir Ayaz'],[3,'EE-203L','Data Structures and Algorithms Lab',1,'lab','Engr. Mian Amir Ayaz'],[3,'EE-204','Electrical Network Analysis',3,'lecture','Dr. Fazal Muhammad'],[3,'EE-204L','Electrical Network Analysis Lab',1,'lab','Engr. Bilal Khan'],[5,'EE-302','Electromagnetic Field Theory',3,'lecture','Dr. Aimal Daud'],[5,'EE-303','Communication Systems',3,'lecture','Dr. Haseeb Ahmad Khan'],[5,'EE-303L','Communication Systems Lab',1,'lab','Dr. Haseeb Ahmad Khan'],[5,'EE-304','Linear Control System',3,'lecture','Dr. Aimal Daud'],[5,'EE-304L','Linear Control System Lab',1,'lab','Dr. Aimal Daud'],[5,'EE-301','Electrical Machines',3,'lecture','Engr. Zaid Yousaf'],[5,'EE-301L','Electrical Machines Lab',1,'lab','Engr. Bilal Khan'],[5,'ME-305','Engineering Mechanics',3,'lecture','M. Awais Khan'],[7,'EE-405','Power Electronics',3,'lecture','Dr. Ajmal Farooq'],[7,'EE-405L','Power Electronics Lab',1,'lab','Dr. Ajmal Farooq'],[7,'EE-413','Digital Signal Processing',3,'lecture','Prof. Dr. Imran Khan'],[7,'EE-413L','Digital Signal Processing Lab',1,'lab','Dr. Jawad Ali'],[7,'EE-F26-HVE','High Voltage Engineering',3,'lecture','Dr. Gulrukh'],[7,'EE-F26-HVEL','High Voltage Engineering Lab',1,'lab','Dr. Gulrukh'],[7,'EE-401','Instrumentation and Measurements',3,'lecture','Dr. Shayan Tariq Jan'],[7,'EE-401L','Instrumentation and Measurements Lab',1,'lab','Dr. Shayan Tariq Jan'],[7,'EE-F26-DC','Digital Communications',3,'lecture','Dr. Jawad Ali'],[7,'EE-F26-DCL','Digital Communications Lab',1,'lab','Dr. Jawad Ali']],
  },
  MECH: {
    rooms: [['ME-01','Mechanical Room ME-01','lecture'],['ME-02','Mechanical Room ME-02','lecture'],['ME-03','Mechanical Room ME-03','lecture'],['ME-04','Mechanical Room ME-04','lecture'],['ME-DRAW','Drawing and CAD Lab','lab'],['ME-PHYS','Physics Lab','lab'],['ME-EM','Engineering Mechanics Lab','lab'],['ME-FLUID','Mechanical Fluid Lab','lab'],['ME-CAD','Mechanical CAD Lab','lab'],['ME-VIB','Vibrations Lab','lab'],['ME-FYP','Mechanical FYP Room','lecture']],
    teachers: ['Engr. Zia Ur Rehman','Engr. Mushaf Ur Rehman Khan','Engr. Malik Sarmad Zahid','Dr. Muhammad Shakeel','Mr. Salman','Engr. Muhammad Awais Khan','Engr. Muhammad Arsalan','Engr. Faiq Said','Dr. Asad Ullah','Engr. Nasir Akbar','Engr. Abdul Hameed Khan','Engr. Afnan H. Khan'],
    courses: [[1,'ME101','Engineering Drawing and Graphics',2,'lecture','Engr. Zia Ur Rehman'],[1,'ME101L','Engineering Drawing and Graphics Lab',1,'lab','Engr. Mushaf Ur Rehman Khan'],[1,'CS101-ME','Application of ICT',2,'lecture','Engr. Malik Sarmad Zahid'],[1,'CS101L-ME','Application of ICT Lab',1,'lab','Dr. Muhammad Shakeel'],[1,'BSH101','Islamic Studies',2,'lecture','Mr. Muhammad Younas'],[1,'BSH106','Functional English',3,'lecture','Mr. Salman'],[1,'BSH120','Applied Physics',2,'lecture','Engr. Muhammad Awais Khan'],[1,'BSH120L','Applied Physics Lab',1,'lab','Engr. Mushaf Ur Rehman Khan'],[1,'BSH130','Calculus and Analytical Geometry',3,'lecture','Dr. Qaiser'],[3,'ME201','Engineering Mechanics II',2,'lecture','Engr. Muhammad Arsalan'],[3,'ME201L','Engineering Mechanics Lab',1,'lab','Engr. Faiq Said'],[3,'ME202','Mechanics of Materials I',3,'lecture','Dr. Asad Ullah'],[3,'ME203','Thermodynamics I',3,'lecture','Engr. Zia Ur Rehman'],[3,'CS102-ME','Computer Programming',2,'lecture','Dr. Hamid Ullah'],[3,'CS102L-ME','Computer Programming Lab',1,'lab','Dr. Faheem Ullah'],[3,'BSH232-ME','Complex Variables and Transforms',3,'lecture','Mr. Abdul Kabir'],[3,'BSH108','Ideology and Constitution of Pakistan',2,'lecture','Ms. Shazia'],[3,'BSH206','Fehm ul Quran II',1,'lecture','Mr. Muhammad Younas'],[5,'ME301','Mechanics of Machines',2,'lecture','Engr. Nasir Akbar'],[5,'ME302','Fluid Mechanics II',2,'lecture','Engr. Zia Ur Rehman'],[5,'ME302L','Fluid Mechanics II Lab',1,'lab','Engr. Abdul Hameed Khan'],[5,'ME303','Machine Design I',3,'lecture','Engr. Malik Sarmad Zahid'],[5,'ME304','Instrumentation and Measurement',2,'lecture','Engr. Nasir Akbar'],[5,'CS3XX','Applied Artificial Intelligence and Machine Learning',2,'lecture','Engr. Muhammad Arsalan'],[5,'CS3XXL','Applied Artificial Intelligence and Machine Learning Lab',1,'lab','Engr. Muhammad Arsalan'],[5,'ME305-ME','Heat and Mass Transfer',3,'lecture','Engr. Afnan H. Khan'],[5,'BSH408','Organizational Behaviour',2,'lecture','Engr. Afnan H. Khan'],[7,'ME401','Mechanical Vibrations',3,'lecture','Engr. Nasir Akbar'],[7,'ME425','Maintenance Engineering',2,'lecture','Dr. Muhammad Shakeel'],[7,'ME402','Internal Combustion Engines',3,'lecture','Engr. Malik Sarmad Zahid'],[7,'ME401L','Mechanisms and Mechanical Vibrations Lab',1,'lab','Engr. Abdul Hameed Khan'],[7,'BSH234','Numerical Computation',2,'lecture','Dr. Shazia Habib'],[7,'BSH234L','Numerical Computation Lab',1,'lab','Engr. Faiq Said'],[7,'CE117','Occupational Health and Safety',1,'lecture','Engr. Afnan H. Khan']],
  },
};

const visitingHomes = new Map([
  ['Dr. Qaiser','CS'],['Dr. Shazia Habib','CS'],['Mr. Abdul Kabir','CS'],['Dr. Hamid Ullah','CS'],['Dr. Faheem Ullah','CS'],['Ms. Shazia','CS'],['Mr. Muhammad Younas','AI'],
]);

async function run() {
  if (!organizationId) throw new Error('Pass the verified organization ID and optionally --apply.');
  await migrateApplication(db);
  const client = await db.connect();
  const counts = { departments: 0, semesters: 0, sections: 0, rooms: 0, teachers: 0, courses: 0, qualifications: 0 };
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('iridai.tenant_id',$1,true)", [organizationId]);
    const org = await client.query('SELECT name FROM organization WHERE id=$1 FOR UPDATE', [organizationId]);
    if (org.rows[0]?.name !== 'UET Mardan') throw new Error('Organization identity does not match UET Mardan.');
    const departments = new Map((await client.query('SELECT code,id FROM departments WHERE organization_id=$1 AND archived_at IS NULL',[organizationId])).rows.map(x => [x.code,x.id]));
    for (const code of Object.keys(resources)) if (!departments.has(code)) throw new Error(`Missing department ${code}.`);
    const semesters = new Map();
    for (const [code, departmentId] of departments) {
      for (let level=1; level<=8; level++) {
        const name = `${level}${level===1?'st':level===2?'nd':level===3?'rd':'th'}`;
        const type = level % 2 ? 'fall' : 'spring';
        const dates = type === 'fall' ? ['2026-08-28','2026-12-31'] : ['2027-01-20','2027-05-20'];
        let row = await client.query('SELECT id FROM academic_semesters WHERE department_id=$1 AND academic_level=$2 AND archived_at IS NULL',[departmentId,level]);
        if (!row.rowCount) row = await client.query(`INSERT INTO academic_semesters(id,organization_id,department_id,name,semester_type,starts_on,ends_on,academic_level) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(department_id,name) DO UPDATE SET academic_level=EXCLUDED.academic_level RETURNING id`,[randomUUID(),organizationId,departmentId,name,type,...dates,level]), counts.semesters++;
        semesters.set(`${code}:${level}`,row.rows[0].id);
        const section = await client.query(`INSERT INTO academic_sections(id,organization_id,department_id,semester_id,code) VALUES($1,$2,$3,$4,'A') ON CONFLICT(semester_id,code) DO NOTHING RETURNING id`,[randomUUID(),organizationId,departmentId,row.rows[0].id]);
        counts.sections += section.rowCount;
      }
    }
    const teachers = new Map();
    async function ensureTeacher(name, requestedHome) {
      const home = visitingHomes.get(name) || requestedHome;
      const key = `${home}:${name.toLowerCase()}`;
      if (teachers.has(key)) return teachers.get(key);
      const departmentId = departments.get(home);
      let row = await client.query(`SELECT t.id FROM teachers t JOIN people p ON p.id=t.person_id WHERE t.organization_id=$1 AND t.department_id=$2 AND lower(p.name)=lower($3) AND t.archived_at IS NULL`,[organizationId,departmentId,name]);
      if (!row.rowCount) {
        const personId=randomUUID(); const teacherId=randomUUID();
        await client.query(`INSERT INTO people(id,organization_id,department_id,person_type,name,enrollment_status,custom_values) VALUES($1,$2,$3,'faculty',$4,'not_enrolled',$5::jsonb)`,[personId,organizationId,departmentId,name,JSON.stringify({ source:'Fall 2026 timetable import', biometricEnrollment:false })]);
        await client.query(`INSERT INTO teachers(id,organization_id,department_id,person_id,user_id,specialization) VALUES($1,$2,$3,$4,NULL,'Scheduling record - biometric enrollment pending')`,[teacherId,organizationId,departmentId,personId]);
        row={rows:[{id:teacherId}]}; counts.teachers++;
      }
      teachers.set(key,row.rows[0].id); return row.rows[0].id;
    }
    for (const [code,data] of Object.entries(resources)) {
      const departmentId=departments.get(code);
      for (const name of data.teachers) await ensureTeacher(name,code);
      for (const [roomCode,name,type] of data.rooms) {
        const inserted=await client.query(`INSERT INTO rooms(id,organization_id,department_id,code,name,capacity,room_type) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(organization_id,code) DO NOTHING RETURNING id`,[randomUUID(),organizationId,departmentId,roomCode,name,type==='lab'?30:60,type]); counts.rooms+=inserted.rowCount;
      }
      for (const [level,courseCode,title,credits,type,teacherName] of data.courses) {
        let course=await client.query(`INSERT INTO courses(id,organization_id,department_id,code,title,credit_hours,delivery_type,semester_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(department_id,code) DO NOTHING RETURNING id`,[randomUUID(),organizationId,departmentId,courseCode,title,credits,type,semesters.get(`${code}:${level}`)]); counts.courses+=course.rowCount;
        if (!course.rowCount) course=await client.query('SELECT id FROM courses WHERE department_id=$1 AND code=$2 AND archived_at IS NULL',[departmentId,courseCode]);
        const teacherId=await ensureTeacher(teacherName,code);
        const qualification=await client.query(`INSERT INTO teacher_course_qualifications(teacher_id,course_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING teacher_id`,[teacherId,course.rows[0].id]); counts.qualifications+=qualification.rowCount;
      }
    }
    // Explicit room-sharing grants found in the supplied timetables.
    const grants=[['CIV-COMP','AI'],['CS-COMP','AI'],['CS-AIDS','MDSWE'],['CS-AIDS','AI'],['CS-COMP','MDSWE']];
    for (const [roomCode,borrower] of grants) await client.query(`INSERT INTO room_department_grants(room_id,department_id) SELECT r.id,$3 FROM rooms r WHERE r.organization_id=$1 AND r.code=$2 ON CONFLICT(room_id,department_id) DO UPDATE SET revoked_at=NULL`,[organizationId,roomCode,departments.get(borrower)]);
    const actor = await client.query(`SELECT "userId" FROM member WHERE "organizationId"=$1 AND role IN ('owner','org_admin') ORDER BY "createdAt" LIMIT 1`, [organizationId]);
    if (!actor.rowCount) throw new Error('An organization administrator is required to attribute the import.');
    await client.query(`INSERT INTO tenant_audit_events(organization_id,actor_user_id,action,target_type,target_id,after_values,reason)
      SELECT $1,$2,'IMPORT_ACADEMIC_RESOURCES','academic_catalog','fall-2026-resource-import-v1',$3::jsonb,$4
      WHERE NOT EXISTS(SELECT 1 FROM tenant_audit_events WHERE organization_id=$1 AND target_type='academic_catalog' AND target_id='fall-2026-resource-import-v1')`,
      [organizationId,actor.rows[0].userId,JSON.stringify({ departments:Object.keys(resources), imagesPersisted:false, biometricEnrollmentCreated:false }), 'Imported from department Fall 2026 timetable documents supplied by the organization administrator.']);
    if (apply) await client.query('COMMIT'); else await client.query('ROLLBACK');
    const report = apply ? (await client.query(`SELECT d.code,
      (SELECT count(*)::int FROM rooms r WHERE r.department_id=d.id AND r.archived_at IS NULL) rooms,
      (SELECT count(*)::int FROM courses c WHERE c.department_id=d.id AND c.archived_at IS NULL) courses,
      (SELECT count(*)::int FROM teachers t WHERE t.department_id=d.id AND t.archived_at IS NULL) teachers,
      (SELECT count(*)::int FROM academic_semesters s WHERE s.department_id=d.id AND s.archived_at IS NULL) semesters,
      (SELECT count(*)::int FROM academic_sections a WHERE a.department_id=d.id AND a.archived_at IS NULL) sections
      FROM departments d WHERE d.organization_id=$1 AND d.archived_at IS NULL ORDER BY d.code`, [organizationId])).rows : [];
    console.log(JSON.stringify({ applied:apply, counts, report }));
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
}

try { await run(); } catch (error) { console.error(error.code ? `Import failed (${error.code}).` : error.message); process.exitCode=1; } finally { await db.end(); }
