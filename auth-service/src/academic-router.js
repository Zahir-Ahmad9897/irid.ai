import { Router } from "express";
import { withControlDatabase } from './database-scope.js';
import { createHash, randomUUID } from "node:crypto";
import { db } from "./db.js";
import {
  validatePolicy,
  attendanceSummary,
  attendanceEvidenceTotals,
  EXCLUDED_SESSION_STATES,
  legacyMaximums,
  csv,
} from "./academic-policy.js";
import { validateObe, calculateAttainment, courseFileEvidenceIds, minimizeObeEvidenceForAgents, scrutinize, OBE_CALCULATION_VERSION } from "./obe.js";
import {
  decideWorkflow,
  OBE_WORKFLOW_TYPES,
} from "./obe-agents.js";
import { runLangGraphObeAgents } from "./obe-agent-client.js";
import { surveyOutcomePercentages } from "./obe-governance.js";
import { checkAgentClaims, scanForInstructionText } from "./obe-agent-guard.js";

const fail = (status, message) => Object.assign(new Error(message), { status });
const route = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (e) {
    if (e.status) res.status(e.status).json({ error: { message: e.message } });
    else if (e.code === "22P02")
      res
        .status(400)
        .json({ error: { message: "Invalid identifier or value." } });
    else next(e);
  }
};
const json = (value) => JSON.stringify(value);
// Used only until an approved policy version is assigned; reports label it as
// policySource "system_default". 75% is the common university eligibility rule.
export const DEFAULT_ATTENDANCE_RULES = Object.freeze({
  minimumAttendance: 75,
  basis: "session",
  lateCredit: 1,
  excused: "exclude",
  editHours: 48,
  lecture: legacyMaximums("lecture"),
  lab: legacyMaximums("lab"),
});
function member(req, module) {
  const m = req.actor.memberships[0];
  if (req.actor.user.role === "super_admin" || !m)
    throw fail(403, "Select an authorized institution.");
  if (module && !m[`${module}Enabled`])
    throw fail(403, "This module is not active.");
  if (!["owner", "org_admin", "department_admin", "teacher"].includes(m.role))
    throw fail(403, "Academic access denied.");
  return m;
}
async function offering(req, client = db, module = null, lock = false) {
  const m = member(req, module);
  const result = await client.query(
    `SELECT co.*,c.code,c.title,c.delivery_type,p.rules,t.user_id AS teacher_user_id
    FROM course_offerings co JOIN courses c ON c.id=co.course_id
    LEFT JOIN academic_policy_versions p ON p.id=co.policy_id AND p.organization_id=co.organization_id
    JOIN teachers t ON t.id=co.teacher_id
    WHERE co.id=$1 AND co.organization_id=$2 AND co.archived_at IS NULL
      AND ($3 IN ('owner','org_admin') OR ($3='teacher' AND t.user_id=$4)
       OR ($3='department_admin' AND EXISTS(SELECT 1 FROM department_admin_assignments a WHERE a.member_id=$5 AND a.department_id=co.department_id)))
    ${lock ? "FOR UPDATE OF co" : ""}`,
    [req.params.id, m.organizationId, m.role, req.actor.user.id, m.memberId],
  );
  if (!result.rowCount)
    throw fail(404, "Course offering not found in your scope.");
  return result.rows[0];
}
async function roster(co, client = db) {
  return (
    await client.query(
      `SELECT p.id,p.name,p.registration_number FROM course_enrollments ce JOIN people p ON p.id=ce.student_id
    WHERE ce.offering_id=$1 AND ce.dropped_at IS NULL AND p.organization_id=$2 AND p.archived_at IS NULL ORDER BY p.registration_number`,
      [co.id, co.organization_id],
    )
  ).rows;
}
async function audit(client, req, co, action, before, after, reason = null) {
  await client.query(
    `INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,after_values,reason)
    VALUES($1,$2,$3,$4,'course_offering',$5,$6::jsonb,$7::jsonb,$8)`,
    [
      co.organization_id,
      co.department_id || null,
      req.actor.user.id,
      action,
      co.id,
      json(before),
      json(after),
      reason,
    ],
  );
}
async function transaction(fn) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const value = await fn(client);
    await client.query("COMMIT");
    return value;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
function parse(validator, input) {
  try {
    return validator(input);
  } catch (e) {
    throw fail(400, e.message);
  }
}

