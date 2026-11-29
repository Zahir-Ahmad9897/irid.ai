import { createHash, randomUUID } from "node:crypto";
import { Router } from "express";
import { db } from "./db.js";
import { aggregateProgramAttainment, analyzeLongitudinalAttainment, validateAccreditationReference, validateCourseSpecification, validateCqi, validateEvidence, validateModeration, validateProgramVersion } from "./obe-governance.js";
import { evaluateAgentResult, validateEvaluationExpectations, validateEvaluationPayload } from "./obe-evaluation.js";
import { runLangGraphObeAgents } from "./obe-agent-client.js";

const fail = (status, message) => Object.assign(new Error(message), { status });
// 22007/22008 invalid date/time, 23514 CHECK violation: client data the DB rejected.
const CLIENT_DATA_ERRORS = ["22P02", "22007", "22008", "23503", "23505", "23514"];
const route = (handler) => async (req, res, next) => { try { await handler(req, res); } catch (error) { if (error.status) res.status(error.status).json({ error: { message: error.message } }); else if (CLIENT_DATA_ERRORS.includes(error.code)) res.status(error.code === "23505" ? 409 : 400).json({ error: { message: "The OBE record conflicts with existing data or contains an invalid identifier." } }); else next(error); } };
const json = (value) => JSON.stringify(value);
function parseInput(validator, ...values) {
  try { return validator(...values); }
  catch (error) { throw fail(400, error.message); }
}
function requireReason(body, action) {
  const reason = String(body?.reason || "").trim();
  if (reason.length < 5 || reason.length > 500) throw fail(400, `Provide a reason between 5 and 500 characters to ${action}.`);
  return reason;
}
// Separation of duties: whoever drafted a governed OBE record cannot also authorise it.
function requireIndependentApprover(req, authorUserId, message) {
  if (authorUserId === req.actor.user.id) throw fail(409, message);
}
function boundedSource(value) {
  const source = typeof value === "string" ? value.trim() : "";
  if (!source || source.length > 2000) throw fail(400, "An approved source of at most 2000 characters is required.");
  return source;
}
function programTarget(req) {
  if (req.query.target === undefined || req.query.target === "") return 60;
  const target = Number(req.query.target);
  if (!Number.isFinite(target) || target < 0 || target > 100) throw fail(400, "Program attainment target must be a number from 0 to 100.");
  return target;
}
const PROGRAM_SCOPE = `($3 IN ('owner','org_admin') OR department_id IN (SELECT department_id FROM department_admin_assignments WHERE member_id=$4) OR ($3='teacher' AND department_id IN (SELECT department_id FROM teachers WHERE user_id=$5 AND archived_at IS NULL)))`;
async function scopedProgram(req, programId) {
  const m = membership(req);
  const result = await db.query(`SELECT * FROM obe_programs WHERE id=$1 AND organization_id=$2 AND archived_at IS NULL AND ${PROGRAM_SCOPE}`, [programId, m.organizationId, m.role, m.memberId, req.actor.user.id]);
  if (!result.rowCount) throw fail(404, "Program not found.");
  return result.rows[0];
}
// CQI must name an outcome the offering actually defines (course file or governed specification).
async function offeringOutcomeCodes(offering) {
  const [file, spec] = await Promise.all([
    db.query("SELECT document FROM obe_course_files WHERE offering_id=$1 AND organization_id=$2", [offering.id, offering.organization_id]),
    offering.obe_course_specification_id
      ? db.query("SELECT s.specification,pv.plos FROM obe_course_specifications s JOIN obe_program_versions pv ON pv.id=s.program_version_id WHERE s.id=$1 AND s.organization_id=$2", [offering.obe_course_specification_id, offering.organization_id])
      : { rows: [] },
  ]);
  const codes = new Set();
  for (const item of [...(file.rows[0]?.document?.clos || []), ...(file.rows[0]?.document?.plos || []), ...(spec.rows[0]?.specification?.clos || []), ...(spec.rows[0]?.plos || [])])
    if (item?.code) codes.add(item.code);
  return codes;
}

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
    const [departments, courses, programs, versions, specifications, accreditationReferences, evaluationCases, evaluationSources, evaluationRuns] = await Promise.all([
      db.query(`SELECT id,code,name FROM departments WHERE ${departmentScope} ORDER BY name`, params),
      db.query(`SELECT id,department_id,code,title FROM courses WHERE organization_id=$1 AND archived_at IS NULL AND ($2 IN ('owner','org_admin') OR department_id IN (SELECT department_id FROM department_admin_assignments WHERE member_id=$3) OR ($2='teacher' AND department_id IN (SELECT department_id FROM teachers WHERE user_id=$4 AND archived_at IS NULL))) ORDER BY code`, params),
      db.query(`SELECT p.*,d.name department_name FROM obe_programs p JOIN departments d ON d.id=p.department_id WHERE p.organization_id=$1 AND p.archived_at IS NULL AND ($2 IN ('owner','org_admin') OR p.department_id IN (SELECT department_id FROM department_admin_assignments WHERE member_id=$3) OR ($2='teacher' AND p.department_id IN (SELECT department_id FROM teachers WHERE user_id=$4 AND archived_at IS NULL))) ORDER BY p.name`, params),
      db.query(`SELECT v.*,p.code program_code,p.name program_name FROM obe_program_versions v JOIN obe_programs p ON p.id=v.program_id WHERE v.organization_id=$1 AND ($2 IN ('owner','org_admin') OR p.department_id IN (SELECT department_id FROM department_admin_assignments WHERE member_id=$3) OR ($2='teacher' AND p.department_id IN (SELECT department_id FROM teachers WHERE user_id=$4 AND archived_at IS NULL))) ORDER BY v.created_at DESC`, params),
      db.query(`SELECT s.id,s.course_id,s.program_version_id,s.version,s.state,s.specification,s.source,s.created_at,c.code course_code,c.title course_title FROM obe_course_specifications s JOIN courses c ON c.id=s.course_id WHERE s.organization_id=$1 AND ($2 IN ('owner','org_admin') OR s.department_id IN (SELECT department_id FROM department_admin_assignments WHERE member_id=$3) OR ($2='teacher' AND s.department_id IN (SELECT department_id FROM teachers WHERE user_id=$4 AND archived_at IS NULL))) ORDER BY s.created_at DESC`, params),
      db.query(`SELECT id,authority,document_code,title,version_label,source_reference,effective_from,content_hash,state,created_at,approved_at FROM obe_accreditation_references WHERE organization_id=$1 ORDER BY created_at DESC`, [m.organizationId]),
      db.query(`SELECT id,name,workflow_type,state,expectations,created_at,approved_at FROM obe_agent_evaluation_cases WHERE organization_id=$1 ORDER BY created_at DESC LIMIT 100`, [m.organizationId]),
      db.query(`SELECT w.id,w.workflow_type,c.code course_code,w.source_revision,w.created_at FROM obe_agent_workflows w JOIN course_offerings co ON co.id=w.offering_id JOIN courses c ON c.id=co.course_id WHERE w.organization_id=$1 ORDER BY w.created_at DESC LIMIT 100`, [m.organizationId]),
      db.query(`SELECT r.id,r.case_id,r.passed,r.failures,r.result_summary,r.agent_version,r.prompt_version,r.model_provider,r.model_name,r.duration_ms,r.created_at FROM obe_agent_evaluation_runs r WHERE r.organization_id=$1 ORDER BY r.created_at DESC LIMIT 100`, [m.organizationId]),
    ]);
    res.json({ role: m.role, departments: departments.rows, courses: courses.rows, programs: programs.rows, programVersions: versions.rows, courseSpecifications: specifications.rows, accreditationReferences: accreditationReferences.rows, evaluationCases: evaluationCases.rows, evaluationSources: evaluationSources.rows, evaluationRuns: evaluationRuns.rows });
  }));

  router.post("/academics/obe/agent-evaluation-cases", route(async (req, res) => {
    const m = requireAdministrator(req);
    if (!['owner','org_admin'].includes(m.role)) throw fail(403, "An institution administrator must manage model evaluations.");
    const name = String(req.body?.name || "").trim();
    if (name.length < 3 || name.length > 200) throw fail(400, "Evaluation case name must be between 3 and 200 characters.");
    const source = (await db.query("SELECT workflow_type,input_snapshot FROM obe_agent_workflows WHERE id=$1 AND organization_id=$2", [req.body?.workflowId,m.organizationId])).rows[0];
    if (!source) throw fail(404, "Source workflow not found.");
    const snapshot = source.input_snapshot;
    const payload = validateEvaluationPayload({ workflowType: source.workflow_type, calculationVersion: snapshot.calculationVersion, document: snapshot.document, rosterSize: snapshot.rosterSize, file: { id: snapshot.fileId, revision: snapshot.revision, state: snapshot.state }, policy: snapshot.policy, accreditationReferences: snapshot.accreditationReferences || [] });
    const expectations = parseInput(validateEvaluationExpectations, req.body?.expectations);
    const id = randomUUID();
    await inTransaction(async (client) => {
      await client.query("INSERT INTO obe_agent_evaluation_cases(id,organization_id,source_workflow_id,name,workflow_type,input_payload,expectations,created_by) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8)", [id,m.organizationId,req.body.workflowId,name,source.workflow_type,json(payload),json(expectations),req.actor.user.id]);
      await audit(client,req,null,"CREATE_AGENT_EVALUATION_CASE","obe_agent_evaluation_case",id,{name,workflowType:source.workflow_type});
    });
    res.status(201).json({id,state:"draft"});
  }));

  router.post("/academics/obe/agent-evaluation-cases/:caseId/approve", route(async (req, res) => {
    const m = requireAdministrator(req);
    if (!['owner','org_admin'].includes(m.role)) throw fail(403, "An institution administrator must approve model evaluations.");
    const record = (await db.query("SELECT * FROM obe_agent_evaluation_cases WHERE id=$1 AND organization_id=$2",[req.params.caseId,m.organizationId])).rows[0];
    if (!record) throw fail(404,"Evaluation case not found.");
    if (record.state !== 'draft') throw fail(409,"Only a draft evaluation case can be approved.");
    if (record.created_by === req.actor.user.id) throw fail(409,"A different institution administrator must approve this evaluation case.");
    const reason=String(req.body?.reason||"").trim();if(reason.length<5||reason.length>500)throw fail(400,"Provide an approval reason between 5 and 500 characters.");
    await inTransaction(async(client)=>{await client.query("UPDATE obe_agent_evaluation_cases SET state='approved',approved_by=$1,approved_at=NOW() WHERE id=$2",[req.actor.user.id,record.id]);await audit(client,req,null,"APPROVE_AGENT_EVALUATION_CASE","obe_agent_evaluation_case",record.id,{state:"approved"},reason);});
    res.json({approved:true});
  }));

  router.post("/academics/obe/agent-evaluation-cases/:caseId/run", route(async (req, res) => {
    const m = requireAdministrator(req);
    if (!['owner','org_admin'].includes(m.role)) throw fail(403, "An institution administrator must run model evaluations.");
    const record=(await db.query("SELECT * FROM obe_agent_evaluation_cases WHERE id=$1 AND organization_id=$2 AND state='approved'",[req.params.caseId,m.organizationId])).rows[0];
    if(!record)throw fail(404,"Approved evaluation case not found.");
    validateEvaluationPayload(record.input_payload);
    const started=Date.now();let result;try{result=await runLangGraphObeAgents(record.input_payload);}catch(error){throw fail(503,error.message||"The model evaluation could not run.");}
    const durationMs=Date.now()-started,evaluation=evaluateAgentResult(result,record.expectations),id=randomUUID();
    const inputHash=result.inputHash||createHash("sha256").update(json(record.input_payload)).digest("hex");
    await db.query(`INSERT INTO obe_agent_evaluation_runs(id,organization_id,case_id,requested_by,passed,failures,result_summary,agent_version,prompt_version,model_provider,model_name,policy_version,calculation_version,input_hash,duration_ms) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9,$10,$11,$12,$13,$14,$15)`,[id,m.organizationId,record.id,req.actor.user.id,evaluation.passed,json(evaluation.failures),json(evaluation.summary),result.version,result.promptVersion,result.modelProvider||'deterministic_test',result.model||null,result.policyVersion||null,result.calculationVersion,inputHash,durationMs]);
    res.status(201).json({id,...evaluation,durationMs,agentVersion:result.version,promptVersion:result.promptVersion,modelProvider:result.modelProvider,modelName:result.model});
  }));

  router.post("/academics/obe/accreditation-references", route(async (req, res) => {
    const m = requireAdministrator(req);
    if (!['owner', 'org_admin'].includes(m.role)) throw fail(403, "An institution administrator must manage accreditation references.");
    const value = parseInput(validateAccreditationReference, req.body);
    const id = randomUUID();
    await inTransaction(async (client) => {
      await client.query(`INSERT INTO obe_accreditation_references
        (id,organization_id,authority,document_code,title,version_label,source_reference,approved_excerpt,effective_from,content_hash,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [id,m.organizationId,value.authority,value.documentCode,value.title,value.versionLabel,value.sourceReference,value.approvedExcerpt,value.effectiveFrom,value.contentHash,req.actor.user.id]);
      await audit(client, req, null, "CREATE_ACCREDITATION_REFERENCE", "obe_accreditation_reference", id, { authority: value.authority, documentCode: value.documentCode, versionLabel: value.versionLabel });
    });
    res.status(201).json({ id, state: "draft" });
  }));

  router.post("/academics/obe/accreditation-references/:referenceId/approve", route(async (req, res) => {
    const m = requireAdministrator(req);
    if (!['owner', 'org_admin'].includes(m.role)) throw fail(403, "An institution administrator must approve accreditation references.");
    const record = (await db.query("SELECT * FROM obe_accreditation_references WHERE id=$1 AND organization_id=$2", [req.params.referenceId,m.organizationId])).rows[0];
    if (!record) throw fail(404, "Accreditation reference not found.");
    if (record.state !== "draft") throw fail(409, "Only a draft accreditation reference can be approved.");
    const reason = String(req.body?.reason || "").trim();
    if (reason.length < 5 || reason.length > 500) throw fail(400, "Provide an approval reason between 5 and 500 characters.");
    await inTransaction(async (client) => {
      await client.query("UPDATE obe_accreditation_references SET state='approved',approved_by=$1,approved_at=NOW() WHERE id=$2", [req.actor.user.id,record.id]);
      await audit(client, req, null, "APPROVE_ACCREDITATION_REFERENCE", "obe_accreditation_reference", record.id, { state: "approved" }, reason);
    });
    res.json({ approved: true });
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
    const value = parseInput(validateProgramVersion, req.body);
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
    requireIndependentApprover(req, record.created_by, "A different academic administrator must publish this program version.");
    const reason = requireReason(req.body, "publish the program version");
    await inTransaction(async (client) => { await client.query("UPDATE obe_program_versions SET state='published',approved_by=$1,published_at=NOW() WHERE id=$2", [req.actor.user.id,record.id]); await audit(client, req, record.department_id, "PUBLISH_PROGRAM_VERSION", "obe_program_version", record.id, { state: "published" }, reason); });
    res.json({ published: true });
  }));

  router.post("/academics/obe/course-specifications", route(async (req, res) => {
    const course = (await db.query("SELECT * FROM courses WHERE id=$1 AND organization_id=$2 AND archived_at IS NULL", [req.body?.courseId,membership(req).organizationId])).rows[0];
    if (!course) throw fail(404, "Course not found.");
    await permittedDepartment(req, course.department_id);
    const programVersion = (await db.query("SELECT v.* FROM obe_program_versions v JOIN obe_programs p ON p.id=v.program_id WHERE v.id=$1 AND v.organization_id=$2 AND p.department_id=$3 AND v.state='published'", [req.body.programVersionId,course.organization_id,course.department_id])).rows[0];
    if (!programVersion) throw fail(400, "Select a published program version for this department.");
    const specification = parseInput(validateCourseSpecification, req.body.specification, programVersion.plos.map((x) => x.code));
    const source = boundedSource(req.body.source);
    const result = await inTransaction(async (client) => { const next=(await client.query("SELECT COALESCE(MAX(version),0)+1 version FROM obe_course_specifications WHERE course_id=$1 AND program_version_id=$2",[course.id,programVersion.id])).rows[0].version; const id=randomUUID(); await client.query("INSERT INTO obe_course_specifications(id,organization_id,department_id,course_id,program_version_id,version,specification,source,created_by) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)",[id,course.organization_id,course.department_id,course.id,programVersion.id,next,json(specification),source,req.actor.user.id]); await audit(client,req,course.department_id,"CREATE_COURSE_SPECIFICATION","obe_course_specification",id,{version:next}); return {id,version:next}; });
    res.status(201).json(result);
  }));

  router.post("/academics/obe/course-specifications/:specificationId/approve", route(async (req, res) => {
    const record=(await db.query("SELECT * FROM obe_course_specifications WHERE id=$1 AND organization_id=$2",[req.params.specificationId,membership(req).organizationId])).rows[0];
    if(!record) throw fail(404,"Course specification not found."); await permittedDepartment(req,record.department_id);
    if(record.state!=="draft") throw fail(409,"Only a draft course specification can be approved.");
    requireIndependentApprover(req, record.created_by, "A different academic administrator must approve this course specification.");
    const reason = requireReason(req.body, "approve the course specification");
    await inTransaction(async(client)=>{await client.query("UPDATE obe_course_specifications SET state='approved',approved_by=$1,approved_at=NOW() WHERE id=$2",[req.actor.user.id,record.id]);await audit(client,req,record.department_id,"APPROVE_COURSE_SPECIFICATION","obe_course_specification",record.id,{state:"approved"},reason);}); res.json({approved:true});
  }));

  router.put("/academics/offerings/:id/obe/course-specification", route(async (req,res)=>{
    const m=requireAdministrator(req); const offering=(await db.query("SELECT * FROM course_offerings WHERE id=$1 AND organization_id=$2 AND archived_at IS NULL",[req.params.id,m.organizationId])).rows[0];
    if(!offering) throw fail(404,"Course offering not found."); await permittedDepartment(req,offering.department_id);
    const spec=(await db.query("SELECT id FROM obe_course_specifications WHERE id=$1 AND organization_id=$2 AND department_id=$3 AND course_id=$4 AND state='approved'",[req.body.specificationId,m.organizationId,offering.department_id,offering.course_id])).rows[0];
    if(!spec) throw fail(400,"Select an approved specification for this course.");
    const used=(await db.query("SELECT EXISTS(SELECT 1 FROM obe_course_files WHERE offering_id=$1) used",[offering.id])).rows[0].used; if(used) throw fail(409,"The course specification is locked after the course file is created.");
    await inTransaction(async(client)=>{await client.query("UPDATE course_offerings SET obe_course_specification_id=$1 WHERE id=$2",[spec.id,offering.id]);await audit(client,req,offering.department_id,"ASSIGN_COURSE_SPECIFICATION","course_offering",offering.id,{specificationId:spec.id,previousSpecificationId:offering.obe_course_specification_id||null});}); res.json({saved:true});
  }));

  router.get("/academics/offerings/:id/obe/governance", route(async(req,res)=>{
    const m=membership(req); await scopedOffering(req, req.params.id); const offering=(await db.query(`SELECT co.*,c.code course_code,c.title course_title,tp.name teacher_name,spec.specification,spec.version specification_version,pv.plos,pv.peos,pv.version program_version
      FROM course_offerings co JOIN courses c ON c.id=co.course_id JOIN teachers t ON t.id=co.teacher_id JOIN people tp ON tp.id=t.person_id LEFT JOIN obe_course_specifications spec ON spec.id=co.obe_course_specification_id LEFT JOIN obe_program_versions pv ON pv.id=spec.program_version_id
      WHERE co.id=$1 AND co.organization_id=$2 AND co.archived_at IS NULL`,[req.params.id,m.organizationId])).rows[0];
    if(!offering) throw fail(404,"Course offering not found.");
    const [evidence,cqi,moderations]=await Promise.all([db.query("SELECT * FROM obe_evidence_items WHERE organization_id=$1 AND offering_id=$2 ORDER BY created_at DESC",[m.organizationId,offering.id]),db.query("SELECT * FROM obe_cqi_actions WHERE organization_id=$1 AND offering_id=$2 ORDER BY created_at DESC",[m.organizationId,offering.id]),db.query(`SELECT moderation.*,reviewer.name reviewer_name FROM obe_assessment_moderations moderation JOIN "user" reviewer ON reviewer.id=moderation.moderated_by WHERE moderation.organization_id=$1 AND moderation.offering_id=$2 ORDER BY moderation.revision DESC,moderation.created_at DESC`,[m.organizationId,offering.id])]);
    res.json({offering:{id:offering.id,courseCode:offering.course_code,courseTitle:offering.course_title,teacherName:offering.teacher_name},courseSpecification:offering.specification||null,specificationVersion:offering.specification_version||null,programVersion:offering.program_version||null,peos:offering.peos||[],plos:offering.plos||[],evidence:evidence.rows,cqi:cqi.rows,moderations:moderations.rows});
  }));

  router.post("/academics/offerings/:id/obe/evidence", route(async(req,res)=>{
    const m=membership(req);const offering=await scopedOffering(req,req.params.id);const value=parseInput(validateEvidence,req.body);const id=randomUUID();
    await inTransaction(async(client)=>{
      await client.query("INSERT INTO obe_evidence_items(id,organization_id,department_id,offering_id,evidence_type,title,reference,content_hash,metadata,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)",[id,m.organizationId,offering.department_id,offering.id,value.evidenceType,value.title,value.reference,value.contentHash,json(value.metadata),req.actor.user.id]);
      await audit(client,req,offering.department_id,"ADD_OBE_EVIDENCE","obe_evidence_item",id,{offeringId:offering.id,evidenceType:value.evidenceType,title:value.title});
    });
    res.status(201).json({id});
  }));
  router.post("/academics/offerings/:id/obe/cqi", route(async(req,res)=>{
    const m=membership(req);const offering=await scopedOffering(req,req.params.id);const value=parseInput(validateCqi,req.body),id=randomUUID();
    if(!(await offeringOutcomeCodes(offering)).has(value.outcomeCode))throw fail(400,`${value.outcomeCode} is not a CLO or PLO defined for this course offering.`);
    if(value.evidenceIds.length){const owned=await db.query("SELECT id FROM obe_evidence_items WHERE organization_id=$1 AND offering_id=$2 AND id=ANY($3::uuid[])",[m.organizationId,offering.id,value.evidenceIds]);if(owned.rows.length!==value.evidenceIds.length)throw fail(400,"CQI evidence must be registered evidence for this course offering.");}
    await inTransaction(async(client)=>{
      await client.query("INSERT INTO obe_cqi_actions(id,organization_id,department_id,offering_id,outcome_code,root_cause,action,due_on,success_measure,baseline,evidence_ids,proposed_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12)",[id,m.organizationId,offering.department_id,offering.id,value.outcomeCode,value.rootCause,value.action,value.dueOn,value.successMeasure,json(value.baseline),value.evidenceIds,req.actor.user.id]);
      await audit(client,req,offering.department_id,"CREATE_CQI_ACTION","obe_cqi_action",id,{offeringId:offering.id,outcomeCode:value.outcomeCode,state:"proposed",dueOn:value.dueOn});
    });
    res.status(201).json({id});
  }));
  router.put("/academics/offerings/:id/obe/cqi/:actionId", route(async(req,res)=>{
    const m=requireAdministrator(req);const offering=await scopedOffering(req,req.params.id);await permittedDepartment(req,offering.department_id);
    const transitions={proposed:["approved"],approved:["in_progress"],in_progress:["verification"],verification:["effective","ineffective"],effective:["closed"],ineffective:["in_progress"]};
    const state=req.body?.state;
    if(["effective","ineffective","closed"].includes(state)&&(!req.body.followUp||typeof req.body.followUp!=="object"||Array.isArray(req.body.followUp)))throw fail(400,"Effectiveness decisions require follow-up evidence.");
    await inTransaction(async(client)=>{
      const current=(await client.query("SELECT * FROM obe_cqi_actions WHERE id=$1 AND offering_id=$2 AND organization_id=$3 FOR UPDATE",[req.params.actionId,offering.id,m.organizationId])).rows[0];
      if(!current)throw fail(404,"CQI action not found.");
      if(!transitions[current.state]?.includes(state))throw fail(409,"Invalid CQI state transition.");
      if(state==="approved")requireIndependentApprover(req,current.proposed_by,"A different academic administrator must approve this CQI action.");
      if(["effective","ineffective"].includes(state))requireIndependentApprover(req,current.proposed_by,"A different academic administrator must judge the effectiveness of this CQI action.");
      await client.query("UPDATE obe_cqi_actions SET state=$1,follow_up=COALESCE($2::jsonb,follow_up),approved_by=CASE WHEN $1='approved' THEN $3 ELSE approved_by END,updated_at=NOW() WHERE id=$4",[state,req.body.followUp?json(req.body.followUp):null,req.actor.user.id,current.id]);
      await audit(client,req,offering.department_id,"TRANSITION_CQI_ACTION","obe_cqi_action",current.id,{from:current.state,to:state},typeof req.body.reason==="string"?req.body.reason.slice(0,500):null);
    });
    res.json({saved:true,state});
  }));
  router.post("/academics/offerings/:id/obe/moderations", route(async(req,res)=>{const m=requireAdministrator(req);const offering=(await db.query("SELECT * FROM course_offerings WHERE id=$1 AND organization_id=$2 AND archived_at IS NULL",[req.params.id,m.organizationId])).rows[0];if(!offering)throw fail(404,"Course offering not found.");await permittedDepartment(req,offering.department_id);const value=parseInput(validateModeration,req.body);if(m.role==='department_admin'&&value.reviewerRole!=='subject_expert')throw fail(403,"Department administrators may record only the subject-expert review.");if(['owner','org_admin'].includes(m.role)&&value.reviewerRole==='subject_expert')throw fail(403,"A department subject expert must record the subject-expert review.");const file=(await db.query("SELECT revision,updated_by FROM obe_course_files WHERE offering_id=$1 AND organization_id=$2",[offering.id,m.organizationId])).rows[0];if(!file)throw fail(409,"Save the course file before moderation.");if(req.actor.user.id===file.updated_by)throw fail(409,"The moderator must be different from the course-file preparer.");const priorActor=(await db.query("SELECT 1 FROM obe_assessment_moderations WHERE offering_id=$1 AND revision=$2 AND moderated_by=$3",[offering.id,file.revision,req.actor.user.id])).rowCount;if(priorActor)throw fail(409,"One person cannot fill multiple moderation roles for the same revision.");const id=randomUUID();await inTransaction(async(client)=>{await client.query("INSERT INTO obe_assessment_moderations(id,organization_id,offering_id,revision,stage,decision,checklist,reason,moderated_by,reviewer_role,prepared_by) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11)",[id,m.organizationId,offering.id,file.revision,value.stage,value.decision,json(value.checklist),value.reason,req.actor.user.id,value.reviewerRole,file.updated_by]);await audit(client,req,offering.department_id,"RECORD_OBE_MODERATION","obe_assessment_moderation",id,{offeringId:offering.id,revision:file.revision,stage:value.stage,decision:value.decision,reviewerRole:value.reviewerRole},value.reason);});res.status(201).json({saved:true,reviewerRole:value.reviewerRole});}));

  router.get("/academics/obe/programs/:programId/attainment", route(async(req,res)=>{const program=await scopedProgram(req,req.params.programId);const target=programTarget(req);const rows=(await db.query(`SELECT f.approval_snapshot,s.specification FROM obe_course_files f JOIN course_offerings co ON co.id=f.offering_id JOIN obe_course_specifications s ON s.id=co.obe_course_specification_id JOIN obe_program_versions pv ON pv.id=s.program_version_id WHERE pv.program_id=$1 AND f.state='approved'`,[program.id])).rows;const contributions=[];for(const row of rows){for(const result of row.approval_snapshot?.attainment?.clos||[]){if(result.percentage===null)continue;const clo=row.specification?.clos?.find((item)=>item.code===result.code);const equal=row.approval_snapshot?.attainment?.mappingMethod==="equal";for(const mapping of clo?.mappings||[])contributions.push({ploCode:mapping.ploCode,percentage:result.percentage,weight:equal?1:mapping.strength});}}res.json({program:{id:program.id,code:program.code,name:program.name},target,results:aggregateProgramAttainment(contributions,target),note:"Weighted approved course contributions; institutional reviewers retain final authority."});}));
  router.get("/academics/obe/programs/:programId/longitudinal", route(async(req,res)=>{const program=await scopedProgram(req,req.params.programId);const target=programTarget(req);const rows=(await db.query(`SELECT f.approval_snapshot,spec.specification,c.code course_code,sem.name period,sem.starts_on::text period_start FROM obe_course_files f JOIN course_offerings co ON co.id=f.offering_id JOIN courses c ON c.id=co.course_id JOIN academic_semesters sem ON sem.id=co.semester_id JOIN obe_course_specifications spec ON spec.id=co.obe_course_specification_id JOIN obe_program_versions pv ON pv.id=spec.program_version_id WHERE pv.program_id=$1 AND f.state='approved' ORDER BY sem.starts_on,c.code`,[program.id])).rows;const observations=[];for(const row of rows){for(const result of row.approval_snapshot?.attainment?.clos||[]){if(result.percentage===null)continue;const clo=row.specification?.clos?.find((item)=>item.code===result.code);for(const mapping of clo?.mappings||clo?.plos?.map((ploCode)=>({ploCode,strength:1}))||[])observations.push({outcomeCode:mapping.ploCode,percentage:result.percentage,courseCode:row.course_code,period:row.period,periodStart:row.period_start});}}const outcomes=analyzeLongitudinalAttainment(observations,target);res.json({program:{id:program.id,code:program.code,name:program.name},target,outcomes,recurringGaps:outcomes.filter((item)=>item.recurringGap).map((item)=>item.outcomeCode),note:"Recurring means below target in at least two consecutive approved observations; it is a review signal, not a causal conclusion."});}));
  return router;
}
