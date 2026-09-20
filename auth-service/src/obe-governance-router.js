import { randomUUID } from "node:crypto";
import { Router } from "express";
import { db } from "./db.js";
import { aggregateProgramAttainment, validateCourseSpecification, validateCqi, validateEvidence, validateModeration, validateProgramVersion } from "./obe-governance.js";

const fail = (status, message) => Object.assign(new Error(message), { status });
const route = (handler) => async (req, res, next) => { try { await handler(req, res); } catch (error) { if (error.status) res.status(error.status).json({ error: { message: error.message } }); else if (["22P02", "23503", "23505"].includes(error.code)) res.status(error.code === "23505" ? 409 : 400).json({ error: { message: "The OBE record conflicts with existing data or contains an invalid identifier." } }); else next(error); } };
const json = (value) => JSON.stringify(value);

function membership(req) {
  const value = req.actor.memberships[0];
  if (!value || !value.obeEnabled || !["owner", "org_admin", "department_admin", "teacher"].includes(value.role)) throw fail(403, "OBE access is not active for this account.");
  return value;
}
function requireAdministrator(req) {
  const value = membership(req);
  if (!["owner", "org_admin", "department_admin"].includes(value.role)) throw fail(403, "An institution or department administrator must perform this action.");
  return value;
}
async function permittedDepartment(req, departmentId) {
  const m = requireAdministrator(req);
  if (["owner", "org_admin"].includes(m.role)) return m;
  const result = await db.query("SELECT 1 FROM department_admin_assignments WHERE member_id=$1 AND department_id=$2", [m.memberId, departmentId]);
  if (!result.rowCount) throw fail(403, "This department is outside your assigned scope.");
  return m;
}
async function scopedOffering(req, id, client = db) {
  const m = membership(req);
  const result = await client.query(`SELECT co.* FROM course_offerings co JOIN teachers t ON t.id=co.teacher_id
    WHERE co.id=$1 AND co.organization_id=$2 AND co.archived_at IS NULL AND
    ($3 IN ('owner','org_admin') OR ($3='teacher' AND t.user_id=$4) OR ($3='department_admin' AND co.department_id IN (SELECT department_id FROM department_admin_assignments WHERE member_id=$5)))`, [id, m.organizationId, m.role, req.actor.user.id, m.memberId]);
  if (!result.rowCount) throw fail(404, "Course offering not found in your scope.");
  return result.rows[0];
}
async function inTransaction(work) {
  const client = await db.connect();
  try { await client.query("BEGIN"); const result = await work(client); await client.query("COMMIT"); return result; }
  catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}