// Attendance per roster student for one offering; shared by the attendance
// report and the OBE course-file export (FR-OBE-FILE-001 attendance link).
async function offeringAttendance(co, client = db) {
  const attendanceRules = co.rules || DEFAULT_ATTENDANCE_RULES;
  const records = (
    await client.query(
      `SELECT ar.student_id,ar.status,ar.evidence_status,cs.state,EXTRACT(EPOCH FROM (cs.actual_end-cs.actual_start))/3600 hours
      FROM attendance_records ar JOIN class_sessions cs ON cs.id=ar.session_id JOIN timetable_entries te ON te.id=cs.timetable_entry_id
      WHERE te.offering_id=$1 AND cs.organization_id=$2 AND NOT (cs.state = ANY($3::text[]))`,
      [co.id, co.organization_id, EXCLUDED_SESSION_STATES],
    )
  ).rows;
  const students = (await roster(co, client)).map((s) => ({
    ...s,
    ...attendanceSummary(
      records.filter((r) => r.student_id === s.id),
      attendanceRules,
    ),
  }));
  return { attendanceRules, policySource: co.rules ? "approved" : "system_default", students, evidence: attendanceEvidenceTotals(students) };
}
export function createAcademicRouter() {
  const router = Router();
  router.put(
    "/active-organization",
    route(async (req, res) => {
      if (
        !req.actor.allMemberships.some(
          (m) => m.organizationId === req.body.organizationId,
        )
      )
        throw fail(403, "Institution membership required.");
      // Membership above is authoritative. Switching the user's selected tenant
      // spans two scopes and is an explicit control-plane operation.
      await withControlDatabase(() => db.query(
        "INSERT INTO user_active_organizations(user_id,organization_id) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET organization_id=EXCLUDED.organization_id",
        [req.actor.user.id, req.body.organizationId],
      ));
      res.json({ organizationId: req.body.organizationId });
    }),
  );
  router.get(
    "/academics/offerings",
    route(async (req, res) => {
      const m = member(req);
      if (!m.attendanceEnabled && !m.assessmentsEnabled && !m.obeEnabled)
        throw fail(403, "An academic module is required.");
      const result = await db.query(
        `SELECT co.id,c.code,c.title,s.name semester,tp.name teacher_name,co.policy_id,p.name policy_name,p.version policy_version
      FROM course_offerings co JOIN courses c ON c.id=co.course_id JOIN academic_semesters s ON s.id=co.semester_id JOIN teachers t ON t.id=co.teacher_id JOIN people tp ON tp.id=t.person_id
      LEFT JOIN academic_policy_versions p ON p.id=co.policy_id
      WHERE co.organization_id=$1 AND co.archived_at IS NULL AND ($2 IN ('owner','org_admin') OR ($2='teacher' AND t.user_id=$3) OR ($2='department_admin' AND EXISTS(SELECT 1 FROM department_admin_assignments a WHERE a.member_id=$4 AND a.department_id=co.department_id))) ORDER BY c.code`,
        [m.organizationId, m.role, req.actor.user.id, m.memberId],
      );
      res.json({ offerings: result.rows });
    }),
  );
  router.get(
    "/academics/policies",
    route(async (req, res) => {
      const m = member(req);
      res.json({
        policies: (
          await db.query(
            `SELECT * FROM academic_policy_versions WHERE organization_id=$1
              AND ($2 IN ('owner','org_admin') OR department_id IS NULL OR department_id IN
                (SELECT department_id FROM department_admin_assignments WHERE member_id=$3))
              ORDER BY created_at DESC`,
            [m.organizationId,m.role,m.memberId],
          )
        ).rows,
      });
    }),
  );
  router.post(
    "/academics/policies",
    route(async (req, res) => {
      const m = member(req);
      if (!["owner", "org_admin", "department_admin"].includes(m.role))
        throw fail(403, "An organization or department administrator publishes policy versions.");
      if (!m.attendanceEnabled && !m.assessmentsEnabled && !m.obeEnabled)
        throw fail(403, "An academic module is required.");
      const rules = parse(validatePolicy, req.body.rules);
      let policyDepartmentId = null;
      if (m.role === "department_admin") {
        const assigned = await db.query("SELECT department_id FROM department_admin_assignments WHERE member_id=$1 ORDER BY department_id", [m.memberId]);
        policyDepartmentId = req.body.departmentId || (assigned.rowCount === 1 ? assigned.rows[0].department_id : null);
        if (!policyDepartmentId || !assigned.rows.some((row) => String(row.department_id) === String(policyDepartmentId)))
          throw fail(403, "Select one of your assigned departments for this policy.");
      }
      if (
        typeof req.body.name !== "string" ||
        !req.body.name.trim() ||
        req.body.name.length > 160 ||
        typeof req.body.source !== "string" ||
        !req.body.source.trim() ||
        req.body.source.length > 2000
      )
        throw fail(400, "Policy name and approved source are required.");
      const result = await transaction(async (client) => {
        await client.query(
          "SELECT id FROM organization WHERE id=$1 FOR UPDATE",
          [m.organizationId],
        );
        const next = await client.query(
          "SELECT COALESCE(MAX(version),0)+1 version FROM academic_policy_versions WHERE organization_id=$1 AND name=$2",
          [m.organizationId, req.body.name.trim()],
        );
        const id = randomUUID();
        await client.query(
          "INSERT INTO academic_policy_versions(id,organization_id,department_id,name,version,rules,source,created_by) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8)",
          [
            id,
            m.organizationId,
            policyDepartmentId,
            req.body.name.trim(),
            next.rows[0].version,
            json(rules),
            req.body.source.trim(),
            req.actor.user.id,
          ],
        );
        await audit(
          client,
          req,
          { organization_id: m.organizationId, department_id: policyDepartmentId, id },
          "PUBLISH_POLICY",
          null,
          {
            name: req.body.name,
            version: next.rows[0].version,
            rules,
            source: req.body.source,
          },
        );
        return { id, version: next.rows[0].version };
      });
      res.status(201).json(result);
    }),
  );
  router.put(
    "/academics/offerings/:id/policy",
    route(async (req, res) => {
      const result = await transaction(async (client) => {
        const co = await offering(req, client, null, true);
        if (member(req).role === "teacher")
          throw fail(403, "An administrator must assign academic policy.");
        const policy = await client.query(
          "SELECT id FROM academic_policy_versions WHERE id=$1 AND organization_id=$2 AND (department_id IS NULL OR department_id=$3)",
          [req.body.policyId, co.organization_id, co.department_id],
        );
        if (!policy.rowCount) throw fail(404, "Policy not found.");
        const used = await client.query(
          `SELECT EXISTS(SELECT 1 FROM class_sessions cs JOIN timetable_entries te ON te.id=cs.timetable_entry_id WHERE te.offering_id=$1)
        OR EXISTS(SELECT 1 FROM assessment_scores WHERE offering_id=$1) OR EXISTS(SELECT 1 FROM lab_scores WHERE offering_id=$1)
        OR EXISTS(SELECT 1 FROM academic_component_scores WHERE offering_id=$1) OR EXISTS(SELECT 1 FROM obe_course_files WHERE offering_id=$1) used`,
          [co.id],
        );
        if (used.rows[0].used)
          throw fail(
            409,
            "Policy is locked once this offering has records. Create a new offering for a different policy.",
          );
        await client.query(
          "UPDATE course_offerings SET policy_id=$1 WHERE id=$2",
          [req.body.policyId, co.id],
        );
        await audit(
          client,
          req,
          co,
          "ASSIGN_POLICY",
          { policyId: co.policy_id },
          { policyId: req.body.policyId },
        );
        return { saved: true };
      });
      res.json(result);
    }),
  );
  router.post(
    "/academics/offerings/:id/students",
    route(async (req, res) => {
      const result = await transaction(async (client) => {
        const co = await offering(req, client, null, true);
        if (member(req).role === "teacher")
          throw fail(403, "An administrator enrolls students.");
        const rows = req.body.students;
        if (
          !Array.isArray(rows) ||
          !rows.length ||
          rows.length > 200 ||
          rows.some(
            (x) =>
              typeof x.name !== "string" ||
              !x.name.trim() ||
              x.name.length > 160 ||
              typeof x.registrationNumber !== "string" ||
              !x.registrationNumber.trim() ||
              x.registrationNumber.length > 80,
          )
        )
          throw fail(
            400,
            "Provide up to 200 named students with registration numbers.",
          );
        const ids = [];
        for (const row of rows) {
          const existing = await client.query(
            "SELECT id,department_id FROM people WHERE organization_id=$1 AND registration_number=$2 FOR UPDATE",
            [co.organization_id, row.registrationNumber.trim().toUpperCase()],
          );
          if (
            existing.rowCount &&
            existing.rows[0].department_id !== co.department_id
          )
            throw fail(
              409,
              "A registration number belongs to another department.",
            );
          const id = existing.rows[0]?.id || randomUUID();
          if (!existing.rowCount)
            await client.query(
              "INSERT INTO people(id,organization_id,department_id,person_type,registration_number,name,semester_id) VALUES($1,$2,$3,'student',$4,$5,$6)",
              [
                id,
                co.organization_id,
                co.department_id,
                row.registrationNumber.trim().toUpperCase(),
                row.name.trim(),
                co.semester_id,
              ],
            );
          await client.query(
            "INSERT INTO course_enrollments(offering_id,student_id) VALUES($1,$2) ON CONFLICT(offering_id,student_id) DO UPDATE SET dropped_at=NULL",
            [co.id, id],
          );
          ids.push(id);
        }
        await audit(client, req, co, "ENROLL_ACADEMIC_STUDENTS", null, {
          studentIds: ids,
        });
        return { enrolled: ids.length };
      });
      res.status(201).json(result);
    }),
  );
  router.get(
    "/academics/offerings/:id/attendance",
    route(async (req, res) => {
      const co = await offering(req, db, "attendance");
      const { attendanceRules, policySource, students, evidence } = await offeringAttendance(co);
      const pct = (value) => (value === null ? "" : value.toFixed(2));
      if (req.query.format === "csv")
        return res
          .type("text/csv")
          .attachment("attendance.csv")
          .send(
            csv([
              [
                "Registration",
                "Student",
                "Percentage",
                "Pending sessions",
                "Eligible",
                "Attended (present/late) - camera match",
                "Attended (present/late) - manual entry",
                "Policy ID",
                "Policy source",
                "Minimum attendance %",
              ],
              ...students.map((s) => [
                s.registration_number,
                s.name,
                s.percentage,
                s.pending,
                s.eligible,
                s.presentByCamera,
                s.presentByManual,
                co.policy_id,
                policySource,
                attendanceRules.minimumAttendance,
              ]),
              [],
              ["Offering summary", "Value"],
              ["Attended - camera match (all students)", evidence.presentByCamera],
              ["Attended - manual entry (all students)", evidence.presentByManual],
              ["Manual entry share of attended %", pct(evidence.manualSharePercentage)],
            ]),
          );
      res.json({ policyId: co.policy_id, policySource, rules: attendanceRules, evidence, students });
    }),
  );
  router.get(
    "/academics/offerings/:id/assessments",
    route(async (req, res) => {
      const co = await offering(req, db, "assessments");
      const students = await roster(co);
      const scores = (
        await db.query(
          `SELECT student_id,component_code,score::float,max_score::float FROM academic_component_scores WHERE offering_id=$1
      UNION ALL SELECT student_id,component_code,score::float,max_score::float FROM ${co.delivery_type === "lab" ? "lab_scores" : "assessment_scores"} old
      WHERE offering_id=$1 AND NOT EXISTS(SELECT 1 FROM academic_component_scores n WHERE n.offering_id=old.offering_id AND n.student_id=old.student_id AND n.component_code=old.component_code)`,
          [co.id],
        )
      ).rows;
      const submission =
        (
          await db.query(
            "SELECT * FROM gradebook_submissions WHERE offering_id=$1",
            [co.id],
          )
        ).rows[0] || null;
      const maximums =
        co.rules?.[co.delivery_type] || legacyMaximums(co.delivery_type);
      if (req.query.format === "csv")
        return res
          .type("text/csv")
          .attachment("assessments.csv")
          .send(
            csv([
              [
                "Registration",
                "Student",
                ...Object.keys(maximums),
                "Policy ID",
              ],
              ...students.map((s) => [
                s.registration_number,
                s.name,
                ...Object.keys(maximums).map(
                  (code) =>
                    scores.find(
                      (x) => x.student_id === s.id && x.component_code === code,
                    )?.score ?? "",
                ),
                co.policy_id || "legacy",
              ]),
            ]),
          );
      res.json({
        students,
        scores,
        maximums,
        submission,
        policyId: co.policy_id,
      });
    }),
  );
  router.put(
    "/academics/offerings/:id/assessments",
    route(async (req, res) => {
      res.json(
        await transaction(async (client) => {
          const co = await offering(req, client, "assessments", true);
          const { studentId, componentCode, score, reason } = req.body;
          const maximum = (co.rules?.[co.delivery_type] ||
            legacyMaximums(co.delivery_type))[componentCode];
          if (
            !Number.isFinite(score) ||
            !maximum ||
            score < 0 ||
            score > maximum
          )
            throw fail(400, "Score is outside the component maximum.");
          if (!(await roster(co, client)).some((s) => s.id === studentId))
            throw fail(404, "Student not enrolled.");
          const submission = (
            await client.query(
              "SELECT editable_until FROM gradebook_submissions WHERE offering_id=$1",
              [co.id],
            )
          ).rows[0];
          const expired =
            submission && new Date(submission.editable_until) <= new Date();
          if (
            expired &&
            (member(req).role === "teacher" ||
              typeof reason !== "string" ||
              !reason.trim())
          )
            throw fail(
              403,
              "The edit window closed; an administrator and correction reason are required.",
            );
          const before =
            (
              await client.query(
                "SELECT score::float FROM academic_component_scores WHERE offering_id=$1 AND student_id=$2 AND component_code=$3",
                [co.id, studentId, componentCode],
              )
            ).rows[0] || null;
          await client.query(
            `INSERT INTO academic_component_scores(offering_id,student_id,component_code,score,max_score,updated_by_user_id) VALUES($1,$2,$3,$4,$5,$6)
        ON CONFLICT(offering_id,student_id,component_code) DO UPDATE SET score=EXCLUDED.score,max_score=EXCLUDED.max_score,updated_by_user_id=EXCLUDED.updated_by_user_id,updated_at=NOW()`,
            [
              co.id,
              studentId,
              componentCode,
              score,
              maximum,
              req.actor.user.id,
            ],
          );
          await audit(
            client,
            req,
            co,
            "SAVE_ASSESSMENT",
            before,
            { studentId, componentCode, score },
            reason || null,
          );
          if (expired && member(req).role !== "teacher") {
            const student = (await roster(co, client)).find((item) => item.id === studentId);
            const message = `${co.code} · ${student?.registration_number || student?.name || studentId} · ${componentCode} was corrected to ${score}/${maximum}. Reason: ${reason.trim()}`;
            await client.query(
              `INSERT INTO user_notifications(organization_id,recipient_user_id,kind,message,target_type,target_id)
               VALUES($1,$2,'GRADE_CORRECTION',$3,'course_offering',$4)`,
              [co.organization_id, co.teacher_user_id, message, co.id],
            );
          }
          return { saved: true };
        }),
      );
    }),
  );
  router.post(
    "/academics/offerings/:id/assessments/submit",
    route(async (req, res) => {
      res.json(
        await transaction(async (client) => {
          const co = await offering(req, client, "assessments", true);
          const exists = await client.query(
            "SELECT offering_id FROM gradebook_submissions WHERE offering_id=$1",
            [co.id],
          );
          if (exists.rowCount)
            throw fail(
              409,
              "Already submitted; the editing window cannot restart.",
            );
          const students = await roster(co, client);
          if (!students.length)
            throw fail(409, "Enroll students before submitting results.");
          const maximums =
            co.rules?.[co.delivery_type] || legacyMaximums(co.delivery_type);
          const legacyTable = co.delivery_type === "lab" ? "lab_scores" : "assessment_scores";
          const entered = await client.query(
            `SELECT student_id::text,component_code FROM academic_component_scores WHERE offering_id=$1
             UNION
             SELECT student_id::text,component_code FROM ${legacyTable} legacy WHERE offering_id=$1
               AND NOT EXISTS (SELECT 1 FROM academic_component_scores current
                 WHERE current.offering_id=legacy.offering_id AND current.student_id=legacy.student_id
                   AND current.component_code=legacy.component_code)`,
            [co.id],
          );
          const keys = new Set(
            entered.rows.map((x) => `${x.student_id}:${x.component_code}`),
          );
          const missing = students.reduce(
            (count, student) =>
              count +
              Object.keys(maximums).filter(
                (code) => !keys.has(`${student.id}:${code}`),
              ).length,
            0,
          );
          if (missing)
            throw fail(409, `${missing} required assessment scores are incomplete.`);
          const hours = co.rules?.editHours ?? 24;
          await client.query(
            "INSERT INTO gradebook_submissions(offering_id,editable_until,submitted_by_user_id) VALUES($1,NOW()+$2*INTERVAL '1 hour',$3)",
            [co.id, hours, req.actor.user.id],
          );
          await audit(client, req, co, "SUBMIT_ASSESSMENTS", null, {
            editHours: hours,
          });
          return { submitted: true };
        }),
      );
    }),
  );
  router.get(
    "/academics/offerings/:id/obe",
    route(async (req, res) => {
      const co = await offering(req, db, "obe"),
        students = await roster(co);
      const file =
        (
          await db.query(
            "SELECT * FROM obe_course_files WHERE offering_id=$1 AND organization_id=$2",
            [co.id, co.organization_id],
          )
        ).rows[0] || null;
      const approvedSnapshot =
        file?.state === "approved" && file.approval_snapshot
          ? file.approval_snapshot
          : null;
      const attainment = approvedSnapshot
        ? approvedSnapshot.attainment
        : file
          ? calculateAttainment(file.document, students.map((s) => s.id))
          : null;
      const evidenceStudents = approvedSnapshot?.roster || students;
      // FR-OBE-FILE-001: the course file links to the offering's attendance record.
      const attendance = member(req).attendanceEnabled
        ? await offeringAttendance(co).then(({ attendanceRules, policySource, students: rows, evidence }) => ({
            policySource,
            minimumAttendance: attendanceRules.minimumAttendance,
            evidence,
            students: rows.map((row) => ({ id: row.id, percentage: row.percentage, pending: row.pending, eligible: row.eligible })),
          }))
        : null;
      if (req.query.format === "json")
        return res
          .type("application/json")
          .attachment("obe-course-file.json")
          .send(
            json({
              course: co.code,
              title: co.title,
              policyId: co.policy_id,
              file,
              students: evidenceStudents,
              attainment,
              attendance,
            }),
          );
      if (req.query.format === "csv" && attainment)
        return res
          .type("text/csv")
          .attachment("obe-attainment.csv")
          .send(
            csv([
              [
                "Outcome",
                "Cohort attainment %",
                "Target met",
                "State",
                "Revision",
              ],
              ...attainment.clos.map((x) => [
                x.code,
                x.percentage,
                x.attained,
                file.state,
                file.revision,
              ]),
              ...attainment.plos.map((x) => [
                x.code,
                x.percentage,
                x.attained,
                file.state,
                file.revision,
              ]),
            ]),
          );
      res.json({
        file,
        students: evidenceStudents,
        attainment,
        scrutiny: file ? scrutinize(file.document) : null,
        obePolicy: co.rules?.obe || null,
        attendance,
      });
    }),
  );
  router.put(
    "/academics/offerings/:id/obe",
    route(async (req, res) => {
      res.json(
        await transaction(async (client) => {
          const co = await offering(req, client, "obe", true);
          const governed = (await client.query(`SELECT s.specification,pv.plos FROM obe_course_specifications s JOIN obe_program_versions pv ON pv.id=s.program_version_id WHERE s.id=$1 AND s.organization_id=$2 AND s.state='approved' AND pv.state='published'`, [co.obe_course_specification_id, co.organization_id])).rows[0];
          const policy = co.rules?.obe;
          const candidate = { ...req.body.document };
          if (governed) {
            candidate.outline = governed.specification.outline;
            candidate.clos = governed.specification.clos.map((item) => ({ ...item, plos: item.mappings.map((mapping) => mapping.ploCode) }));
            candidate.plos = governed.plos;
            if (!candidate.weeklyPlan?.length) candidate.weeklyPlan = governed.specification.weeklyPlan || [];
            if (!candidate.questions?.length) candidate.questions = governed.specification.assessmentBlueprint || [];
          }
          if (policy) {
            candidate.studentTarget = policy.studentTarget;
            candidate.cohortTarget = policy.cohortTarget;
            candidate.calculationPolicy = { directWeight: policy.directWeight, indirectWeight: policy.indirectWeight, mappingMethod: policy.mappingMethod || "strength_weighted" };
          }
          // FR-OBE-SURVEY-001: indirect CLO evidence comes from the latest course
          // exit survey when one is recorded; it replaces typed-in percentages
          // for the CLOs the survey covers and records its provenance.
          const survey = (await client.query(
            "SELECT id::text,period_label,collected_on::text,agree_threshold,items FROM obe_survey_results WHERE organization_id=$1 AND offering_id=$2 AND instrument='course_exit' ORDER BY collected_on DESC,created_at DESC LIMIT 1",
            [co.organization_id, co.id],
          )).rows[0];
          if (survey) {
            const derived = surveyOutcomePercentages({ agreeThreshold: survey.agree_threshold, items: survey.items })
              .filter((item) => item.outcomeType === "CLO" && item.percentage !== null && (candidate.clos || []).some((clo) => clo.code === item.outcomeCode))
              .map((item) => ({ clo: item.outcomeCode, percentage: item.percentage }));
            const covered = new Set(derived.map((item) => item.clo));
            candidate.indirectResults = [...(candidate.indirectResults || []).filter((item) => !covered.has(item.clo)), ...derived];
            candidate.indirectSource = { surveyId: survey.id, periodLabel: survey.period_label, collectedOn: survey.collected_on, closFromSurvey: [...covered] };
          } else delete candidate.indirectSource;
          const document = parse(validateObe, candidate);
          // FR-OBE-FILE-001: scripts and solutions are this offering's registered evidence of the matching type.
          const artifactIds = courseFileEvidenceIds(document);
          if (artifactIds.length) {
            const owned = await client.query(
              "SELECT id::text,evidence_type FROM obe_evidence_items WHERE organization_id=$1 AND offering_id=$2 AND id=ANY($3::uuid[])",
              [co.organization_id, co.id, artifactIds],
            );
            const types = new Map(owned.rows.map((row) => [row.id, row.evidence_type]));
            const wrong = [...(document.sampleScripts || []).filter((item) => types.get(item.evidenceId.toLowerCase()) !== "sample_script"),
              ...(document.solutions || []).filter((item) => types.get(item.evidenceId.toLowerCase()) !== "solution")];
            if (wrong.length)
              throw fail(400, "Sample scripts and solutions must link this offering's registered sample-script or solution evidence.");
          }
          const students = await roster(co, client);
          parse(
            (d) =>
              calculateAttainment(
                d,
                students.map((s) => s.id),
              ),
            document,
          );
          const previous = (
            await client.query(
              "SELECT * FROM obe_course_files WHERE offering_id=$1 AND organization_id=$2 FOR UPDATE",
              [co.id, co.organization_id],
            )
          ).rows[0];
          if (previous?.state === "approved")
            throw fail(
              409,
              "An administrator must reopen the approved course file with a reason.",
            );
          if ((previous?.revision || 0) !== req.body.revision)
            throw fail(409, "Course file changed. Reload before saving.");
          const id = previous?.id || randomUUID(),
            revision = (previous?.revision || 0) + 1;
          await client.query(
            `INSERT INTO obe_course_files(id,organization_id,offering_id,revision,document,updated_by) VALUES($1,$2,$3,$4,$5::jsonb,$6)
        ON CONFLICT(organization_id,offering_id) DO UPDATE SET revision=EXCLUDED.revision,document=EXCLUDED.document,updated_by=EXCLUDED.updated_by,updated_at=NOW()`,
            [
              id,
              co.organization_id,
              co.id,
              revision,
              json(document),
              req.actor.user.id,
            ],
          );
          await client.query(
            "INSERT INTO obe_revisions(file_id,revision,document,state,actor_id) VALUES($1,$2,$3::jsonb,'draft',$4)",
            [id, revision, json(document), req.actor.user.id],
          );
          await audit(
            client,
            req,
            co,
            "SAVE_OBE",
            { revision: previous?.revision || 0 },
            { revision },
          );
          return { saved: true, revision };
        }),
      );
    }),
  );
  router.post(
    "/academics/offerings/:id/obe/:action(approve|reopen)",
    route(async (req, res) => {
      res.json(
        await transaction(async (client) => {
          const co = await offering(req, client, "obe", true);
          if (member(req).role === "teacher")
            throw fail(
              403,
              "An academic administrator approves or reopens course files.",
            );
          const file = (
            await client.query(
              "SELECT * FROM obe_course_files WHERE offering_id=$1 AND organization_id=$2 FOR UPDATE",
              [co.id, co.organization_id],
            )
          ).rows[0];
          if (!file || file.revision !== req.body.revision)
            throw fail(409, "Reload the current revision.");
          const approve = req.params.action === "approve";
          if (file.state !== (approve ? "draft" : "approved"))
            throw fail(409, "Invalid course-file transition.");
          // FR-OBE-GOV-002: separation of duties holds with or without an assigned specification.
          if (approve && file.updated_by === req.actor.user.id)
            throw fail(409, "A different authorized academic reviewer must approve this course file.");
          if (
            !approve &&
            (typeof req.body.reason !== "string" || !req.body.reason.trim())
          )
            throw fail(400, "Reopening requires a reason.");
          const results = calculateAttainment(
            file.document,
            (await roster(co, client)).map((s) => s.id),
          );
          const checks = scrutinize(file.document);
          if (approve && co.obe_course_specification_id && co.rules?.obe?.requireModeration) {
            const moderation = await client.query("SELECT COUNT(DISTINCT reviewer_role)::int roles,COUNT(DISTINCT moderated_by)::int reviewers FROM obe_assessment_moderations WHERE offering_id=$1 AND revision=$2 AND stage='pre_assessment' AND decision='approved' AND reviewer_role IN ('subject_expert','qec_reviewer')", [co.id, file.revision]);
            if (moderation.rows[0].roles < 2 || moderation.rows[0].reviewers < 2) throw fail(409, "Approved subject-expert and QEC reviews by different people are required by the assigned policy.");
          }
          if (approve && co.rules?.obe?.requireCourseFileArtifacts && (checks.missingSampleScripts.length || checks.missingSolutions.length))
            throw fail(409, `The assigned policy requires best, average and worst sample scripts and a solution for every assessment. Missing: ${[
              ...checks.missingSampleScripts.map((item) => `${item.assessment} (${item.bands.join("/")})`),
              ...checks.missingSolutions.map((item) => `${item} solution`),
            ].join(", ")}.`);
          if (
            approve &&
            (!results.complete ||
              checks.unmappedClos.length ||
              !file.document.plos.length ||
              !file.document.outline.trim())
          )
            throw fail(
              409,
              "Complete marks, outline and outcome mappings before approval.",
            );
          const revision = file.revision + 1,
            state = approve ? "approved" : "draft";
          const currentRoster = await roster(co, client);
          const approvalSnapshot = approve
            ? {
                roster: currentRoster.map((student) => ({
                  id: student.id,
                  name: student.name,
                  registrationNumber: student.registration_number,
                })),
                attainment: results,
                policyId: co.policy_id,
                documentRevision: file.revision,
                approvedAt: new Date().toISOString(),
              }
            : null;
          await client.query(
            "UPDATE obe_course_files SET state=$1,revision=$2,approved_by=$3,approved_at=$4,updated_by=$5,approval_snapshot=$6::jsonb,calculation_version=$7,updated_at=NOW() WHERE id=$8",
            [
              state,
              revision,
              approve ? req.actor.user.id : null,
              approve ? new Date() : null,
              req.actor.user.id,
              json(approvalSnapshot),
              approve ? OBE_CALCULATION_VERSION : null,
              file.id,
            ],
          );
          await client.query(
            "INSERT INTO obe_revisions(file_id,revision,document,state,actor_id) VALUES($1,$2,$3::jsonb,$4,$5)",
            [file.id, revision, json(file.document), state, req.actor.user.id],
          );
          await audit(
            client,
            req,
            co,
            approve ? "APPROVE_OBE" : "REOPEN_OBE",
            { revision: file.revision, state: file.state },
            { revision, state },
            req.body.reason || null,
          );
          return { state, revision };
        }),
      );
    }),
  );
  router.post(
    "/academics/offerings/:id/obe/workflows",
    route(async (req, res) => {
      if (!OBE_WORKFLOW_TYPES.includes(req.body.workflowType))
        throw fail(400, "Unsupported OBE agent workflow.");
      const co = await offering(req, db, "obe");
      const file = (await db.query(
        "SELECT * FROM obe_course_files WHERE offering_id=$1 AND organization_id=$2",
        [co.id, co.organization_id],
      )).rows[0];
      if (!file) throw fail(409, "Save the OBE course file before analysis.");
      const students = await roster(co);
      const policy = co.policy_id ? (await db.query(
        "SELECT id,version,name,source FROM academic_policy_versions WHERE id=$1 AND organization_id=$2",
        [co.policy_id, co.organization_id],
      )).rows[0] : null;
      const accreditationReferences = (await db.query(
        `SELECT id,authority,document_code AS "documentCode",title,version_label AS "versionLabel",
          source_reference AS "sourceReference",approved_excerpt AS "approvedExcerpt",
          effective_from AS "effectiveFrom",content_hash AS "contentHash"
         FROM obe_accreditation_references
         WHERE organization_id=$1 AND state='approved'
         ORDER BY effective_from DESC NULLS LAST, approved_at DESC LIMIT 25`,
        [co.organization_id],
      )).rows;
      const studentIds = students.map((student) => student.id);
      const agentDocument = minimizeObeEvidenceForAgents(file.document, studentIds, students);
      const inputSnapshot = {
        fileId: file.id,
        revision: file.revision,
        state: file.state,
        document: agentDocument,
        rosterSize: students.length,
        policy: policy ? { id: policy.id, version: policy.version, source: policy.source } : null,
        calculationVersion: OBE_CALCULATION_VERSION,
        accreditationReferences,
      };
      const correlationId = randomUUID();
      const startedAt = Date.now();
      let agentResults;
      try {
        agentResults = await runLangGraphObeAgents({
          document: agentDocument,
          rosterSize: inputSnapshot.rosterSize,
          file: { id: file.id, revision: file.revision, state: file.state },
          policy,
          calculationVersion: OBE_CALCULATION_VERSION,
          accreditationReferences,
          workflowType: req.body.workflowType,
        });
      } catch (error) {
        throw fail(503, error.message || "The OBE agent review is temporarily unavailable.");
      }
      // FR-OBE-AGENT-GUARD-001: compare stated percentages with the calculation.
      // FR-OBE-AGENT-GUARD-002: warn the reviewer about instruction-like course-file text.
      agentResults = { ...agentResults, claimCheck: checkAgentClaims(agentResults, calculateAttainment(file.document, studentIds)),
        inputCheck: scanForInstructionText(agentDocument) };
      const durationMs = Date.now() - startedAt;
      const inputHash = agentResults.inputHash || createHash("sha256").update(json(inputSnapshot)).digest("hex");
      const result = await transaction(async (client) => {
        const lockedCo = await offering(req, client, "obe", true);
        const currentFile = (await client.query(
          "SELECT revision,state FROM obe_course_files WHERE id=$1 AND offering_id=$2 FOR UPDATE",
          [file.id, lockedCo.id],
        )).rows[0];
        if (!currentFile || currentFile.revision !== file.revision || currentFile.state !== file.state)
          throw fail(409, "The OBE source changed during analysis. Run the workflow again.");
        const id = randomUUID();
        await client.query(
          `INSERT INTO obe_agent_workflows
          (id,organization_id,department_id,offering_id,requested_by_user_id,workflow_type,source_revision,input_snapshot,agent_results,agent_version,prompt_version,model_provider,model_name,calculation_version,policy_version,correlation_id,input_hash,duration_ms)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
          [
            id,
            lockedCo.organization_id,
            lockedCo.department_id,
            lockedCo.id,
            req.actor.user.id,
            req.body.workflowType,
            file.revision,
            json(inputSnapshot),
            json(agentResults),
            agentResults.version,
            agentResults.promptVersion,
            agentResults.modelProvider || "deterministic_test",
            agentResults.model || null,
            OBE_CALCULATION_VERSION,
            policy?.version || null,
            correlationId,
            inputHash,
            durationMs,
          ],
        );
        await audit(client, req, lockedCo, "RUN_OBE_AGENTS", null, {
          workflowId: id,
          workflowType: req.body.workflowType,
          sourceRevision: file.revision,
        });
        return { id, state: "awaiting_review", agentResults };
      });
      res.status(201).json(result);
    }),
  );
  router.get(
    "/academics/offerings/:id/obe/workflows",
    route(async (req, res) => {
      const co = await offering(req, db, "obe");
      const result = await db.query(
        `SELECT w.id,w.workflow_type AS "workflowType",w.state,w.source_revision AS "sourceRevision",
          agent_results AS "agentResults",decision_reason AS "decisionReason",
          w.agent_version AS "agentVersion",w.prompt_version AS "promptVersion",
          w.model_provider AS "modelProvider",w.model_name AS "modelName",
          w.calculation_version AS "calculationVersion",w.policy_version AS "policyVersion",
          w.correlation_id AS "correlationId",w.input_hash AS "inputHash",w.duration_ms AS "durationMs",
          requester.name AS "requestedBy",reviewer.name AS "reviewedBy",
          w.created_at AS "createdAt",w.reviewed_at AS "reviewedAt"
         FROM obe_agent_workflows w
         JOIN "user" requester ON requester.id=w.requested_by_user_id
         LEFT JOIN "user" reviewer ON reviewer.id=w.reviewed_by_user_id
         WHERE w.offering_id=$1 AND w.organization_id=$2 ORDER BY w.created_at DESC LIMIT 100`,
        [co.id, co.organization_id],
      );
      res.json({ workflows: result.rows });
    }),
  );
  router.post(
    "/academics/offerings/:id/obe/workflows/:workflowId/:decision",
    route(async (req, res) => {
      if (!["approve", "reject"].includes(req.params.decision))
        throw fail(404, "Unknown workflow decision.");
      const result = await transaction(async (client) => {
        const co = await offering(req, client, "obe", true);
        if (member(req).role === "teacher")
          throw fail(403, "An academic administrator reviews agent output.");
        const workflow = (
          await client.query(
            "SELECT * FROM obe_agent_workflows WHERE id=$1 AND offering_id=$2 AND organization_id=$3 FOR UPDATE",
            [req.params.workflowId, co.id, co.organization_id],
          )
        ).rows[0];
        if (!workflow) throw fail(404, "OBE workflow not found.");
        if (workflow.requested_by_user_id === req.actor.user.id)
          throw fail(409, "A different authorized person must review this workflow.");
        const currentFile = (
          await client.query(
            "SELECT revision,state FROM obe_course_files WHERE offering_id=$1 AND organization_id=$2",
            [co.id, co.organization_id],
          )
        ).rows[0];
        if (
          !currentFile ||
          currentFile.revision !== workflow.source_revision ||
          currentFile.state !== workflow.input_snapshot.state
        )
          throw fail(
            409,
            "The source OBE revision changed. Run a new workflow before review.",
          );
        const state = parse(
          () =>
            decideWorkflow(
              workflow.state,
              req.params.decision,
              req.body.reason,
            ),
          null,
        );
        await client.query(
          `UPDATE obe_agent_workflows SET state=$1,reviewed_by_user_id=$2,
            reviewed_at=NOW(),decision_reason=$3 WHERE id=$4`,
          [state, req.actor.user.id, req.body.reason.trim(), workflow.id],
        );
        await audit(client, req, co, "REVIEW_OBE_AGENT_OUTPUT", null, {
          workflowId: workflow.id,
          state,
        }, req.body.reason.trim());
        return { id: workflow.id, state };
      });
      res.json(result);
    }),
  );
  return router;
}