async function audit(client, req, departmentId, action, targetType, targetId, after, reason = null) {
  await client.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,after_values,reason)
    VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8)`, [membership(req).organizationId, departmentId, req.actor.user.id, action, targetType, targetId, json(after), reason]);
}

export function createObeGovernanceRouter() {
  const router = Router();

  router.get("/academics/obe/governance", route(async (req, res) => {
    const m = membership(req);
    const params = [m.organizationId, m.role, m.memberId, req.actor.user.id];
    const departmentScope = `organization_id=$1 AND archived_at IS NULL AND ($2 IN ('owner','org_admin') OR id IN (SELECT department_id FROM department_admin_assignments WHERE member_id=$3) OR ($2='teacher' AND id IN (SELECT department_id FROM teachers WHERE user_id=$4 AND archived_at IS NULL)))`;
    const [departments, courses, programs, versions, specifications] = await Promise.all([
      db.query(`SELECT id,code,name FROM departments WHERE ${departmentScope} ORDER BY name`, params),
      db.query(`SELECT id,department_id,code,title FROM courses WHERE organization_id=$1 AND archived_at IS NULL AND ($2 IN ('owner','org_admin') OR department_id IN (SELECT department_id FROM department_admin_assignments WHERE member_id=$3) OR ($2='teacher' AND department_id IN (SELECT department_id FROM teachers WHERE user_id=$4 AND archived_at IS NULL))) ORDER BY code`, params),
      db.query(`SELECT p.*,d.name department_name FROM obe_programs p JOIN departments d ON d.id=p.department_id WHERE p.organization_id=$1 AND p.archived_at IS NULL AND ($2 IN ('owner','org_admin') OR p.department_id IN (SELECT department_id FROM department_admin_assignments WHERE member_id=$3) OR ($2='teacher' AND p.department_id IN (SELECT department_id FROM teachers WHERE user_id=$4 AND archived_at IS NULL))) ORDER BY p.name`, params),
      db.query(`SELECT v.*,p.code program_code,p.name program_name FROM obe_program_versions v JOIN obe_programs p ON p.id=v.program_id WHERE v.organization_id=$1 AND ($2 IN ('owner','org_admin') OR p.department_id IN (SELECT department_id FROM department_admin_assignments WHERE member_id=$3) OR ($2='teacher' AND p.department_id IN (SELECT department_id FROM teachers WHERE user_id=$4 AND archived_at IS NULL))) ORDER BY v.created_at DESC`, params),
      db.query(`SELECT s.id,s.course_id,s.program_version_id,s.version,s.state,s.specification,s.source,s.created_at,c.code course_code,c.title course_title FROM obe_course_specifications s JOIN courses c ON c.id=s.course_id WHERE s.organization_id=$1 AND ($2 IN ('owner','org_admin') OR s.department_id IN (SELECT department_id FROM department_admin_assignments WHERE member_id=$3) OR ($2='teacher' AND s.department_id IN (SELECT department_id FROM teachers WHERE user_id=$4 AND archived_at IS NULL))) ORDER BY s.created_at DESC`, params),
    ]);
    res.json({ role: m.role, departments: departments.rows, courses: courses.rows, programs: programs.rows, programVersions: versions.rows, courseSpecifications: specifications.rows });
  }));

  router.post("/academics/obe/programs", route(async (req, res) => {
    const { departmentId, code, name, awardLevel } = req.body || {};
    const m = await permittedDepartment(req, departmentId);
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(code || "") || !name?.trim() || !awardLevel?.trim()) throw fail(400, "Program code, name, and award level are required.");
    const id = randomUUID();
    await inTransaction(async (client) => { await client.query("INSERT INTO obe_programs(id,organization_id,department_id,code,name,award_level,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)", [id,m.organizationId,departmentId,code.trim(),name.trim(),awardLevel.trim(),req.actor.user.id]); await audit(client, req, departmentId, "CREATE_OBE_PROGRAM", "obe_program", id, { code, name, awardLevel }); });
    res.status(201).json({ id });
  }));

  router.post("/academics/obe/programs/:programId/versions", route(async (req, res) => {
    const program = (await db.query("SELECT * FROM obe_programs WHERE id=$1 AND organization_id=$2 AND archived_at IS NULL", [req.params.programId, membership(req).organizationId])).rows[0];
    if (!program) throw fail(404, "Program not found.");
    await permittedDepartment(req, program.department_id);
    const value = validateProgramVersion(req.body);
    const result = await inTransaction(async (client) => {
      const next = (await client.query("SELECT COALESCE(MAX(version),0)+1 version FROM obe_program_versions WHERE program_id=$1", [program.id])).rows[0].version;
      const id = randomUUID();
      await client.query("INSERT INTO obe_program_versions(id,organization_id,program_id,version,effective_from,source,peos,plos,curriculum,created_by) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb,$10)", [id,program.organization_id,program.id,next,value.effectiveFrom,value.source,json(value.peos),json(value.plos),json(value.curriculum),req.actor.user.id]);
      await audit(client, req, program.department_id, "CREATE_PROGRAM_VERSION", "obe_program_version", id, { version: next }); return { id, version: next };
    });
    res.status(201).json(result);
  }));

  router.post("/academics/obe/program-versions/:versionId/publish", route(async (req, res) => {
    const record = (await db.query("SELECT v.*,p.department_id FROM obe_program_versions v JOIN obe_programs p ON p.id=v.program_id WHERE v.id=$1 AND v.organization_id=$2", [req.params.versionId,membership(req).organizationId])).rows[0];
    if (!record) throw fail(404, "Program version not found.");
    await permittedDepartment(req, record.department_id);
    if (record.state !== "draft") throw fail(409, "Only a draft program version can be published.");
    await inTransaction(async (client) => { await client.query("UPDATE obe_program_versions SET state='published',approved_by=$1,published_at=NOW() WHERE id=$2", [req.actor.user.id,record.id]); await audit(client, req, record.department_id, "PUBLISH_PROGRAM_VERSION", "obe_program_version", record.id, { state: "published" }, req.body?.reason || null); });
    res.json({ published: true });
  }));

  router.post("/academics/obe/course-specifications", route(async (req, res) => {
    const course = (await db.query("SELECT * FROM courses WHERE id=$1 AND organization_id=$2 AND archived_at IS NULL", [req.body?.courseId,membership(req).organizationId])).rows[0];
    if (!course) throw fail(404, "Course not found.");
    await permittedDepartment(req, course.department_id);
    const programVersion = (await db.query("SELECT v.* FROM obe_program_versions v JOIN obe_programs p ON p.id=v.program_id WHERE v.id=$1 AND v.organization_id=$2 AND p.department_id=$3 AND v.state='published'", [req.body.programVersionId,course.organization_id,course.department_id])).rows[0];
    if (!programVersion) throw fail(400, "Select a published program version for this department.");
    const specification = validateCourseSpecification(req.body.specification, programVersion.plos.map((x) => x.code));
    const result = await inTransaction(async (client) => { const next=(await client.query("SELECT COALESCE(MAX(version),0)+1 version FROM obe_course_specifications WHERE course_id=$1 AND program_version_id=$2",[course.id,programVersion.id])).rows[0].version; const id=randomUUID(); await client.query("INSERT INTO obe_course_specifications(id,organization_id,department_id,course_id,program_version_id,version,specification,source,created_by) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)",[id,course.organization_id,course.department_id,course.id,programVersion.id,next,json(specification),req.body.source,req.actor.user.id]); await audit(client,req,course.department_id,"CREATE_COURSE_SPECIFICATION","obe_course_specification",id,{version:next}); return {id,version:next}; });
    res.status(201).json(result);
  }));

  router.post("/academics/obe/course-specifications/:specificationId/approve", route(async (req, res) => {
    const record=(await db.query("SELECT * FROM obe_course_specifications WHERE id=$1 AND organization_id=$2",[req.params.specificationId,membership(req).organizationId])).rows[0];
    if(!record) throw fail(404,"Course specification not found."); await permittedDepartment(req,record.department_id);
    if(record.state!=="draft") throw fail(409,"Only a draft course specification can be approved.");
    await inTransaction(async(client)=>{await client.query("UPDATE obe_course_specifications SET state='approved',approved_by=$1,approved_at=NOW() WHERE id=$2",[req.actor.user.id,record.id]);await audit(client,req,record.department_id,"APPROVE_COURSE_SPECIFICATION","obe_course_specification",record.id,{state:"approved"},req.body?.reason||null);}); res.json({approved:true});
  }));

  router.put("/academics/offerings/:id/obe/course-specification", route(async (req,res)=>{
    const m=requireAdministrator(req); const offering=(await db.query("SELECT * FROM course_offerings WHERE id=$1 AND organization_id=$2 AND archived_at IS NULL",[req.params.id,m.organizationId])).rows[0];
    if(!offering) throw fail(404,"Course offering not found."); await permittedDepartment(req,offering.department_id);
    const spec=(await db.query("SELECT id FROM obe_course_specifications WHERE id=$1 AND organization_id=$2 AND department_id=$3 AND course_id=$4 AND state='approved'",[req.body.specificationId,m.organizationId,offering.department_id,offering.course_id])).rows[0];
    if(!spec) throw fail(400,"Select an approved specification for this course.");
    const used=(await db.query("SELECT EXISTS(SELECT 1 FROM obe_course_files WHERE offering_id=$1) used",[offering.id])).rows[0].used; if(used) throw fail(409,"The course specification is locked after the course file is created.");
    await db.query("UPDATE course_offerings SET obe_course_specification_id=$1 WHERE id=$2",[spec.id,offering.id]); res.json({saved:true});
  }));

  router.get("/academics/offerings/:id/obe/governance", route(async(req,res)=>{
    const m=membership(req); await scopedOffering(req, req.params.id); const offering=(await db.query(`SELECT co.*,c.code course_code,c.title course_title,tp.name teacher_name,spec.specification,spec.version specification_version,pv.plos,pv.peos,pv.version program_version
      FROM course_offerings co JOIN courses c ON c.id=co.course_id JOIN teachers t ON t.id=co.teacher_id JOIN people tp ON tp.id=t.person_id LEFT JOIN obe_course_specifications spec ON spec.id=co.obe_course_specification_id LEFT JOIN obe_program_versions pv ON pv.id=spec.program_version_id
      WHERE co.id=$1 AND co.organization_id=$2 AND co.archived_at IS NULL`,[req.params.id,m.organizationId])).rows[0];
    if(!offering) throw fail(404,"Course offering not found.");
    const [evidence,cqi,moderations]=await Promise.all([db.query("SELECT * FROM obe_evidence_items WHERE organization_id=$1 AND offering_id=$2 ORDER BY created_at DESC",[m.organizationId,offering.id]),db.query("SELECT * FROM obe_cqi_actions WHERE organization_id=$1 AND offering_id=$2 ORDER BY created_at DESC",[m.organizationId,offering.id]),db.query("SELECT * FROM obe_assessment_moderations WHERE organization_id=$1 AND offering_id=$2 ORDER BY created_at DESC",[m.organizationId,offering.id])]);
    res.json({offering:{id:offering.id,courseCode:offering.course_code,courseTitle:offering.course_title,teacherName:offering.teacher_name},courseSpecification:offering.specification||null,specificationVersion:offering.specification_version||null,programVersion:offering.program_version||null,peos:offering.peos||[],plos:offering.plos||[],evidence:evidence.rows,cqi:cqi.rows,moderations:moderations.rows});
  }));

  router.post("/academics/offerings/:id/obe/evidence", route(async(req,res)=>{const m=membership(req);const offering=await scopedOffering(req,req.params.id);const value=validateEvidence(req.body);const id=randomUUID();await db.query("INSERT INTO obe_evidence_items(id,organization_id,department_id,offering_id,evidence_type,title,reference,content_hash,metadata,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)",[id,m.organizationId,offering.department_id,offering.id,value.evidenceType,value.title,value.reference,value.contentHash,json(value.metadata),req.actor.user.id]);res.status(201).json({id});}));
  router.post("/academics/offerings/:id/obe/cqi", route(async(req,res)=>{const m=membership(req);const offering=await scopedOffering(req,req.params.id);const value=validateCqi(req.body),id=randomUUID();await db.query("INSERT INTO obe_cqi_actions(id,organization_id,department_id,offering_id,outcome_code,root_cause,action,due_on,success_measure,baseline,evidence_ids,proposed_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12)",[id,m.organizationId,offering.department_id,offering.id,value.outcomeCode,value.rootCause,value.action,value.dueOn,value.successMeasure,json(value.baseline),value.evidenceIds,req.actor.user.id]);res.status(201).json({id});}));
  router.put("/academics/offerings/:id/obe/cqi/:actionId", route(async(req,res)=>{const m=requireAdministrator(req);const offering=await scopedOffering(req,req.params.id);await permittedDepartment(req,offering.department_id);const current=(await db.query("SELECT * FROM obe_cqi_actions WHERE id=$1 AND offering_id=$2 AND organization_id=$3",[req.params.actionId,offering.id,m.organizationId])).rows[0];if(!current)throw fail(404,"CQI action not found.");const transitions={proposed:["approved"],approved:["in_progress"],in_progress:["verification"],verification:["effective","ineffective"],effective:["closed"],ineffective:["in_progress"]};if(!transitions[current.state]?.includes(req.body?.state))throw fail(409,"Invalid CQI state transition.");if(["effective","ineffective","closed"].includes(req.body.state)&&(!req.body.followUp||typeof req.body.followUp!=="object"))throw fail(400,"Effectiveness decisions require follow-up evidence.");await db.query("UPDATE obe_cqi_actions SET state=$1,follow_up=COALESCE($2::jsonb,follow_up),approved_by=CASE WHEN $1='approved' THEN $3 ELSE approved_by END,updated_at=NOW() WHERE id=$4",[req.body.state,req.body.followUp?json(req.body.followUp):null,req.actor.user.id,current.id]);res.json({saved:true,state:req.body.state});}));
  router.post("/academics/offerings/:id/obe/moderations", route(async(req,res)=>{const m=requireAdministrator(req);const offering=(await db.query("SELECT * FROM course_offerings WHERE id=$1 AND organization_id=$2",[req.params.id,m.organizationId])).rows[0];if(!offering)throw fail(404,"Course offering not found.");await permittedDepartment(req,offering.department_id);const value=validateModeration(req.body);if(req.actor.user.id===req.body?.preparedBy)throw fail(409,"The moderator must be different from the assessment preparer.");const file=(await db.query("SELECT revision FROM obe_course_files WHERE offering_id=$1",[offering.id])).rows[0];if(!file)throw fail(409,"Save the course file before moderation.");const id=randomUUID();await db.query("INSERT INTO obe_assessment_moderations(id,organization_id,offering_id,revision,stage,decision,checklist,reason,moderated_by) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9) ON CONFLICT(offering_id,revision,stage) DO UPDATE SET decision=EXCLUDED.decision,checklist=EXCLUDED.checklist,reason=EXCLUDED.reason,moderated_by=EXCLUDED.moderated_by,created_at=NOW()",[id,m.organizationId,offering.id,file.revision,value.stage,value.decision,json(value.checklist),value.reason,req.actor.user.id]);res.status(201).json({saved:true});}));

  router.get("/academics/obe/programs/:programId/attainment", route(async(req,res)=>{const m=membership(req);const program=(await db.query("SELECT * FROM obe_programs WHERE id=$1 AND organization_id=$2",[req.params.programId,m.organizationId])).rows[0];if(!program)throw fail(404,"Program not found.");const rows=(await db.query(`SELECT f.approval_snapshot,s.specification FROM obe_course_files f JOIN course_offerings co ON co.id=f.offering_id JOIN obe_course_specifications s ON s.id=co.obe_course_specification_id JOIN obe_program_versions pv ON pv.id=s.program_version_id WHERE pv.program_id=$1 AND f.state='approved'`,[program.id])).rows;const contributions=[];for(const row of rows){for(const result of row.approval_snapshot?.attainment?.clos||[]){if(result.percentage===null)continue;const clo=row.specification?.clos?.find((item)=>item.code===result.code);for(const mapping of clo?.mappings||[])contributions.push({ploCode:mapping.ploCode,percentage:result.percentage,weight:mapping.strength});}}res.json({program:{id:program.id,code:program.code,name:program.name},results:aggregateProgramAttainment(contributions,Number(req.query.target||60)),note:"Weighted approved course contributions; institutional reviewers retain final authority."});}));
  return router;
}
