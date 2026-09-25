import { MODULES, selectMembership, validateSubscriptionConfig } from './modules.js';
import { createAcademicRouter } from './academic-router.js';
import { createObeGovernanceRouter } from './obe-governance-router.js';
import { createIncidentRouter } from './incident-router.js';
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import { auth } from './auth.js';
import { db } from './db.js';
import { encryptCameraSecret } from './camera-secrets.js';
import { cameraAdapterState, cameraProcessingProfile, validateCameraInput } from './camera-policy.js';
import { announcementAudienceFor, validateAnnouncementInput } from './announcement-policy.js';
import { administratorCanCorrect, teacherCanEdit } from './gradebook-policy.js';
import { permanentOrganizationDeletionDenied, validateOrganizationSuspension } from './organization-lifecycle.js';
import { MAX_ACTIVE_SEMESTERS, canActivateSemester, canManageAcademicScheduling, canScheduleSemester, semesterTypeForLevel } from './academic-scheduling-policy.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE = /^[A-Z][A-Z0-9_-]{1,15}$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function error(response, status, message) {
  return response.status(status).json({ error: { message } });
}

function validateAccount(body) {
  if (!body?.name?.trim()) return 'Administrator name is required.';
  if (!EMAIL.test(body?.email || '')) return 'A valid administrator email is required.';
  if (typeof body?.password !== 'string' || body.password.length < 12) return 'The initial password must contain at least 12 characters.';
  return null;
}

async function actorFor(request) {
  const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
  if (!session?.user) return null;
  const memberships = await db.query(
    `SELECT m.id AS "memberId", m.role, m."organizationId", o.name AS "organizationName",
            EXISTS (SELECT 1 FROM organization_entitlements e WHERE e.organization_id = m."organizationId" AND e.module_key = 'security' AND e.status = 'active' AND e.starts_at <= NOW() AND (e.ends_at IS NULL OR e.ends_at > NOW())) AS "securityEnabled",
            EXISTS (SELECT 1 FROM organization_entitlements e WHERE e.organization_id = m."organizationId" AND e.module_key = 'attendance_beta' AND e.status = 'active' AND e.starts_at <= NOW() AND (e.ends_at IS NULL OR e.ends_at > NOW())) AS "attendanceEnabled",
             EXISTS (SELECT 1 FROM organization_entitlements e WHERE e.organization_id=m."organizationId" AND e.module_key='assessments' AND e.status='active' AND e.starts_at<=NOW() AND (e.ends_at IS NULL OR e.ends_at>NOW())) AS "assessmentsEnabled",
             EXISTS (SELECT 1 FROM organization_entitlements e WHERE e.organization_id=m."organizationId" AND e.module_key='obe' AND e.status='active' AND e.starts_at<=NOW() AND (e.ends_at IS NULL OR e.ends_at>NOW())) AS "obeEnabled"
       FROM member m JOIN organization o ON o.id = m."organizationId" AND o.lifecycle_status = 'active'
      WHERE m."userId" = $1 ORDER BY m."createdAt"`,
    [session.user.id],
  );
  const selected = await db.query('SELECT organization_id FROM user_active_organizations WHERE user_id=$1', [session.user.id]);
  const active = selectMembership(memberships.rows, selected.rows[0]?.organization_id);
  return { user: session.user, allMemberships: memberships.rows, memberships: session.user.role === 'super_admin' ? [] : (active ? [active] : []), activeOrganizationId: active?.organizationId || null };
}

async function removeCreatedUser(userId) {
  try {
    await auth.api.removeUser({ body: { userId } });
  } catch {
    // The primary error is returned to the caller. A dangling account cannot sign in
    // because the session gate requires an authorized membership.
  }
}

async function academicActor(request) {
  const membership = request.actor.memberships.find((item) => ['owner', 'org_admin', 'department_admin'].includes(item.role));
  // Enrollment uses the same catalog to resolve department and faculty metadata.
  // Security-enabled administrators must be able to load that catalog even when
  // academic scheduling modules are not subscribed.
  if (!membership || !(membership.securityEnabled || membership.attendanceEnabled || membership.assessmentsEnabled || membership.obeEnabled)) return null;
  if (['owner', 'org_admin'].includes(membership.role)) return { membership, departmentIds: null };
  const assigned = await db.query(
    `SELECT department_id::text AS id FROM department_admin_assignments WHERE member_id=$1`,
    [membership.memberId],
  );
  return { membership, departmentIds: assigned.rows.map((row) => row.id) };
}

async function academicSchedulingActor(request) {
  const membership = request.actor.memberships.find(canManageAcademicScheduling);
  if (!membership) return null;
  if (['owner', 'org_admin'].includes(membership.role)) return { membership, departmentIds: null };
  const assigned = await db.query(
    `SELECT department_id::text AS id FROM department_admin_assignments WHERE member_id=$1`,
    [membership.memberId],
  );
  return { membership, departmentIds: assigned.rows.map((row) => row.id) };
}

async function cameraActor(request) {
  const membership=request.actor.memberships.find((item)=>['owner','org_admin','department_admin'].includes(item.role));
  if(!membership||!membership.securityEnabled&&!membership.attendanceEnabled)return null;
  if(['owner','org_admin'].includes(membership.role))return{membership,departmentIds:null};
  const assigned=await db.query(`SELECT department_id::text id FROM department_admin_assignments WHERE member_id=$1`,[membership.memberId]);
  return{membership,departmentIds:assigned.rows.map((row)=>row.id)};
}

export function createManagementRouter() {
  const router = Router();

  router.use(async (request, response, next) => {
    try {
      request.actor = await actorFor(request);
      if (!request.actor) return error(response, 401, 'Authentication required.');
      next();
    } catch {
      return error(response, 503, 'Authorization service is unavailable.');
    }
  });

  router.use((request,response,next) => {
    const membership=request.actor.memberships[0];
    const path=request.path;
    const field=path.includes('/gradebook/') ? 'assessmentsEnabled'
      : path.startsWith('/teacher/sessions/') || /^\/academic\/sessions\//.test(path) ? 'attendanceEnabled' : null;
    if(field && !membership?.[field]) return error(response,403,'This module is not active.');
    next();
  });
  router.use(createIncidentRouter());
  router.use(createAcademicRouter());
  router.use(createObeGovernanceRouter());

  router.get('/context', (request, response) => {
    const { user, memberships } = request.actor;
    if (user.role !== 'super_admin' && memberships.length === 0) {
      return error(response, 403, 'This account has not been provisioned for administrative access.');
    }
    return response.json({
      user: { id: user.id, name: user.name, email: user.email, role: user.role || 'user' },
      memberships, allMemberships: request.actor.allMemberships, activeOrganizationId: request.actor.activeOrganizationId,
    });
  });

  router.get('/organizations', async (request, response) => {
    if (request.actor.user.role !== 'super_admin') return error(response, 403, 'Super-admin access required.');
    const query = typeof request.query.query === 'string' ? request.query.query.trim().slice(0, 100) : '';
    try {
      const result = await db.query(
        `SELECT o.id, o.name, o.slug, o."createdAt", o.lifecycle_status AS "lifecycleStatus",
                u.id AS "administratorId", u.name AS "administratorName", u.email AS "administratorEmail"
                ,COALESCE(entitlements.security, 'suspended') AS "securityStatus"
                ,COALESCE(entitlements.attendance, 'suspended') AS "attendanceStatus", COALESCE(entitlements.assessments,'suspended') AS "assessmentsStatus", COALESCE(entitlements.obe,'suspended') AS "obeStatus"
           FROM organization o
           LEFT JOIN LATERAL (
             SELECT m."userId" FROM member m
              WHERE m."organizationId" = o.id AND m.role IN ('owner', 'org_admin')
              ORDER BY CASE WHEN m.role = 'org_admin' THEN 0 ELSE 1 END, m."createdAt" LIMIT 1
           ) administrator_member ON TRUE
           LEFT JOIN "user" u ON u.id = administrator_member."userId"
           LEFT JOIN LATERAL (
             SELECT MAX(status) FILTER (WHERE module_key = 'security') AS security,
                    MAX(status) FILTER (WHERE module_key = 'attendance_beta') AS attendance, MAX(status) FILTER (WHERE module_key='assessments') AS assessments, MAX(status) FILTER (WHERE module_key='obe') AS obe
               FROM organization_entitlements WHERE organization_id = o.id AND starts_at<=NOW() AND (ends_at IS NULL OR ends_at>NOW())
           ) entitlements ON TRUE
          WHERE $1 = ''
             OR POSITION(lower($1) IN lower(o.name)) > 0
             OR POSITION(lower($1) IN lower(COALESCE(u.name, ''))) > 0
             OR POSITION(lower($1) IN lower(COALESCE(u.email, ''))) > 0
          ORDER BY o."createdAt" DESC
          LIMIT 5`,
        [query],
      );
      return response.json({ organizations: result.rows, query, count: result.rowCount });
    } catch {
      return error(response, 503, 'Organizations could not be loaded.');
    }
  });

  router.put('/organizations/:organizationId/entitlements/:moduleKey', async (request, response) => {
    if (request.actor.user.role !== 'super_admin') return error(response, 403, 'Super-admin access required.');
    const moduleKey = request.params.moduleKey;
    const nextStatus = request.body?.status;
    if (!MODULES.includes(moduleKey) || !['active', 'suspended'].includes(nextStatus)) {
      return error(response, 400, 'Invalid subscription module or status.');
    }
    let config;
    try { config = validateSubscriptionConfig(request.body); }
    catch (cause) { return error(response, 400, cause.message); }
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const organization = await client.query(`SELECT id FROM organization WHERE id = $1 FOR UPDATE`, [request.params.organizationId]);
      if (organization.rowCount !== 1) {
        await client.query('ROLLBACK');
        return error(response, 404, 'Organization not found.');
      }
      const previous = await client.query(
        `SELECT status,tier,limits,starts_at,ends_at FROM organization_entitlements WHERE organization_id = $1 AND module_key = $2 FOR UPDATE`,
        [request.params.organizationId, moduleKey],
      );
      await client.query(
        `INSERT INTO organization_entitlements (organization_id, module_key, status, changed_by_user_id,tier,limits,starts_at,ends_at)
         VALUES ($1, $2, $3, $4,$5,$6::jsonb,$7,$8)
         ON CONFLICT (organization_id, module_key) DO UPDATE SET
           status = EXCLUDED.status, changed_by_user_id = EXCLUDED.changed_by_user_id,
           tier=EXCLUDED.tier,limits=EXCLUDED.limits,starts_at=EXCLUDED.starts_at,ends_at=EXCLUDED.ends_at,changed_at = NOW()`,
        [request.params.organizationId, moduleKey, nextStatus, request.actor.user.id,config.tier,JSON.stringify(config.limits),config.startsAt,config.endsAt],
      );
      await client.query(
        `INSERT INTO platform_subscription_audit
           (organization_id, actor_user_id, module_key, previous_status, new_status,previous_config,new_config)
         VALUES ($1, $2, $3, $4, $5,$6::jsonb,$7::jsonb)`,
        [request.params.organizationId, request.actor.user.id, moduleKey, previous.rows[0]?.status || null, nextStatus,JSON.stringify(previous.rows[0] || null),JSON.stringify(config)],
      );
      await client.query('COMMIT');
      return response.json({ organizationId: request.params.organizationId, module: moduleKey, status: nextStatus, ...config });
    } catch {
      await client.query('ROLLBACK');
      return error(response, 409, 'Subscription module could not be updated safely.');
    } finally {
      client.release();
    }
  });

  router.get('/department-enrollments', async (request, response) => {
    const membership = request.actor.memberships.find((item) => item.role === 'department_admin');
    if (!membership) return error(response, 403, 'Department-admin access required.');
    const query = typeof request.query.query === 'string' ? request.query.query.trim().slice(0, 100) : '';
    const personType = request.query.type === 'faculty' ? 'faculty' : 'student';
    try {
      const result = await db.query(
        `WITH assigned_departments AS (
           SELECT d.id, d.name, d.code
             FROM department_admin_assignments assignment
             JOIN departments d ON d.id = assignment.department_id
            WHERE assignment.member_id = $1 AND d.archived_at IS NULL
         ), directory AS (
           SELECT p.id, p.name, p.registration_number AS "registrationNumber",
                  p.person_type AS "personType", p.batch_number AS "batchNumber", semester.name AS "semesterName", p.custom_values AS "customValues", p.created_at AS "createdAt",
                  d.id AS "departmentId", d.name AS "departmentName", d.code AS "departmentCode",
                  enrolled_by.name AS "enrolledBy"
             FROM people p
             JOIN assigned_departments d ON d.id = p.department_id
             LEFT JOIN academic_semesters semester ON semester.id=p.semester_id
             LEFT JOIN "user" enrolled_by ON enrolled_by.id=p.enrolled_by_user_id
            WHERE p.organization_id = $2
              AND p.person_type = $4
              AND p.enrollment_status = 'enrolled'
              AND p.archived_at IS NULL
           UNION ALL
           SELECT b.id, b.display_name AS name, NULL AS "registrationNumber",
                  'student' AS "personType", NULL AS "batchNumber", NULL AS "semesterName", '{}'::jsonb AS "customValues", b.enrolled_at AS "createdAt",
                  d.id AS "departmentId", d.name AS "departmentName", d.code AS "departmentCode",
                  u.name AS "enrolledBy"
             FROM biometric_identity_records b
             JOIN assigned_departments d ON d.id = b.department_id
             JOIN "user" u ON u.id = b.enrolled_by_user_id
            WHERE b.organization_id = $2 AND b.archived_at IS NULL AND b.person_id IS NULL AND $4 = 'student'
         ), filtered AS (
           SELECT * FROM directory
            WHERE $3 = '' OR POSITION(lower($3) IN lower(name)) > 0
                   OR POSITION(lower($3) IN lower(COALESCE("registrationNumber", ''))) > 0
         )
         SELECT *, COUNT(*) OVER()::int AS "filteredCount",
                (SELECT COUNT(*)::int FROM directory) AS "totalEnrolled"
           FROM filtered ORDER BY name, "registrationNumber" LIMIT 100`,
        [membership.memberId, membership.organizationId, query, personType],
      );
      let totalEnrolled = result.rows[0]?.totalEnrolled;
      if (totalEnrolled === undefined) {
        const total = await db.query(
          `SELECT COUNT(*)::int AS count FROM (
             SELECT p.id FROM people p JOIN department_admin_assignments a ON a.department_id = p.department_id
              WHERE a.member_id = $1 AND p.organization_id = $2 AND p.person_type = $3
                AND p.enrollment_status = 'enrolled' AND p.archived_at IS NULL
             UNION ALL
             SELECT b.id FROM biometric_identity_records b JOIN department_admin_assignments a ON a.department_id = b.department_id
              WHERE a.member_id = $1 AND b.organization_id = $2 AND b.archived_at IS NULL AND b.person_id IS NULL AND $3 = 'student'
           ) enrolled`,
          [membership.memberId, membership.organizationId, personType],
        );
        totalEnrolled = total.rows[0].count;
      }
      return response.json({
        enrollments: result.rows.map(({ filteredCount, totalEnrolled: _total, ...row }) => row),
        totalEnrolled,
        filteredCount: result.rows[0]?.filteredCount || 0,
        query,
      });
    } catch {
      return error(response, 503, 'Department enrollments could not be loaded.');
    }
  });

  router.delete('/organizations/:organizationId', (request, response) => {
    if (request.actor.user.role !== 'super_admin') return error(response, 403, 'Super-admin access required.');
    const denial = permanentOrganizationDeletionDenied();
    return error(response, denial.status, denial.message);
  });

  router.post('/organizations/:organizationId/suspension', async (request, response) => {
    if (request.actor.user.role !== 'super_admin') return error(response, 403, 'Super-admin access required.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const organization = await client.query(
        `SELECT id, name, lifecycle_status AS "lifecycleStatus"
           FROM organization WHERE id=$1 FOR UPDATE`,
        [request.params.organizationId],
      );
      if (organization.rowCount !== 1) {
        await client.query('ROLLBACK');
        return error(response, 404, 'Organization not found.');
      }
      let input;
      try {
        input = validateOrganizationSuspension(request.body, organization.rows[0].name);
      } catch (cause) {
        await client.query('ROLLBACK');
        return error(response, 400, cause.message);
      }
      const previousStatus = organization.rows[0].lifecycleStatus;
      if (previousStatus === 'suspended') {
        await client.query('ROLLBACK');
        return response.json({
          organization: { id: organization.rows[0].id, name: organization.rows[0].name },
          status: 'suspended',
          changed: false,
        });
      }
      await client.query(
        `UPDATE organization
            SET lifecycle_status='suspended', lifecycle_changed_at=NOW(), lifecycle_changed_by_user_id=$2
          WHERE id=$1`,
        [request.params.organizationId, request.actor.user.id],
      );
      await client.query(
        `UPDATE organization_entitlements
            SET status='suspended', changed_by_user_id=$2, changed_at=NOW()
          WHERE organization_id=$1 AND status='active'`,
        [request.params.organizationId, request.actor.user.id],
      );
      await client.query(
        `INSERT INTO platform_organization_lifecycle_audit
           (organization_id, organization_name, actor_user_id, action, previous_status, new_status, reason)
         VALUES ($1,$2,$3,'SUSPEND_ORGANIZATION',$4,'suspended',$5)`,
        [request.params.organizationId, organization.rows[0].name, request.actor.user.id, previousStatus, input.reason],
      );
      await client.query('COMMIT');
      return response.json({
        organization: { id: organization.rows[0].id, name: organization.rows[0].name },
        status: 'suspended',
        changed: true,
      });
    } catch {
      await client.query('ROLLBACK');
      return error(response, 409, 'The organization could not be suspended safely.');
    } finally {
      client.release();
    }
  });

  router.post('/organizations', async (request, response) => {
    if (request.actor.user.role !== 'super_admin') return error(response, 403, 'Super-admin access required.');
    const validation = validateAccount(request.body);
    if (validation) return error(response, 400, validation);
    const name = request.body.organizationName?.trim();
    const slug = request.body.organizationSlug?.trim().toLowerCase();
    if (!name || !SLUG.test(slug || '')) return error(response, 400, 'Organization name and a valid lowercase slug are required.');

    let createdUser;
    try {
      const result = await auth.api.createUser({ body: {
        name: request.body.name.trim(), email: request.body.email.trim().toLowerCase(),
        password: request.body.password, role: 'user',
      } });
      createdUser = result.user;
      const organization = await auth.api.createOrganization({ body: { name, slug, userId: createdUser.id } });
      await db.query(`UPDATE member SET role = 'org_admin' WHERE "userId" = $1 AND "organizationId" = $2`, [createdUser.id, organization.id]);
      return response.status(201).json({
        organization: { id: organization.id, name: organization.name, slug: organization.slug },
        administrator: { id: createdUser.id, name: createdUser.name, email: createdUser.email, role: 'org_admin' },
      });
    } catch (cause) {
      if (createdUser?.id) await removeCreatedUser(createdUser.id);
      return error(response, 409, cause?.message || 'The organization administrator could not be provisioned.');
    }
  });

  router.post('/departments', async (request, response) => {
    const orgMemberships = request.actor.memberships.filter((membership) => ['owner', 'org_admin'].includes(membership.role));
    if (orgMemberships.length !== 1) return error(response, 403, 'Exactly one organization-admin membership is required.');
    const validation = validateAccount(request.body);
    if (validation) return error(response, 400, validation);
    const departmentName = request.body.departmentName?.trim();
    const departmentCode = request.body.departmentCode?.trim().toUpperCase();
    if (!departmentName || !CODE.test(departmentCode || '')) return error(response, 400, 'Department name and a 2–16 character uppercase code are required.');

    const organizationId = orgMemberships[0].organizationId;
    let createdUser;
    try {
      const result = await auth.api.createUser({ body: {
        name: request.body.name.trim(), email: request.body.email.trim().toLowerCase(),
        password: request.body.password, role: 'user',
      } });
      createdUser = result.user;
      await auth.api.addMember({ body: { userId: createdUser.id, role: 'department_admin', organizationId } });

      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const department = await client.query(
          `INSERT INTO departments (id, organization_id, code, name)
           VALUES ($1, $2, $3, $4) RETURNING id, code, name`,
          [randomUUID(), organizationId, departmentCode, departmentName],
        );
        const member = await client.query(
          `SELECT id FROM member WHERE "userId" = $1 AND "organizationId" = $2 AND role = 'department_admin'`,
          [createdUser.id, organizationId],
        );
        if (member.rowCount !== 1) throw new Error('Department administrator membership was not created.');
        await client.query(
          `INSERT INTO department_admin_assignments (department_id, member_id) VALUES ($1, $2)`,
          [department.rows[0].id, member.rows[0].id],
        );
        await client.query('COMMIT');
        return response.status(201).json({
          department: department.rows[0],
          administrator: { id: createdUser.id, name: createdUser.name, email: createdUser.email, role: 'department_admin' },
        });
      } catch (cause) {
        await client.query('ROLLBACK');
        throw cause;
      } finally {
        client.release();
      }
    } catch (cause) {
      if (createdUser?.id) await removeCreatedUser(createdUser.id);
      return error(response, 409, cause?.message || 'The department administrator could not be provisioned.');
    }
  });

  router.get('/organization/departments',async(request,response)=>{
    const membership=request.actor.memberships.find((item)=>['owner','org_admin'].includes(item.role));if(!membership)return error(response,403,'Organization-admin access required.');
    try{const result=await db.query(`SELECT d.id,d.code,d.name,d.created_at AS "createdAt",m.id AS "administratorMemberId",u.name AS "administratorName",u.email AS "administratorEmail" FROM departments d LEFT JOIN department_admin_assignments a ON a.department_id=d.id LEFT JOIN member m ON m.id=a.member_id AND m.role='department_admin' LEFT JOIN "user" u ON u.id=m."userId" WHERE d.organization_id=$1 AND d.archived_at IS NULL ORDER BY d.name`,[membership.organizationId]);return response.json({departments:result.rows});}catch{return error(response,503,'Departments could not be loaded.');}
  });

  router.delete('/organization/departments/:departmentId',async(request,response)=>{
    const membership=request.actor.memberships.find((item)=>['owner','org_admin'].includes(item.role));if(!membership)return error(response,403,'Organization-admin access required.');
    const reason=request.body?.reason?.trim();if(!reason)return error(response,400,'A deletion reason is required.');const client=await db.connect();try{await client.query('BEGIN');
      const department=await client.query(`SELECT id,name FROM departments WHERE id=$1 AND organization_id=$2 AND archived_at IS NULL FOR UPDATE`,[request.params.departmentId,membership.organizationId]);if(department.rowCount!==1){await client.query('ROLLBACK');return error(response,404,'Department not found.');}
      const members=await client.query(`SELECT DISTINCT m.id,m."userId" FROM department_admin_assignments a JOIN member m ON m.id=a.member_id WHERE a.department_id=$1`,[request.params.departmentId]);
      await client.query(`UPDATE departments SET archived_at=NOW(),updated_at=NOW() WHERE id=$1`,[request.params.departmentId]);await client.query(`UPDATE cameras SET enabled=false,archived_at=COALESCE(archived_at,NOW()),updated_at=NOW() WHERE department_id=$1`,[request.params.departmentId]);await client.query(`UPDATE courses SET archived_at=COALESCE(archived_at,NOW()) WHERE department_id=$1`,[request.params.departmentId]);await client.query(`UPDATE teachers SET archived_at=COALESCE(archived_at,NOW()) WHERE department_id=$1`,[request.params.departmentId]);await client.query(`DELETE FROM department_admin_assignments WHERE department_id=$1`,[request.params.departmentId]);for(const member of members.rows)await client.query(`DELETE FROM member WHERE id=$1`,[member.id]);
      await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,reason) VALUES ($1,$2,$3,'ARCHIVE_DEPARTMENT','department',$2,$4::jsonb,$5)`,[membership.organizationId,request.params.departmentId,request.actor.user.id,JSON.stringify({name:department.rows[0].name}),reason]);await client.query('COMMIT');return response.json({archived:true,id:request.params.departmentId,name:department.rows[0].name});
    }catch{await client.query('ROLLBACK');return error(response,409,'Department could not be removed safely.');}finally{client.release();}
  });

  router.delete('/organization/department-admins/:memberId',async(request,response)=>{
    const membership=request.actor.memberships.find((item)=>['owner','org_admin'].includes(item.role));if(!membership)return error(response,403,'Organization-admin access required.');const reason=request.body?.reason?.trim();if(!reason)return error(response,400,'A removal reason is required.');const client=await db.connect();try{await client.query('BEGIN');
      const target=await client.query(`SELECT m.id,m."userId",u.name,u.email,a.department_id FROM member m JOIN "user" u ON u.id=m."userId" JOIN department_admin_assignments a ON a.member_id=m.id JOIN departments d ON d.id=a.department_id WHERE m.id=$1 AND m."organizationId"=$2 AND m.role='department_admin' AND d.archived_at IS NULL FOR UPDATE`,[request.params.memberId,membership.organizationId]);if(target.rowCount!==1){await client.query('ROLLBACK');return error(response,404,'Department administrator not found.');}
      await client.query(`DELETE FROM department_admin_assignments WHERE member_id=$1`,[request.params.memberId]);await client.query(`DELETE FROM member WHERE id=$1`,[request.params.memberId]);await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,reason) VALUES ($1,$2,$3,'REMOVE_DEPARTMENT_ADMIN','department_admin',$4,$5::jsonb,$6)`,[membership.organizationId,target.rows[0].department_id,request.actor.user.id,request.params.memberId,JSON.stringify({name:target.rows[0].name,email:target.rows[0].email}),reason]);await client.query('COMMIT');return response.json({removed:true});
    }catch{await client.query('ROLLBACK');return error(response,409,'Department administrator could not be removed.');}finally{client.release();}
  });

  router.post('/organization/departments/:departmentId/administrator',async(request,response)=>{
    const membership=request.actor.memberships.find((item)=>['owner','org_admin'].includes(item.role));if(!membership)return error(response,403,'Organization-admin access required.');const validation=validateAccount(request.body);if(validation)return error(response,400,validation);let createdUser;try{
      const department=await db.query(`SELECT id,name FROM departments WHERE id=$1 AND organization_id=$2 AND archived_at IS NULL`,[request.params.departmentId,membership.organizationId]);if(department.rowCount!==1)return error(response,404,'Department not found.');const result=await auth.api.createUser({body:{name:request.body.name.trim(),email:request.body.email.trim().toLowerCase(),password:request.body.password,role:'user'}});createdUser=result.user;await auth.api.addMember({body:{userId:createdUser.id,role:'department_admin',organizationId:membership.organizationId}});const client=await db.connect();try{await client.query('BEGIN');const next=await client.query(`SELECT id FROM member WHERE "userId"=$1 AND "organizationId"=$2 AND role='department_admin'`,[createdUser.id,membership.organizationId]);const old=await client.query(`SELECT member_id FROM department_admin_assignments WHERE department_id=$1`,[request.params.departmentId]);await client.query(`DELETE FROM department_admin_assignments WHERE department_id=$1`,[request.params.departmentId]);for(const row of old.rows)await client.query(`DELETE FROM member WHERE id=$1`,[row.member_id]);await client.query(`INSERT INTO department_admin_assignments (department_id,member_id) VALUES ($1,$2)`,[request.params.departmentId,next.rows[0].id]);await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,after_values,reason) VALUES ($1,$2,$3,'REPLACE_DEPARTMENT_ADMIN','department_admin',$4,$5::jsonb,$6)`,[membership.organizationId,request.params.departmentId,request.actor.user.id,next.rows[0].id,JSON.stringify({name:createdUser.name,email:createdUser.email}),request.body.reason?.trim()||'Administrator replacement']);await client.query('COMMIT');return response.status(201).json({administrator:{name:createdUser.name,email:createdUser.email}});}catch(cause){await client.query('ROLLBACK');throw cause;}finally{client.release();}
    }catch{if(createdUser?.id)await removeCreatedUser(createdUser.id);return error(response,409,'Department administrator could not be replaced.');}
  });

  router.get('/academic/catalog', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope) return error(response, 403, 'Department academic-scheduling access required.');
    const { membership, departmentIds } = scope;
    try {
      const result = await db.query(
        `SELECT
          (SELECT COALESCE(json_agg(x ORDER BY x.name), '[]') FROM (SELECT id, code, name FROM departments WHERE organization_id=$1 AND ($2::uuid[] IS NULL OR id=ANY($2)) AND archived_at IS NULL) x) departments,
          (SELECT COALESCE(json_agg(x ORDER BY x.name), '[]') FROM (SELECT r.id, r.code, r.name, r.department_id AS "departmentId", r.room_type AS "roomType", r.capacity, c.id AS "cameraId", ($2::uuid[] IS NOT NULL AND r.department_id<>ALL($2)) AS shared, ARRAY(SELECT g.department_id::text FROM room_department_grants g WHERE g.room_id=r.id AND g.revoked_at IS NULL) AS "allowedDepartmentIds" FROM rooms r LEFT JOIN cameras c ON c.room_id=r.id AND c.enabled AND c.archived_at IS NULL WHERE r.organization_id=$1 AND ($2::uuid[] IS NULL OR r.department_id=ANY($2) OR EXISTS(SELECT 1 FROM room_department_grants g WHERE g.room_id=r.id AND g.department_id=ANY($2) AND g.revoked_at IS NULL)) AND r.archived_at IS NULL) x) rooms,
          (SELECT COALESCE(json_agg(x ORDER BY x."academicLevel"), '[]') FROM (SELECT id, name, academic_level AS "academicLevel", semester_type AS "semesterType", is_active AS "isActive", department_id AS "departmentId", starts_on AS "startsOn", ends_on AS "endsOn" FROM academic_semesters WHERE organization_id=$1 AND ($2::uuid[] IS NULL OR (department_id=ANY($2) AND is_active)) AND archived_at IS NULL) x) semesters,
          (SELECT COALESCE(json_agg(x ORDER BY x."semesterId",x.code), '[]') FROM (
             SELECT section.id::text,section.code,section.department_id AS "departmentId",section.semester_id AS "semesterId",false AS implicit FROM academic_sections section JOIN academic_semesters s ON s.id=section.semester_id WHERE section.organization_id=$1 AND ($2::uuid[] IS NULL OR (section.department_id=ANY($2) AND s.is_active)) AND section.archived_at IS NULL
             UNION ALL
             SELECT 'default-'||s.id::text,'A',s.department_id,s.id,true FROM academic_semesters s WHERE s.organization_id=$1 AND ($2::uuid[] IS NULL OR (s.department_id=ANY($2) AND s.is_active)) AND s.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM academic_sections section WHERE section.semester_id=s.id AND section.archived_at IS NULL)
          ) x) sections,
          (SELECT COALESCE(json_agg(x ORDER BY x.code), '[]') FROM (SELECT id, code, title, credit_hours AS "creditHours", delivery_type AS "deliveryType", department_id AS "departmentId", semester_id AS "semesterId" FROM courses WHERE organization_id=$1 AND ($2::uuid[] IS NULL OR department_id=ANY($2)) AND archived_at IS NULL) x) courses,
          (SELECT COALESCE(json_agg(x ORDER BY x.code), '[]') FROM (SELECT co.id, co.semester_id AS "semesterId", co.department_id AS "departmentId", c.code, c.title FROM course_offerings co JOIN courses c ON c.id = co.course_id WHERE co.organization_id = $1 AND ($2::uuid[] IS NULL OR co.department_id = ANY($2)) AND co.archived_at IS NULL AND c.archived_at IS NULL) x) offerings,
          (SELECT COALESCE(json_agg(x ORDER BY x.name), '[]') FROM (SELECT t.id, p.name, p.id AS "personId", t.department_id AS "departmentId", d.code AS "departmentCode", d.name AS "departmentName", t.specialization, u.email, ARRAY(SELECT tq.course_id::text FROM teacher_course_qualifications tq JOIN courses c ON c.id=tq.course_id WHERE tq.teacher_id=t.id AND c.archived_at IS NULL) AS "approvedCourseIds" FROM teachers t JOIN people p ON p.id=t.person_id JOIN departments d ON d.id=t.department_id LEFT JOIN "user" u ON u.id=t.user_id WHERE t.organization_id=$1 AND ($2::uuid[] IS NULL OR t.department_id=ANY($2) OR EXISTS(SELECT 1 FROM teacher_course_qualifications tq JOIN courses qc ON qc.id=tq.course_id WHERE tq.teacher_id=t.id AND qc.archived_at IS NULL AND qc.department_id=ANY($2))) AND t.archived_at IS NULL) x) teachers,
          (SELECT COALESCE(json_agg(x ORDER BY x."courseCode", x."dayOfWeek", x."startTime"), '[]') FROM (
             SELECT te.id, co.id AS "offeringId", co.semester_id AS "semesterId", co.department_id AS "departmentId", c.code AS "courseCode", c.title AS "courseTitle", s.name AS semester,
                    p.name AS teacher, r.code AS "roomCode", r.name AS "roomName", te.day_of_week AS "dayOfWeek",
                    te.start_time::text AS "startTime", te.end_time::text AS "endTime", te.effective_from AS "effectiveFrom", te.effective_until AS "effectiveUntil"
             FROM timetable_entries te JOIN course_offerings co ON co.id=te.offering_id JOIN courses c ON c.id=co.course_id
             JOIN academic_semesters s ON s.id=co.semester_id JOIN teachers t ON t.id=co.teacher_id JOIN people p ON p.id=t.person_id
             JOIN rooms r ON r.id=te.room_id WHERE te.organization_id=$1 AND ($2::uuid[] IS NULL OR (te.department_id=ANY($2) AND s.is_active)) AND te.archived_at IS NULL AND co.archived_at IS NULL
          ) x) timetable`,
        [membership.organizationId, departmentIds],
      );
      return response.json(result.rows[0]);
    } catch (cause) { return error(response, 503, 'Academic configuration could not be loaded.'); }
  });

  router.post('/academic/teachers', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope) return error(response, 403, 'Department academic-scheduling access required.');
    const { membership, departmentIds } = scope;
    const schedulingOnly = request.body?.schedulingOnly === true;
    const validation = schedulingOnly
      ? (!request.body?.name?.trim() ? 'Teacher name is required.' : null)
      : validateAccount(request.body);
    if (validation) return error(response, 400, validation);
    let departmentId = request.body.departmentId;
    const linkedPersonId = request.body.personId || null;
    let createdUser;
    try {
      if (linkedPersonId) {
        const person = await db.query(`SELECT id,department_id FROM people WHERE id=$1 AND organization_id=$2 AND person_type='faculty' AND enrollment_status='enrolled' AND archived_at IS NULL`, [linkedPersonId, membership.organizationId]);
        if (person.rowCount !== 1) return error(response, 400, 'Select a biometrically enrolled teacher in your organization.');
        departmentId = String(person.rows[0].department_id);
      }
      const department = await db.query('SELECT id FROM departments WHERE id=$1 AND organization_id=$2 AND ($3::uuid[] IS NULL OR id=ANY($3)) AND archived_at IS NULL', [departmentId, membership.organizationId, departmentIds]);
      if (department.rowCount !== 1) return error(response, 400, 'Select a department in this organization.');
      if (!schedulingOnly) {
        const result = await auth.api.createUser({ body: { name: request.body.name.trim(), email: request.body.email.trim().toLowerCase(), password: request.body.password, role: 'user' } });
        createdUser = result.user;
        await auth.api.addMember({ body: { userId: createdUser.id, role: 'teacher', organizationId: membership.organizationId } });
      }
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const personId = linkedPersonId || randomUUID(); const teacherId = randomUUID();
        if (linkedPersonId) await client.query(`UPDATE people SET name=$1,updated_at=NOW() WHERE id=$2`, [request.body.name.trim(), personId]);
        else await client.query(`INSERT INTO people (id, organization_id, department_id, person_type, name) VALUES ($1,$2,$3,'faculty',$4)`, [personId, membership.organizationId, departmentId, request.body.name.trim()]);
        await client.query(`INSERT INTO teachers (id, organization_id, department_id, person_id, user_id, specialization) VALUES ($1,$2,$3,$4,$5,$6)`, [teacherId, membership.organizationId, departmentId, personId, createdUser?.id || null, request.body.specialization?.trim() || (schedulingOnly ? 'Scheduling record - biometric enrollment pending' : null)]);
        const courseIds = Array.isArray(request.body.courseIds) ? [...new Set(request.body.courseIds)] : [];
        if (courseIds.length && !schedulingOnly && !request.body.semesterId) throw new Error('A semester is required when assigning courses.');
        for (const courseId of courseIds) {
          const course = schedulingOnly
            ? await client.query(`SELECT id,department_id FROM courses WHERE id=$1 AND organization_id=$2 AND ($3::uuid[] IS NULL OR department_id=ANY($3)) AND archived_at IS NULL`, [courseId, membership.organizationId, departmentIds])
            : await client.query(`SELECT c.id,c.department_id FROM courses c JOIN academic_semesters s ON s.id=$2 AND s.department_id=c.department_id AND s.organization_id=c.organization_id WHERE c.id=$1 AND c.organization_id=$3 AND ($4::uuid[] IS NULL OR c.department_id=ANY($4)) AND c.archived_at IS NULL AND s.archived_at IS NULL`, [courseId, request.body.semesterId, membership.organizationId, departmentIds]);
          if (course.rowCount !== 1) throw new Error('A selected course or semester is outside your department.');
          await client.query(`INSERT INTO teacher_course_qualifications(teacher_id,course_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, [teacherId,courseId]);
          if (!schedulingOnly) await client.query(`INSERT INTO course_offerings (id,organization_id,department_id,course_id,semester_id,teacher_id) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (course_id,semester_id,teacher_id) DO NOTHING`, [randomUUID(),membership.organizationId,course.rows[0].department_id,courseId,request.body.semesterId,teacherId]);
        }
        await client.query(`INSERT INTO tenant_audit_events (organization_id, department_id, actor_user_id, action, target_type, target_id, after_values) VALUES ($1,$2,$3,'CREATE_TEACHER','teacher',$4,$5::jsonb)`, [membership.organizationId, departmentId, request.actor.user.id, teacherId, JSON.stringify({ name: request.body.name.trim(), schedulingOnly, email: createdUser ? request.body.email.trim().toLowerCase() : null })]);
        await client.query('COMMIT');
        return response.status(201).json({ teacher: { id: teacherId, name: request.body.name.trim(), email: createdUser ? request.body.email.trim().toLowerCase() : null, schedulingOnly, departmentId, assignedCourses: courseIds.length } });
      } catch (cause) { await client.query('ROLLBACK'); throw cause; } finally { client.release(); }
    } catch (cause) { if (createdUser?.id) await removeCreatedUser(createdUser.id); return error(response, 409, 'Teacher could not be provisioned.'); }
  });

  router.patch('/academic/teachers/:teacherId', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope) return error(response, 403, 'Department academic-scheduling access required.');
    const name = request.body?.name?.trim();
    if (!name) return error(response, 400, 'Teacher name is required.');
    const courseIds = Array.isArray(request.body?.courseIds) ? [...new Set(request.body.courseIds)] : [];
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const teacher = await client.query(`SELECT t.id,t.person_id,t.department_id,p.name,t.specialization FROM teachers t JOIN people p ON p.id=t.person_id WHERE t.id=$1 AND t.organization_id=$2 AND ($3::uuid[] IS NULL OR t.department_id=ANY($3)) AND t.archived_at IS NULL FOR UPDATE OF t,p`, [request.params.teacherId, scope.membership.organizationId, scope.departmentIds]);
      if (teacher.rowCount !== 1) { await client.query('ROLLBACK'); return error(response, 404, 'Faculty member not found in your authorized scope.'); }
      if (courseIds.length) {
        const courses = await client.query(`SELECT id::text FROM courses WHERE id=ANY($1::uuid[]) AND organization_id=$2 AND department_id=$3 AND archived_at IS NULL`, [courseIds, scope.membership.organizationId, teacher.rows[0].department_id]);
        if (courses.rowCount !== courseIds.length) { await client.query('ROLLBACK'); return error(response, 400, 'Approved courses must belong to the faculty member’s department.'); }
      }
      await client.query(`UPDATE people SET name=$1,updated_at=NOW() WHERE id=$2`, [name, teacher.rows[0].person_id]);
      await client.query(`UPDATE teachers SET specialization=$1 WHERE id=$2`, [request.body?.specialization?.trim() || null, request.params.teacherId]);
      await client.query(`DELETE FROM teacher_course_qualifications tq USING courses c WHERE tq.teacher_id=$1 AND tq.course_id=c.id AND c.department_id=$2`, [request.params.teacherId, teacher.rows[0].department_id]);
      for (const courseId of courseIds) await client.query(`INSERT INTO teacher_course_qualifications(teacher_id,course_id) VALUES($1,$2)`, [request.params.teacherId, courseId]);
      await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,after_values) VALUES ($1,$2,$3,'UPDATE_TEACHER_SCHEDULING','teacher',$4,$5::jsonb,$6::jsonb)`, [scope.membership.organizationId, teacher.rows[0].department_id, request.actor.user.id, request.params.teacherId, JSON.stringify({ name: teacher.rows[0].name, specialization: teacher.rows[0].specialization }), JSON.stringify({ name, specialization: request.body?.specialization?.trim() || null, courseIds })]);
      await client.query('COMMIT');
      return response.json({ updated: true });
    } catch { await client.query('ROLLBACK'); return error(response, 409, 'Faculty scheduling details could not be updated.'); } finally { client.release(); }
  });

  router.post('/academic/resources', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope) return error(response, 403, 'Department academic-scheduling access required.');
    const { membership, departmentIds } = scope;
    const kind = request.body?.kind; const id = randomUUID(); const org = membership.organizationId;
    try {
      let created;
      if (kind === 'room') created = await db.query(`INSERT INTO rooms (id,organization_id,department_id,code,name) SELECT $1,$2,d.id,$3,$4 FROM departments d WHERE d.id=$5 AND d.organization_id=$2 AND ($6::uuid[] IS NULL OR d.id=ANY($6)) AND d.archived_at IS NULL RETURNING id`, [id,org,request.body.code?.trim().toUpperCase(),request.body.name?.trim(),request.body.departmentId,departmentIds]);
      else if (kind === 'semester') {
        const organizationAdmin = request.actor.memberships.find((item) => canScheduleSemester(item, org));
        if (!organizationAdmin) return error(response, 403, 'Only an organization administrator can schedule a new semester.');
        const academicLevel = Number(request.body.academicLevel); const semesterType = semesterTypeForLevel(academicLevel);
        const selectedDepartments = [...new Set(Array.isArray(request.body.departmentIds) ? request.body.departmentIds : [])];
        if (!semesterType) return error(response, 400, 'Semester number must be between 1 and 8.');
        if (!selectedDepartments.length) return error(response, 400, 'Select at least one department.');
        const client = await db.connect();
        try {
          await client.query('BEGIN');
          const allowed = await client.query(`SELECT id::text FROM departments WHERE organization_id=$1 AND id=ANY($2::uuid[]) AND archived_at IS NULL`, [org, selectedDepartments]);
          if (allowed.rowCount !== selectedDepartments.length) { await client.query('ROLLBACK'); return error(response, 400, 'One or more selected departments are invalid.'); }
          const semesterIds = [];
          for (const departmentId of selectedDepartments) {
            const semesterId = randomUUID();
            await client.query(`INSERT INTO academic_semesters (id,organization_id,department_id,name,academic_level,semester_type,starts_on,ends_on) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [semesterId,org,departmentId,request.body.name?.trim(),academicLevel,semesterType,request.body.startsOn,request.body.endsOn]);
            await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,after_values) VALUES ($1,$2,$3,'CREATE_ACADEMIC_RESOURCE','semester',$4,$5::jsonb)`, [org,departmentId,request.actor.user.id,semesterId,JSON.stringify({ ...request.body, departmentId })]);
            semesterIds.push(semesterId);
          }
          await client.query('COMMIT');
          return response.status(201).json({ ids: semesterIds, kind, departmentsScheduled: semesterIds.length });
        } catch (cause) { await client.query('ROLLBACK'); throw cause; } finally { client.release(); }
      }
      else if (kind === 'course') {const deliveryType=request.body.deliveryType==='lab'?'lab':'lecture';const credits=deliveryType==='lab'?1:request.body.creditHours;created = await db.query(`INSERT INTO courses (id,organization_id,department_id,code,title,credit_hours,delivery_type) SELECT $1,$2,d.id,$3,$4,$5,$6 FROM departments d WHERE d.id=$7 AND d.organization_id=$2 AND ($8::uuid[] IS NULL OR d.id=ANY($8)) AND d.archived_at IS NULL RETURNING id`, [id,org,request.body.code?.trim().toUpperCase(),request.body.title?.trim(),credits,deliveryType,request.body.departmentId,departmentIds]);}
      else if (kind === 'timetable') {
        const offeringId = randomUUID();
        const client = await db.connect();
        try { await client.query('BEGIN');
          const scope = await client.query(`SELECT c.department_id FROM courses c JOIN academic_semesters s ON s.id=$2 AND s.organization_id=c.organization_id AND s.department_id=c.department_id AND s.is_active JOIN teachers t ON t.id=$3 AND t.organization_id=c.organization_id JOIN rooms r ON r.id=$4 AND r.organization_id=c.organization_id WHERE c.id=$1 AND c.organization_id=$5 AND c.archived_at IS NULL`, [request.body.courseId,request.body.semesterId,request.body.teacherId,request.body.roomId,org]);
          if (scope.rowCount !== 1 || (departmentIds && !departmentIds.includes(String(scope.rows[0].department_id)))) throw new Error('Invalid timetable relationship.');
          const conflict = await client.query(`SELECT 1 FROM timetable_entries te JOIN course_offerings co ON co.id=te.offering_id
            WHERE te.organization_id=$1 AND te.day_of_week=$2 AND te.archived_at IS NULL
              AND te.start_time < $4::time AND te.end_time > $3::time
              AND (te.room_id=$5 OR co.teacher_id=$6) LIMIT 1`, [org,request.body.dayOfWeek,request.body.startTime,request.body.endTime,request.body.roomId,request.body.teacherId]);
          if (conflict.rowCount) throw new Error('Teacher or room already has an overlapping class.');
          const existing = await client.query(`SELECT id FROM course_offerings WHERE organization_id=$1 AND course_id=$2 AND semester_id=$3 AND teacher_id=$4 AND archived_at IS NULL`, [org,request.body.courseId,request.body.semesterId,request.body.teacherId]);
          const selectedOffering = existing.rows[0]?.id || offeringId;
          if (!existing.rowCount) await client.query(`INSERT INTO course_offerings (id,organization_id,department_id,course_id,semester_id,teacher_id) VALUES ($1,$2,$3,$4,$5,$6)`, [selectedOffering,org,scope.rows[0].department_id,request.body.courseId,request.body.semesterId,request.body.teacherId]);
          created = await client.query(`INSERT INTO timetable_entries (id,organization_id,department_id,offering_id,room_id,day_of_week,start_time,end_time,effective_from,effective_until) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, [id,org,scope.rows[0].department_id,selectedOffering,request.body.roomId,request.body.dayOfWeek,request.body.startTime,request.body.endTime,request.body.effectiveFrom,request.body.effectiveUntil||null]);
          await client.query('COMMIT');
        } catch (cause) { await client.query('ROLLBACK'); throw cause; } finally { client.release(); }
      } else return error(response, 400, 'Unsupported academic resource.');
      if (!created?.rowCount) return error(response, 400, 'Invalid or incomplete academic configuration.');
      await db.query(`INSERT INTO tenant_audit_events (organization_id,actor_user_id,action,target_type,target_id,after_values) VALUES ($1,$2,'CREATE_ACADEMIC_RESOURCE',$3,$4,$5::jsonb)`, [org,request.actor.user.id,kind,id,JSON.stringify(request.body)]);
      return response.status(201).json({ id, kind });
    } catch (cause) { return error(response, 409, 'Academic resource conflicts with existing data or is invalid.'); }
  });

  router.patch('/academic/semesters/:semesterId/active', async (request, response) => {
    const membership = request.actor.memberships.find((item) => ['owner','org_admin'].includes(item.role) && item.attendanceEnabled);
    if (!membership) return error(response, 403, 'Organization-admin academic-scheduling access required.');
    if (typeof request.body?.active !== 'boolean') return error(response, 400, 'Active state must be true or false.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`semester-activation:${membership.organizationId}`]);
      const semester = await client.query(`SELECT id,department_id,name,academic_level,semester_type,is_active FROM academic_semesters WHERE id=$1 AND organization_id=$2 AND archived_at IS NULL FOR UPDATE`, [request.params.semesterId, membership.organizationId]);
      if (semester.rowCount !== 1) { await client.query('ROLLBACK'); return error(response, 404, 'Semester not found.'); }
      const active = await client.query(`SELECT COUNT(*)::int AS count FROM academic_semesters WHERE organization_id=$1 AND is_active AND archived_at IS NULL`, [membership.organizationId]);
      if (!canActivateSemester(active.rows[0].count, semester.rows[0].is_active, request.body.active)) {
        await client.query('ROLLBACK');
        return error(response, 409, `At most ${MAX_ACTIVE_SEMESTERS} semesters can be active for timetable generation. Deactivate another semester first.`);
      }
      const expectedType = semesterTypeForLevel(semester.rows[0].academic_level);
      if (!expectedType) { await client.query('ROLLBACK'); return error(response, 409, 'Set a semester number from 1 to 8 before activating this semester.'); }
      await client.query(`UPDATE academic_semesters SET is_active=$1,semester_type=$2 WHERE id=$3`, [request.body.active, expectedType, request.params.semesterId]);
      await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,after_values) VALUES ($1,$2,$3,'SET_SEMESTER_ACTIVE','academic_semester',$4,$5::jsonb,$6::jsonb)`, [membership.organizationId, semester.rows[0].department_id, request.actor.user.id, request.params.semesterId, JSON.stringify({ active: semester.rows[0].is_active, semesterType: semester.rows[0].semester_type }), JSON.stringify({ active: request.body.active, semesterType: expectedType })]);
      await client.query('COMMIT');
      return response.json({ updated: true, active: request.body.active, semesterType: expectedType });
    } catch { await client.query('ROLLBACK'); return error(response, 409, 'Semester active state could not be changed.'); } finally { client.release(); }
  });

  router.patch('/academic/semesters/:semesterId', async (request, response) => {
    const membership = request.actor.memberships.find((item) => ['owner','org_admin'].includes(item.role) && item.attendanceEnabled);
    if (!membership) return error(response, 403, 'Organization-admin academic-scheduling access required.');
    const name = request.body?.name?.trim();
    const academicLevel = Number(request.body?.academicLevel);
    const semesterType = semesterTypeForLevel(academicLevel);
    const startsOn = request.body?.startsOn;
    const endsOn = request.body?.endsOn;
    if (!name || !semesterType || !startsOn || !endsOn) return error(response, 400, 'Name, semester number, start date, and end date are required.');
    if (endsOn < startsOn) return error(response, 400, 'Semester end date cannot be before its start date.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const semester = await client.query(`SELECT id,department_id,name,academic_level,semester_type,starts_on,ends_on FROM academic_semesters WHERE id=$1 AND organization_id=$2 AND archived_at IS NULL FOR UPDATE`, [request.params.semesterId, membership.organizationId]);
      if (semester.rowCount !== 1) { await client.query('ROLLBACK'); return error(response, 404, 'Semester not found.'); }
      await client.query(`UPDATE academic_semesters SET name=$1,academic_level=$2,semester_type=$3,starts_on=$4,ends_on=$5 WHERE id=$6`, [name, academicLevel, semesterType, startsOn, endsOn, request.params.semesterId]);
      await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,after_values) VALUES ($1,$2,$3,'UPDATE_SEMESTER','academic_semester',$4,$5::jsonb,$6::jsonb)`, [membership.organizationId, semester.rows[0].department_id, request.actor.user.id, request.params.semesterId, JSON.stringify(semester.rows[0]), JSON.stringify({ name, academicLevel, semesterType, startsOn, endsOn })]);
      await client.query('COMMIT');
      return response.json({ updated: true, semesterType });
    } catch { await client.query('ROLLBACK'); return error(response, 409, 'Semester could not be updated. Check that its number is not already used by this department.'); } finally { client.release(); }
  });

  router.delete('/academic/semesters/:semesterId', async (request, response) => {
    const membership = request.actor.memberships.find((item) => ['owner','org_admin'].includes(item.role) && item.attendanceEnabled);
    if (!membership) return error(response, 403, 'Organization-admin academic-scheduling access required.');
    const reason = request.body?.reason?.trim();
    if (!reason || reason.length < 5) return error(response, 400, 'A removal reason of at least 5 characters is required.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const semester = await client.query(`SELECT id,department_id,name,academic_level,semester_type,is_active FROM academic_semesters WHERE id=$1 AND organization_id=$2 AND archived_at IS NULL FOR UPDATE`, [request.params.semesterId, membership.organizationId]);
      if (semester.rowCount !== 1) { await client.query('ROLLBACK'); return error(response, 404, 'Semester not found.'); }
      const dependencies = await client.query(`SELECT
        EXISTS(SELECT 1 FROM course_offerings WHERE semester_id=$1 AND archived_at IS NULL) AS offerings,
        EXISTS(SELECT 1 FROM people WHERE semester_id=$1 AND archived_at IS NULL) AS students,
        EXISTS(SELECT 1 FROM semester_change_requests WHERE semester_id=$1 AND status='pending') AS requests`, [request.params.semesterId]);
      const used = dependencies.rows[0];
      if (used.offerings || used.students || used.requests) {
        await client.query('ROLLBACK');
        const links = [used.offerings && 'course offerings', used.students && 'students', used.requests && 'pending change requests'].filter(Boolean).join(', ');
        return error(response, 409, `Semester cannot be removed while it is linked to ${links}.`);
      }
      await client.query(`UPDATE academic_sections SET archived_at=COALESCE(archived_at,NOW()) WHERE semester_id=$1`, [request.params.semesterId]);
      await client.query(`UPDATE academic_semesters SET is_active=false,archived_at=NOW() WHERE id=$1`, [request.params.semesterId]);
      await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,reason) VALUES ($1,$2,$3,'REMOVE_SEMESTER','academic_semester',$4,$5::jsonb,$6)`, [membership.organizationId, semester.rows[0].department_id, request.actor.user.id, request.params.semesterId, JSON.stringify(semester.rows[0]), reason]);
      await client.query('COMMIT');
      return response.json({ removed: true });
    } catch { await client.query('ROLLBACK'); return error(response, 409, 'Semester could not be removed.'); } finally { client.release(); }
  });

  router.post('/academic/sections', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope) return error(response, 403, 'Academic scheduling access required.');
    const code = String(request.body?.code || 'A').trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_-]{0,9}$/.test(code)) return error(response, 400, 'Section must be a short code such as A, B, or C.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const semester = await client.query(`SELECT id,department_id FROM academic_semesters WHERE id=$1 AND organization_id=$2 AND ($3::uuid[] IS NULL OR department_id=ANY($3)) AND archived_at IS NULL`, [request.body?.semesterId, scope.membership.organizationId, scope.departmentIds]);
      if (semester.rowCount !== 1) { await client.query('ROLLBACK'); return error(response, 404, 'Semester is outside your authorized department scope.'); }
      await client.query(`INSERT INTO academic_sections(id,organization_id,department_id,semester_id,code) VALUES($1,$2,$3,$4,'A') ON CONFLICT(semester_id,code) DO UPDATE SET archived_at=NULL`, [randomUUID(), scope.membership.organizationId, semester.rows[0].department_id, semester.rows[0].id]);
      const created = await client.query(`INSERT INTO academic_sections(id,organization_id,department_id,semester_id,code) VALUES($1,$2,$3,$4,$5) ON CONFLICT(semester_id,code) DO UPDATE SET archived_at=NULL RETURNING id,code`, [randomUUID(), scope.membership.organizationId, semester.rows[0].department_id, semester.rows[0].id, code]);
      await client.query('COMMIT');
      return response.status(201).json({ section: created.rows[0] });
    } catch { await client.query('ROLLBACK'); return error(response, 409, 'Section already exists or could not be created.'); } finally { client.release(); }
  });

  router.get('/academic/semester-change-requests', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope) return error(response, 403, 'Academic scheduling access required.');
    try {
      const result = await db.query(`SELECT r.id,r.semester_id AS "semesterId",s.name AS "semesterName",r.department_id AS "departmentId",d.code AS "departmentCode",d.name AS "departmentName",r.proposed_starts_on AS "proposedStartsOn",r.proposed_ends_on AS "proposedEndsOn",r.reason,r.status,r.created_at AS "createdAt",r.review_reason AS "reviewReason" FROM semester_change_requests r JOIN academic_semesters s ON s.id=r.semester_id JOIN departments d ON d.id=r.department_id WHERE r.organization_id=$1 AND ($2::uuid[] IS NULL OR r.department_id=ANY($2)) ORDER BY r.created_at DESC`, [scope.membership.organizationId, scope.departmentIds]);
      return response.json({ requests: result.rows });
    } catch { return error(response, 503, 'Semester change requests could not be loaded.'); }
  });

  router.post('/academic/semesters/:semesterId/change-request', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope || !scope.departmentIds) return error(response, 403, 'Only a department administrator can request a semester change.');
    const { startsOn, endsOn, reason } = request.body || {};
    if (!startsOn || !endsOn || !reason?.trim()) return error(response, 400, 'New start date, end date, and a reason are required.');
    try {
      const semester = await db.query(`SELECT id,department_id FROM academic_semesters WHERE id=$1 AND organization_id=$2 AND department_id=ANY($3) AND archived_at IS NULL`, [request.params.semesterId, scope.membership.organizationId, scope.departmentIds]);
      if (semester.rowCount !== 1) return error(response, 404, 'Semester not found in your assigned department.');
      const pending = await db.query(`SELECT 1 FROM semester_change_requests WHERE semester_id=$1 AND status='pending'`, [request.params.semesterId]);
      if (pending.rowCount) return error(response, 409, 'A change request is already pending for this semester.');
      const created = await db.query(`INSERT INTO semester_change_requests(id,organization_id,department_id,semester_id,requested_by_user_id,proposed_starts_on,proposed_ends_on,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [randomUUID(), scope.membership.organizationId, semester.rows[0].department_id, request.params.semesterId, request.actor.user.id, startsOn, endsOn, reason.trim()]);
      return response.status(201).json({ id: created.rows[0].id, status: 'pending' });
    } catch { return error(response, 409, 'Semester change request could not be created.'); }
  });

  router.post('/academic/semester-change-requests/:requestId/review', async (request, response) => {
    const membership = request.actor.memberships.find((item) => ['owner','org_admin'].includes(item.role));
    if (!membership) return error(response, 403, 'Organization-admin access required.');
    const decision = request.body?.decision;
    if (!['approved','rejected'].includes(decision)) return error(response, 400, 'Decision must be approved or rejected.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const row = await client.query(`SELECT id,semester_id,proposed_starts_on,proposed_ends_on FROM semester_change_requests WHERE id=$1 AND organization_id=$2 AND status='pending' FOR UPDATE`, [request.params.requestId, membership.organizationId]);
      if (row.rowCount !== 1) { await client.query('ROLLBACK'); return error(response, 404, 'Pending semester request not found.'); }
      if (decision === 'approved') await client.query(`UPDATE academic_semesters SET starts_on=$1,ends_on=$2 WHERE id=$3 AND organization_id=$4`, [row.rows[0].proposed_starts_on, row.rows[0].proposed_ends_on, row.rows[0].semester_id, membership.organizationId]);
      await client.query(`UPDATE semester_change_requests SET status=$1,reviewed_by_user_id=$2,reviewed_at=NOW(),review_reason=$3 WHERE id=$4`, [decision, request.actor.user.id, request.body.reason?.trim() || null, request.params.requestId]);
      await client.query('COMMIT');
      return response.json({ reviewed: true, status: decision });
    } catch { await client.query('ROLLBACK'); return error(response, 409, 'Semester request review could not be completed.'); } finally { client.release(); }
  });

  router.delete('/academic/rooms/:roomId', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope) return error(response, 403, 'Department academic-scheduling access required.');
    const { membership, departmentIds } = scope;
    const reason = request.body?.reason?.trim();
    if (!reason) return error(response, 400, 'A reason is required to remove a room.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const room = await client.query(`SELECT id,department_id,code,name FROM rooms WHERE id=$1 AND organization_id=$2 AND ($3::uuid[] IS NULL OR department_id=ANY($3)) AND archived_at IS NULL FOR UPDATE`, [request.params.roomId,membership.organizationId,departmentIds]);
      if (room.rowCount !== 1) { await client.query('ROLLBACK'); return error(response, 404, 'Room not found in your authorized department.'); }
      const dependencies = await client.query(`SELECT
        EXISTS(SELECT 1 FROM timetable_entries WHERE room_id=$1 AND archived_at IS NULL) AS timetable,
        EXISTS(SELECT 1 FROM cameras WHERE room_id=$1 AND archived_at IS NULL) AS camera,
        EXISTS(SELECT 1 FROM class_sessions WHERE actual_room_id=$1 AND state IN ('scheduled','active','review')) AS session`, [request.params.roomId]);
      const used = dependencies.rows[0];
      if (used.timetable || used.camera || used.session) {
        await client.query('ROLLBACK');
        const links = [used.timetable && 'weekly timetable', used.camera && 'camera', used.session && 'unfinished class session'].filter(Boolean).join(', ');
        return error(response, 409, `Room cannot be removed while linked to: ${links}. Reassign or archive those records first.`);
      }
      await client.query('UPDATE rooms SET archived_at=NOW() WHERE id=$1', [request.params.roomId]);
      await client.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,reason) VALUES($1,$2,$3,'ARCHIVE_ROOM','room',$4,$5::jsonb,$6)`, [membership.organizationId,room.rows[0].department_id,request.actor.user.id,room.rows[0].id,JSON.stringify({code:room.rows[0].code,name:room.rows[0].name}),reason]);
      await client.query('COMMIT');
      return response.json({ removed: true });
    } catch {
      await client.query('ROLLBACK');
      return error(response, 409, 'The room could not be removed because it is still required by academic records.');
    } finally { client.release(); }
  });

  router.delete('/academic/courses/:courseId', async (request, response) => {
    const scope = await academicSchedulingActor(request);
    if (!scope) return error(response, 403, 'Department academic-scheduling access required.');
    const reason = typeof request.body?.reason === 'string' ? request.body.reason.trim() : '';
    if (reason.length < 5 || reason.length > 500) return error(response, 400, 'Provide a removal reason between 5 and 500 characters.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const course = await client.query(`SELECT id,department_id,code,title FROM courses WHERE id=$1 AND organization_id=$2 AND ($3::uuid[] IS NULL OR department_id=ANY($3)) AND archived_at IS NULL FOR UPDATE`, [request.params.courseId,scope.membership.organizationId,scope.departmentIds]);
      if (course.rowCount !== 1) { await client.query('ROLLBACK'); return error(response,404,'Course not found in your academic scope.'); }
      const usage = await client.query(`SELECT COUNT(*)::int count FROM course_offerings WHERE course_id=$1 AND archived_at IS NULL`, [request.params.courseId]);
      if (usage.rows[0].count > 0) { await client.query('ROLLBACK'); return error(response,409,'This course has active offerings. Archive or complete those offerings before removing the course.'); }
      await client.query('UPDATE courses SET archived_at=NOW() WHERE id=$1', [request.params.courseId]);
      await client.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,reason) VALUES($1,$2,$3,'ARCHIVE_COURSE','course',$4,$5::jsonb,$6)`, [scope.membership.organizationId,course.rows[0].department_id,request.actor.user.id,course.rows[0].id,JSON.stringify({code:course.rows[0].code,title:course.rows[0].title}),reason]);
      await client.query('COMMIT');
      return response.json({ removed: true });
    } catch { await client.query('ROLLBACK'); return error(response,409,'The course could not be removed safely.'); }
    finally { client.release(); }
  });

  router.get('/teacher/schedule', async (request, response) => {
    const membership = request.actor.memberships.find((item) => item.role === 'teacher');
    if (!membership || !membership.attendanceEnabled) return error(response, 403, 'Attendance access is not active.');
    try {
      const result = await db.query(`SELECT te.id, co.id AS "offeringId", c.code AS "courseCode", c.title AS "courseTitle", s.name AS semester,
          d.name AS department, r.id AS "roomId", r.code AS "roomCode", r.name AS "roomName", te.day_of_week AS "dayOfWeek",
          te.start_time::text AS "startTime", te.end_time::text AS "endTime", te.effective_from AS "effectiveFrom", te.effective_until AS "effectiveUntil",
          active.id AS "activeSessionId", active.state AS "sessionState", active.actual_end AS "activeEndsAt", active.teacher_editable_until AS "teacherEditableUntil",
          active.camera_id AS "activeCameraId", active.room_code AS "activeRoomCode", active.room_name AS "activeRoomName",
          to_char(NOW() AT TIME ZONE COALESCE(os.timezone,'Asia/Karachi'),'YYYY-MM-DD"T"HH24:MI') AS "organizationNow",
          COALESCE(os.timezone,'Asia/Karachi') AS "organizationTimezone"
        FROM teachers t JOIN course_offerings co ON co.teacher_id=t.id AND co.archived_at IS NULL
        JOIN timetable_entries te ON te.offering_id=co.id AND te.archived_at IS NULL JOIN courses c ON c.id=co.course_id
        JOIN academic_semesters s ON s.id=co.semester_id JOIN departments d ON d.id=co.department_id JOIN rooms r ON r.id=te.room_id
        LEFT JOIN organization_settings os ON os.organization_id=te.organization_id
        LEFT JOIN LATERAL (
          SELECT cs.id,CASE WHEN cs.state='finalized' THEN 'submitted' ELSE cs.state END state,cs.actual_end,cs.camera_id,cs.teacher_editable_until,actual_room.code room_code,actual_room.name room_name
            FROM class_sessions cs JOIN rooms actual_room ON actual_room.id=cs.actual_room_id
           WHERE cs.timetable_entry_id=te.id AND (cs.state IN ('active','review') OR (cs.state='finalized' AND cs.teacher_editable_until>NOW()))
           ORDER BY cs.created_at DESC LIMIT 1
        ) active ON TRUE
        WHERE t.user_id=$1 AND t.organization_id=$2 AND t.archived_at IS NULL ORDER BY te.day_of_week,te.start_time,c.code`, [request.actor.user.id,membership.organizationId]);
      const rooms = await db.query(`SELECT r.id,r.code,r.name,c.id AS "cameraId" FROM rooms r LEFT JOIN cameras c ON c.room_id=r.id AND c.purpose='attendance' AND c.enabled AND c.archived_at IS NULL WHERE r.organization_id=$1 AND r.archived_at IS NULL ORDER BY r.code`, [membership.organizationId]);
      const sessions = await db.query(`SELECT cs.id AS "sessionId",cs.offering_id AS "offeringId",cs.timetable_entry_id AS "timetableEntryId",
          cs.class_number AS "classNumber",cs.state,cs.scheduled_start AS "scheduledStart",cs.actual_start AS "actualStart",cs.actual_end AS "actualEnd",
          cs.teacher_editable_until AS "teacherEditableUntil",r.code AS "roomCode",r.name AS "roomName",
          COUNT(ar.student_id)::int AS "studentCount",
          COUNT(ar.student_id) FILTER (WHERE ar.status='present')::int AS present,
          COUNT(ar.student_id) FILTER (WHERE ar.status='late')::int AS late,
          COUNT(ar.student_id) FILTER (WHERE ar.status='absent')::int AS absent,
          COUNT(ar.student_id) FILTER (WHERE ar.status='excused')::int AS excused,
          COUNT(ar.student_id) FILTER (WHERE ar.status='unresolved')::int AS unresolved
        FROM class_sessions cs JOIN teachers t ON t.id=cs.teacher_id JOIN rooms r ON r.id=cs.actual_room_id
        LEFT JOIN attendance_records ar ON ar.session_id=cs.id
        WHERE t.user_id=$1 AND cs.organization_id=$2
        GROUP BY cs.id,r.code,r.name ORDER BY cs.offering_id,cs.class_number`, [request.actor.user.id,membership.organizationId]);
      return response.json({ timetable: result.rows, rooms: rooms.rows, sessions: sessions.rows, maximumClasses: 16 });
    } catch { return error(response, 503, 'Teacher schedule could not be loaded.'); }
  });

  router.get('/teacher/gradebook/:offeringId', async (request, response) => {
    const membership=request.actor.memberships.find((item)=>item.role==='teacher');
    if(!membership||!membership.assessmentsEnabled)return error(response,403,'Attendance access is not active.');
    try{
      const offering=await db.query(`SELECT co.id,c.code AS "courseCode",c.title AS "courseTitle",c.delivery_type AS "deliveryType",s.name AS semester,p.name AS "teacherName",submission.first_submitted_at AS "firstSubmittedAt",submission.editable_until AS "editableUntil" FROM course_offerings co JOIN teachers t ON t.id=co.teacher_id JOIN people p ON p.id=t.person_id JOIN courses c ON c.id=co.course_id JOIN academic_semesters s ON s.id=co.semester_id LEFT JOIN gradebook_submissions submission ON submission.offering_id=co.id WHERE co.id=$1 AND co.organization_id=$2 AND t.user_id=$3 AND co.archived_at IS NULL AND co.policy_id IS NULL`,[request.params.offeringId,membership.organizationId,request.actor.user.id]);
      if(offering.rowCount!==1)return error(response,404,'Assigned course was not found.');
      const students=await db.query(`SELECT p.id,p.name,p.registration_number AS "registrationNumber",p.batch_number AS "batchNumber" FROM course_enrollments ce JOIN people p ON p.id=ce.student_id WHERE ce.offering_id=$1 AND ce.dropped_at IS NULL AND p.archived_at IS NULL ORDER BY p.registration_number,p.name`,[request.params.offeringId]);
      const scoreTable=offering.rows[0].deliveryType==='lab'?'lab_scores':'assessment_scores';const scores=await db.query(`SELECT student_id AS "studentId",component_code AS "componentCode",score::float,max_score::float AS "maxScore" FROM ${scoreTable} WHERE offering_id=$1`,[request.params.offeringId]);
      return response.json({offering:offering.rows[0],students:students.rows.map((student)=>({...student,scores:scores.rows.filter((score)=>score.studentId===student.id)})),maximums:offering.rows[0].deliveryType==='lab'?{task:1.5625,lab_paper:25,viva:50}:{quiz:2.5,assignment:3,mid:25,final:50},editable:teacherCanEdit(offering.rows[0].editableUntil)});
    }catch{return error(response,503,'Course gradebook could not be loaded.');}
  });

  router.put('/teacher/gradebook/:offeringId/scores', async (request, response) => {
    const membership=request.actor.memberships.find((item)=>item.role==='teacher');
    if(!membership||!membership.assessmentsEnabled)return error(response,403,'Attendance access is not active.');
    const lectureMaximums={quiz1:2.5,quiz2:2.5,quiz3:2.5,quiz4:2.5,assignment1:3,assignment2:3,assignment3:3,assignment4:3,mid:25,final:50};
    const labMaximums={...Object.fromEntries(Array.from({length:16},(_,index)=>[`task${String(index+1).padStart(2,'0')}`,1.5625])),lab_paper:25,viva:50};
    const {studentId,componentCode}=request.body||{};const score=Number(request.body?.score);
    const client=await db.connect();try{await client.query('BEGIN');
      const allowed=await client.query(`SELECT co.department_id,c.delivery_type,submission.editable_until FROM course_offerings co JOIN teachers t ON t.id=co.teacher_id JOIN courses c ON c.id=co.course_id JOIN course_enrollments ce ON ce.offering_id=co.id AND ce.student_id=$4 AND ce.dropped_at IS NULL LEFT JOIN gradebook_submissions submission ON submission.offering_id=co.id WHERE co.id=$1 AND co.organization_id=$2 AND t.user_id=$3 AND co.archived_at IS NULL AND co.policy_id IS NULL`,[request.params.offeringId,membership.organizationId,request.actor.user.id,studentId]);
      if(allowed.rowCount!==1){await client.query('ROLLBACK');return error(response,404,'Student is not enrolled in your assigned course.');}
      if(allowed.rows[0].editable_until&&new Date(allowed.rows[0].editable_until)<=new Date()){await client.query('ROLLBACK');return error(response,423,'The 24-hour teacher editing window has closed. Contact your department administrator.');}
      const isLab=allowed.rows[0].delivery_type==='lab';const maximum=(isLab?labMaximums:lectureMaximums)[componentCode];if(!maximum||!Number.isFinite(score)||score<0||score>maximum){await client.query('ROLLBACK');return error(response,400,'Score is outside the allowed maximum.');}
      const table=isLab?'lab_scores':'assessment_scores';await client.query(`INSERT INTO ${table} (offering_id,student_id,component_code,score,max_score,updated_by_user_id) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (offering_id,student_id,component_code) DO UPDATE SET score=EXCLUDED.score,max_score=EXCLUDED.max_score,updated_by_user_id=EXCLUDED.updated_by_user_id,updated_at=NOW()`,[request.params.offeringId,studentId,componentCode,score,maximum,request.actor.user.id]);
      await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,after_values) VALUES ($1,$2,$3,'UPDATE_SCORE','assessment_score',$4,$5::jsonb)`,[membership.organizationId,allowed.rows[0].department_id,request.actor.user.id,`${request.params.offeringId}:${studentId}:${componentCode}`,JSON.stringify({componentCode,score,maxScore:maximum})]);
      await client.query('COMMIT');return response.json({saved:true,studentId,componentCode,score,maxScore:maximum});
    }catch{await client.query('ROLLBACK');return error(response,409,'Score could not be saved.');}finally{client.release();}
  });

  router.post('/teacher/gradebook/:offeringId/submit', async (request,response)=>{
    const membership=request.actor.memberships.find((item)=>item.role==='teacher');if(!membership||!membership.assessmentsEnabled)return error(response,403,'Attendance access is not active.');
    const owned=await db.query(`SELECT co.id,co.department_id FROM course_offerings co JOIN teachers t ON t.id=co.teacher_id WHERE co.id=$1 AND co.organization_id=$2 AND t.user_id=$3 AND co.archived_at IS NULL AND co.policy_id IS NULL`,[request.params.offeringId,membership.organizationId,request.actor.user.id]);if(owned.rowCount!==1)return error(response,409,'Use the policy-based assessment workspace for this course.');
    try{const result=await db.query(`INSERT INTO gradebook_submissions(offering_id,first_submitted_at,editable_until,submitted_by_user_id) VALUES($1,NOW(),NOW()+INTERVAL '24 hours',$2) ON CONFLICT(offering_id) DO NOTHING RETURNING first_submitted_at AS "firstSubmittedAt",editable_until AS "editableUntil"`,[request.params.offeringId,request.actor.user.id]);if(!result.rowCount)return error(response,409,'Results were already submitted; the original 24-hour window cannot be restarted.');await db.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id) VALUES($1,$2,$3,'SUBMIT_GRADEBOOK','course_offering',$4)`,[membership.organizationId,owned.rows[0].department_id,request.actor.user.id,request.params.offeringId]);return response.status(201).json(result.rows[0]);}catch{return error(response,409,'Results could not be submitted.');}
  });

  router.get('/academic/gradebook/:offeringId',async(request,response)=>{
    const scope=await academicActor(request);if(!scope)return error(response,403,'Academic administration is not available.');
    try{
      const offering=await db.query(`SELECT co.id,c.code AS "courseCode",c.title AS "courseTitle",c.delivery_type AS "deliveryType",s.name AS semester,t.user_id AS "teacherUserId",p.name AS "teacherName",submission.first_submitted_at AS "firstSubmittedAt",submission.editable_until AS "editableUntil" FROM course_offerings co JOIN courses c ON c.id=co.course_id JOIN academic_semesters s ON s.id=co.semester_id JOIN teachers t ON t.id=co.teacher_id JOIN people p ON p.id=t.person_id LEFT JOIN gradebook_submissions submission ON submission.offering_id=co.id WHERE co.id=$1 AND co.organization_id=$2 AND ($3::uuid[] IS NULL OR co.department_id=ANY($3)) AND co.archived_at IS NULL AND co.policy_id IS NULL`,[request.params.offeringId,scope.membership.organizationId,scope.departmentIds]);
      if(offering.rowCount!==1)return error(response,404,'Course was not found in your academic scope.');
      const students=await db.query(`SELECT p.id,p.name,p.registration_number AS "registrationNumber",p.batch_number AS "batchNumber" FROM course_enrollments ce JOIN people p ON p.id=ce.student_id WHERE ce.offering_id=$1 AND ce.dropped_at IS NULL AND p.archived_at IS NULL ORDER BY p.registration_number,p.name`,[request.params.offeringId]);
      const table=offering.rows[0].deliveryType==='lab'?'lab_scores':'assessment_scores';const scores=await db.query(`SELECT student_id AS "studentId",component_code AS "componentCode",score::float,max_score::float AS "maxScore" FROM ${table} WHERE offering_id=$1`,[request.params.offeringId]);
      const editableUntil=offering.rows[0].editableUntil;return response.json({offering:offering.rows[0],students:students.rows.map(student=>({...student,scores:scores.rows.filter(score=>score.studentId===student.id)})),maximums:offering.rows[0].deliveryType==='lab'?{task:1.5625,lab_paper:25,viva:50}:{quiz:2.5,assignment:3,mid:25,final:50},editable:false,canCorrect:administratorCanCorrect(editableUntil)});
    }catch{return error(response,503,'Administrative gradebook could not be loaded.');}
  });

  router.put('/academic/gradebook/:offeringId/scores',async(request,response)=>{
    const scope=await academicActor(request);if(!scope)return error(response,403,'Academic administration is not available.');const reason=request.body?.reason?.trim();if(!reason)return error(response,400,'A correction reason is required.');
    const {studentId,componentCode}=request.body||{};const score=Number(request.body?.score);const lecture={quiz1:2.5,quiz2:2.5,quiz3:2.5,quiz4:2.5,assignment1:3,assignment2:3,assignment3:3,assignment4:3,mid:25,final:50};const lab={...Object.fromEntries(Array.from({length:16},(_,i)=>[`task${String(i+1).padStart(2,'0')}`,1.5625])),lab_paper:25,viva:50};
    const client=await db.connect();try{await client.query('BEGIN');const row=await client.query(`SELECT co.department_id,c.delivery_type,c.code course_code,c.title course_title,t.user_id teacher_user_id,p.name student_name,p.registration_number FROM course_offerings co JOIN courses c ON c.id=co.course_id JOIN teachers t ON t.id=co.teacher_id JOIN course_enrollments ce ON ce.offering_id=co.id AND ce.student_id=$4 AND ce.dropped_at IS NULL JOIN people p ON p.id=ce.student_id JOIN gradebook_submissions gs ON gs.offering_id=co.id AND gs.editable_until<=NOW() WHERE co.id=$1 AND co.organization_id=$2 AND ($3::uuid[] IS NULL OR co.department_id=ANY($3)) AND co.policy_id IS NULL`,[request.params.offeringId,scope.membership.organizationId,scope.departmentIds,studentId]);if(row.rowCount!==1){await client.query('ROLLBACK');return error(response,409,'Use the policy-based workspace, or wait until the legacy editing window closes.');}const maximum=(row.rows[0].delivery_type==='lab'?lab:lecture)[componentCode];if(!maximum||!Number.isFinite(score)||score<0||score>maximum){await client.query('ROLLBACK');return error(response,400,'Score is outside the allowed maximum.');}const table=row.rows[0].delivery_type==='lab'?'lab_scores':'assessment_scores';const previous=await client.query(`SELECT score::float,max_score::float FROM ${table} WHERE offering_id=$1 AND student_id=$2 AND component_code=$3 FOR UPDATE`,[request.params.offeringId,studentId,componentCode]);const before=previous.rows[0]?.score??null;await client.query(`INSERT INTO ${table}(offering_id,student_id,component_code,score,max_score,updated_by_user_id) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(offering_id,student_id,component_code) DO UPDATE SET score=EXCLUDED.score,updated_by_user_id=EXCLUDED.updated_by_user_id,updated_at=NOW()`,[request.params.offeringId,studentId,componentCode,score,maximum,request.actor.user.id]);const change=`${row.rows[0].course_code} · ${row.rows[0].registration_number||row.rows[0].student_name} · ${componentCode}: ${before??'not entered'} → ${score}/${maximum}. Reason: ${reason}`;await client.query(`INSERT INTO user_notifications(organization_id,recipient_user_id,kind,message,target_type,target_id) VALUES($1,$2,'GRADE_CORRECTION',$3,'course_offering',$4)`,[scope.membership.organizationId,row.rows[0].teacher_user_id,change,request.params.offeringId]);if(['owner','org_admin'].includes(scope.membership.role))await client.query(`INSERT INTO user_notifications(organization_id,recipient_user_id,kind,message,target_type,target_id) SELECT $1,m."userId",'GRADE_CORRECTION',$2,'course_offering',$3 FROM department_admin_assignments a JOIN member m ON m.id=a.member_id WHERE a.department_id=$4`,[scope.membership.organizationId,change,request.params.offeringId,row.rows[0].department_id]);await client.query(`INSERT INTO tenant_audit_events(organization_id,department_id,actor_user_id,action,target_type,target_id,before_values,after_values,reason) VALUES($1,$2,$3,'ADMIN_SCORE_CORRECTION','assessment_score',$4,$5::jsonb,$6::jsonb,$7)`,[scope.membership.organizationId,row.rows[0].department_id,request.actor.user.id,`${request.params.offeringId}:${studentId}:${componentCode}`,JSON.stringify({score:before}),JSON.stringify({score,maxScore:maximum,studentId,componentCode}),reason]);await client.query('COMMIT');return response.json({saved:true,before,after:score});}catch{await client.query('ROLLBACK');return error(response,409,'Correction could not be saved.');}finally{client.release();}
  });

  
  router.put('/academic/sessions/:sessionId/attendance', async (request, response) => {
    const scope = await academicActor(request);
    if (!scope) return error(response, 403, 'Academic administration is not available.');
    const reason = request.body?.reason?.trim();
    if (!reason) return error(response, 400, 'A correction reason is required.');
    const records = Array.isArray(request.body?.records) ? request.body.records : [];
    if (!records.length || records.some((x) => !['present', 'absent', 'late', 'excused'].includes(x.status))) {
      return error(response, 400, 'Valid attendance records are required.');
    }
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const owned = await client.query(
        `SELECT cs.department_id, t.user_id as teacher_user_id 
           FROM class_sessions cs JOIN teachers t ON t.id=cs.teacher_id 
          WHERE cs.id=$1 AND cs.organization_id=$2 AND ($3::uuid[] IS NULL OR cs.department_id=ANY($3)) 
            AND cs.state='finalized' AND cs.teacher_editable_until<=NOW() FOR UPDATE`,
        [request.params.sessionId, scope.membership.organizationId, scope.departmentIds]
      );
      if (owned.rowCount !== 1) {
        await client.query('ROLLBACK');
        return error(response, 409, 'The teacher can edit this attendance for 48 hours after submission. Administrative correction becomes available when that window closes.');
      }
      for (const item of records) {
        const updated = await client.query(
          `UPDATE attendance_records SET status=$1, evidence_status='manual', reviewed_by_user_id=$2, review_reason=$3, updated_at=NOW() 
            WHERE session_id=$4 AND student_id=$5`,
          [item.status, request.actor.user.id, reason, request.params.sessionId, item.studentId]
        );
        if (updated.rowCount !== 1) throw new Error('Student is outside this session.');
      }
      await client.query(
        `INSERT INTO user_notifications(organization_id, recipient_user_id, kind, message, target_type, target_id) 
         VALUES($1, $2, 'ATTENDANCE_CORRECTION', $3, 'class_session', $4)`,
        [scope.membership.organizationId, owned.rows[0].teacher_user_id, `Attendance was corrected by an administrator. Reason: ${reason}`, request.params.sessionId]
      );
      if (['owner', 'org_admin'].includes(scope.membership.role)) {
        await client.query(
          `INSERT INTO user_notifications(organization_id, recipient_user_id, kind, message, target_type, target_id) 
           SELECT $1, m."userId", 'ATTENDANCE_CORRECTION', $2, 'class_session', $3 
             FROM department_admin_assignments a JOIN member m ON m.id=a.member_id 
            WHERE a.department_id=$4`,
          [scope.membership.organizationId, `An organization administrator corrected attendance. Reason: ${reason}`, request.params.sessionId, owned.rows[0].department_id]
        );
      }
      await client.query(
        `INSERT INTO tenant_audit_events(organization_id, department_id, actor_user_id, action, target_type, target_id, after_values, reason) 
         VALUES($1, $2, $3, 'ADMIN_ATTENDANCE_CORRECTION', 'class_session', $4, $5::jsonb, $6)`,
        [scope.membership.organizationId, owned.rows[0].department_id, request.actor.user.id, request.params.sessionId, JSON.stringify({ records }), reason]
      );
      await client.query('COMMIT');
      return response.json({ updated: records.length });
    } catch (e) {
      await client.query('ROLLBACK');
      return error(response, 409, 'Correction could not be saved.');
    } finally {
      client.release();
    }
  });

  router.get('/notifications', async (request, response) => {
    try {
      const rows = await db.query(
        `SELECT id::text, kind, message, target_type AS "targetType", target_id AS "targetId", created_at AS "createdAt", read_at AS "readAt" 
           FROM user_notifications WHERE recipient_user_id=$1
          ORDER BY created_at DESC LIMIT 50`,
        [request.actor.user.id]
      );
      return response.json({ notifications: rows.rows });
    } catch (e) {
      console.error(e);
      return error(response, 503, 'Notifications could not be loaded.');
    }
  });
  router.patch('/notifications/:notificationId/read', async (request, response) => {
    const result = await db.query(
      `UPDATE user_notifications SET read_at=COALESCE(read_at,NOW())
        WHERE id=$1 AND recipient_user_id=$2 RETURNING id::text,read_at AS "readAt"`,
      [request.params.notificationId, request.actor.user.id],
    );
    if (result.rowCount !== 1) return error(response, 404, 'Notification not found.');
    return response.json(result.rows[0]);
  });

  router.get('/announcements', async (request, response) => {
    const membership = request.actor.memberships.find((item) => ['owner', 'org_admin', 'department_admin', 'teacher'].includes(item.role));
    if (!membership) return error(response, 403, 'Announcement access is not available.');
    try {
      const departments = membership.role === 'department_admin'
        ? await db.query(`SELECT d.id::text,d.name,d.code FROM department_admin_assignments a JOIN departments d ON d.id=a.department_id WHERE a.member_id=$1 AND d.archived_at IS NULL ORDER BY d.name`, [membership.memberId])
        : { rows: [] };
      const inbox = await db.query(
        `SELECT a.id::text,a.message,a.target_role AS "targetRole",a.created_at AS "createdAt",
                d.name AS "departmentName",u.name AS "senderName",n.id::text AS "notificationId",n.read_at AS "readAt"
           FROM user_notifications n JOIN announcements a ON a.id::text=n.target_id
           JOIN "user" u ON u.id=a.sender_user_id LEFT JOIN departments d ON d.id=a.department_id
          WHERE n.recipient_user_id=$1 AND n.kind='ANNOUNCEMENT' ORDER BY a.created_at DESC LIMIT 100`,
        [request.actor.user.id],
      );
      const sent = announcementAudienceFor(membership.role) ? await db.query(
        `SELECT a.id::text,a.message,a.target_role AS "targetRole",a.created_at AS "createdAt",d.name AS "departmentName",
                COUNT(n.id)::int AS "recipientCount"
           FROM announcements a LEFT JOIN departments d ON d.id=a.department_id
           LEFT JOIN user_notifications n ON n.kind='ANNOUNCEMENT' AND n.target_id=a.id::text
          WHERE a.sender_user_id=$1 AND a.organization_id=$2 GROUP BY a.id,d.name ORDER BY a.created_at DESC LIMIT 100`,
        [request.actor.user.id, membership.organizationId],
      ) : { rows: [] };
      return response.json({ audienceRole: announcementAudienceFor(membership.role), departments: departments.rows, inbox: inbox.rows, sent: sent.rows });
    } catch {
      return error(response, 503, 'Announcements could not be loaded.');
    }
  });

  router.post('/announcements', async (request, response) => {
    const membership = request.actor.memberships.find((item) => ['owner', 'org_admin', 'department_admin'].includes(item.role));
    if (!membership) return error(response, 403, 'Only organization and department administrators may send announcements.');
    const input = validateAnnouncementInput(request.body, membership.role);
    if (input.error) return error(response, input.error.includes('only to') ? 403 : 400, input.error);
    const departmentId = membership.role === 'department_admin' ? request.body?.departmentId : null;
    if (membership.role === 'department_admin' && !departmentId) return error(response, 400, 'Select one of your assigned departments.');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      if (departmentId) {
        const allowed = await client.query(`SELECT 1 FROM department_admin_assignments WHERE member_id=$1 AND department_id=$2`, [membership.memberId, departmentId]);
        if (allowed.rowCount !== 1) { await client.query('ROLLBACK'); return error(response, 403, 'You may announce only within an assigned department.'); }
      }
      const id = randomUUID();
      await client.query(
        `INSERT INTO announcements (id, organization_id, department_id, semester_id, sender_user_id, target_role, message) 
         VALUES ($1, $2, $3, NULL, $4, $5, $6)`,
        [id, membership.organizationId, departmentId, request.actor.user.id, input.targetRole, input.message]
      );
      const recipients = input.targetRole === 'department_admin'
        ? await client.query(`SELECT DISTINCT m."userId" AS id FROM member m WHERE m."organizationId"=$1 AND m.role='department_admin'`, [membership.organizationId])
        : await client.query(`SELECT DISTINCT t.user_id AS id FROM teachers t WHERE t.organization_id=$1 AND t.department_id=$2 AND t.archived_at IS NULL`, [membership.organizationId, departmentId]);
      for (const recipient of recipients.rows) {
        await client.query(`INSERT INTO user_notifications(organization_id,recipient_user_id,kind,message,target_type,target_id) VALUES($1,$2,'ANNOUNCEMENT',$3,'announcement',$4)`, [membership.organizationId, recipient.id, input.message, id]);
      }
      await client.query(`INSERT INTO tenant_audit_events (organization_id, department_id, actor_user_id, action, target_type, target_id, after_values) VALUES ($1, $2, $3, 'CREATE_ANNOUNCEMENT', 'announcement', $4, $5::jsonb)`, [membership.organizationId, departmentId, request.actor.user.id, id, JSON.stringify({ targetRole: input.targetRole, recipientCount: recipients.rowCount })]);
      await client.query('COMMIT');
      return response.status(201).json({ id, targetRole: input.targetRole, recipientCount: recipients.rowCount });
    } catch {
      await client.query('ROLLBACK');
      return error(response, 409, 'Announcement could not be sent.');
    } finally {
      client.release();
    }
  });


  router.post('/teacher/sessions/start', async (request, response) => {
    const membership = request.actor.memberships.find((item) => item.role === 'teacher');
    if (!membership || !membership.attendanceEnabled) return error(response, 403, 'Attendance access is not active.');
    const client = await db.connect();
    try { await client.query('BEGIN');
      const row = await client.query(`SELECT co.id offering_id,co.policy_id,te.id,te.department_id,te.room_id,te.day_of_week,te.start_time,te.end_time,t.id teacher_id,
          COALESCE(os.timezone,'Asia/Karachi') timezone
        FROM timetable_entries te JOIN course_offerings co ON co.id=te.offering_id JOIN teachers t ON t.id=co.teacher_id
        LEFT JOIN organization_settings os ON os.organization_id=te.organization_id
        WHERE te.id=$1 AND te.organization_id=$2 AND t.user_id=$3 AND te.archived_at IS NULL AND co.archived_at IS NULL
          AND $4::date >= te.effective_from AND (te.effective_until IS NULL OR $4::date <= te.effective_until)
        FOR UPDATE OF te,co`, [request.body.timetableEntryId,membership.organizationId,request.actor.user.id,request.body.scheduledDate]);
      if (row.rowCount!==1) { await client.query('ROLLBACK'); return error(response,404,'Choose a date within this course timetable period.'); }
      const item=row.rows[0]; const roomId=request.body.actualRoomId||item.room_id;
      const room=await client.query(`SELECT r.id,c.id camera_id,c.source_type camera_source_type,c.name camera_name FROM rooms r LEFT JOIN cameras c ON c.room_id=r.id AND c.purpose='attendance' AND c.enabled AND c.archived_at IS NULL WHERE r.id=$1 AND r.organization_id=$2 AND r.archived_at IS NULL`,[roomId,membership.organizationId]);
      if(room.rowCount!==1){await client.query('ROLLBACK');return error(response,409,'Selected room is unavailable.');}
      const captureMode=request.body.captureMode||'room_camera';
      if(!['room_camera','teacher_device'].includes(captureMode)){await client.query('ROLLBACK');return error(response,400,'Choose the room camera or this device camera.');}
      if(captureMode==='room_camera'&&!room.rows[0].camera_id){await client.query('ROLLBACK');return error(response,409,'This room has no attendance camera. Choose another room or use this device camera.');}
      const scheduledDate=request.body.scheduledDate;
      const times=await client.query(`SELECT (($1::date+$2::time) AT TIME ZONE $4) scheduled_start,(($1::date+$3::time) AT TIME ZONE $4) scheduled_end,
        CASE WHEN $5::text='' THEN (($1::date+$2::time) AT TIME ZONE $4) ELSE ($5::timestamp AT TIME ZONE $4) END actual_start,
        CASE WHEN $6::text='' THEN (($1::date+$3::time) AT TIME ZONE $4) ELSE ($6::timestamp AT TIME ZONE $4) END actual_end`,[scheduledDate,item.start_time,item.end_time,item.timezone,request.body.actualStart||'',request.body.actualEnd||'']);
      const actualStart=times.rows[0].actual_start; const actualEnd=times.rows[0].actual_end;
      if (!(actualStart instanceof Date) || !(actualEnd instanceof Date) || actualEnd<=actualStart) {
        await client.query('ROLLBACK');
        return error(response,400,'Class end time must be later than the start time.');
      }
      const changed=String(roomId)!==String(item.room_id)
        || actualStart.getTime()!==times.rows[0].scheduled_start.getTime()
        || actualEnd.getTime()!==times.rows[0].scheduled_end.getTime();
      if(changed&&!request.body.overrideReason?.trim()){await client.query('ROLLBACK');return error(response,400,'A reason is required for room or time changes.');}
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[String(item.teacher_id)]);
      const teacherActive=await client.query(`SELECT cs.id,cs.actual_end,c.code course_code
          FROM class_sessions cs JOIN course_offerings co ON co.id=cs.offering_id JOIN courses c ON c.id=co.course_id
         WHERE cs.teacher_id=$1 AND cs.organization_id=$2 AND cs.state='active'
         LIMIT 1`,[item.teacher_id,membership.organizationId]);
      if(teacherActive.rowCount){await client.query('ROLLBACK');return error(response,409,`You already have an active ${teacherActive.rows[0].course_code} class. Stop it before starting another class, or wait until ${teacherActive.rows[0].actual_end.toISOString()} for automatic timeout.`);}
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[String(item.offering_id)]);
      const sequence=await client.query(`SELECT COALESCE(MAX(class_number),0)::int+1 AS "classNumber" FROM class_sessions WHERE offering_id=$1`,[item.offering_id]);
      const classNumber=sequence.rows[0].classNumber;
      if(classNumber>16){await client.query('ROLLBACK');return error(response,409,'All 16 classes for this semester have already been scheduled. Open attendance history to review them.');}
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[String(roomId)]);
      const occupied=await client.query(`SELECT cs.id,cs.actual_end,r.code room_code
          FROM class_sessions cs JOIN rooms r ON r.id=cs.actual_room_id
         WHERE cs.actual_room_id=$1 AND cs.organization_id=$2 AND cs.state='active' AND cs.actual_end>NOW()
         LIMIT 1`,[roomId,membership.organizationId]);
      if(occupied.rowCount){await client.query('ROLLBACK');return error(response,409,`Room ${occupied.rows[0].room_code} is being used by an active class. Choose another room, or wait until ${occupied.rows[0].actual_end.toISOString()} for automatic timeout.`);}
      const sessionId=randomUUID();
      const assignedCameraId=captureMode==='room_camera'?room.rows[0].camera_id:null;
      await client.query(`INSERT INTO class_sessions (id,organization_id,department_id,timetable_entry_id,offering_id,class_number,teacher_id,scheduled_room_id,actual_room_id,camera_id,scheduled_start,scheduled_end,actual_start,actual_end,state,override_reason,started_by_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'active',$15,$16)`,[sessionId,membership.organizationId,item.department_id,item.id,item.offering_id,classNumber,item.teacher_id,item.room_id,roomId,assignedCameraId,times.rows[0].scheduled_start,times.rows[0].scheduled_end,actualStart,actualEnd,request.body.overrideReason?.trim()||null,request.actor.user.id]);
      await client.query('UPDATE class_sessions SET policy_id=$1 WHERE id=$2',[item.policy_id,sessionId]);
      await client.query(`INSERT INTO attendance_records (session_id,student_id,status,evidence_status) SELECT $1,ce.student_id,'unresolved','not_seen' FROM course_enrollments ce JOIN course_offerings co ON co.id=ce.offering_id WHERE co.id=(SELECT offering_id FROM timetable_entries WHERE id=$2) AND ce.dropped_at IS NULL`,[sessionId,item.id]);
      await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,after_values,reason) VALUES ($1,$2,$3,'START_CLASS','class_session',$4,$5::jsonb,$6)`,[membership.organizationId,item.department_id,request.actor.user.id,sessionId,JSON.stringify({roomId,actualStart,actualEnd}),request.body.overrideReason?.trim()||null]);
      await client.query('COMMIT'); return response.status(201).json({sessionId,classNumber,state:'active',roomId,captureMode,cameraId:assignedCameraId,cameraSourceType:captureMode==='room_camera'?room.rows[0].camera_source_type:'browser',cameraName:captureMode==='room_camera'?room.rows[0].camera_name:'This device camera'});
    } catch(cause){
      await client.query('ROLLBACK');
      if(cause?.code==='23505'){
        if(cause.constraint==='class_sessions_one_active_teacher_idx')return error(response,409,'You already have an active class. Stop it before starting another class, or wait for its automatic timeout.');
        if(cause.constraint==='class_sessions_one_active_room_idx')return error(response,409,'This room is being used by another active class. Choose another room or wait for that class to end.');
        if(cause.constraint==='class_sessions_one_active_camera_idx')return error(response,409,'This camera is assigned to another active class. Use this device camera, choose another room, or wait for that class to end.');
        return error(response,409,'This class could not be started because another active session is using the same teaching resource. Refresh and try again.');
      }
      if(['22007','22008','23514'].includes(cause?.code))return error(response,400,'The class date or time is not valid. Choose an end time later than the start time.');
      return error(response,409,'We could not start this class. Refresh the page and try again. If the room is in use, choose another room or stop the active class first.');
    } finally{client.release();}
  });

  router.post('/teacher/sessions/:sessionId/end', async (request, response) => {
    const membership = request.actor.memberships.find((item) => item.role === 'teacher');
    if (!membership || !membership.attendanceEnabled) return error(response, 403, 'Attendance access is not active.');
    const client = await db.connect();
    try { await client.query('BEGIN');
      const ended = await client.query(`UPDATE class_sessions cs SET state='review',actual_end=NOW(),ended_by_user_id=$1
        FROM teachers t WHERE cs.id=$2 AND cs.organization_id=$3 AND cs.teacher_id=t.id AND t.user_id=$1 AND cs.state='active'
        RETURNING cs.id,cs.department_id`, [request.actor.user.id,request.params.sessionId,membership.organizationId]);
      if(ended.rowCount!==1){await client.query('ROLLBACK');return error(response,409,'Only your active class can be ended.');}
      await client.query(`UPDATE attendance_records SET status='present',updated_at=NOW() WHERE session_id=$1 AND evidence_status='live_match' AND status='unresolved'`,[request.params.sessionId]);
      await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id) VALUES ($1,$2,$3,'END_CLASS','class_session',$4)`,[membership.organizationId,ended.rows[0].department_id,request.actor.user.id,request.params.sessionId]);
      const roster=await client.query(`SELECT ar.student_id AS id,p.name,p.registration_number AS "registrationNumber",ar.status,ar.evidence_status AS "evidenceStatus",ar.first_seen_at AS "firstSeenAt",ar.best_similarity AS "bestSimilarity" FROM attendance_records ar JOIN people p ON p.id=ar.student_id WHERE ar.session_id=$1 ORDER BY p.name`,[request.params.sessionId]);
      await client.query('COMMIT');return response.json({sessionId:request.params.sessionId,state:'review',cameraReleased:true,students:roster.rows});
    }catch{await client.query('ROLLBACK');return error(response,409,'Class could not be ended.');}finally{client.release();}
  });

  router.get('/teacher/sessions/:sessionId/attendance', async (request, response) => {
    const membership=request.actor.memberships.find((item)=>item.role==='teacher');if(!membership||!membership.attendanceEnabled)return error(response,403,'Attendance access is not active.');
    try{const session=await db.query(`SELECT cs.state,cs.teacher_editable_until AS "teacherEditableUntil" FROM class_sessions cs JOIN teachers t ON t.id=cs.teacher_id WHERE cs.id=$1 AND cs.organization_id=$2 AND t.user_id=$3`,[request.params.sessionId,membership.organizationId,request.actor.user.id]);if(session.rowCount!==1)return error(response,404,'Class session not found.');
      const roster=await db.query(`SELECT ar.student_id AS id,p.name,p.registration_number AS "registrationNumber",ar.status,ar.evidence_status AS "evidenceStatus",ar.first_seen_at AS "firstSeenAt",ar.best_similarity AS "bestSimilarity" FROM attendance_records ar JOIN people p ON p.id=ar.student_id WHERE ar.session_id=$1 ORDER BY p.name`,[request.params.sessionId]);return response.json({sessionId:request.params.sessionId,state:session.rows[0].state,teacherEditableUntil:session.rows[0].teacherEditableUntil,students:roster.rows});
    }catch{return error(response,503,'Attendance could not be loaded.');}
  });

  router.put('/teacher/sessions/:sessionId/attendance', async (request, response) => {
    const membership = request.actor.memberships.find((item) => item.role === 'teacher');
    if (!membership || !membership.attendanceEnabled) return error(response, 403, 'Attendance access is not active.');
    const records=Array.isArray(request.body?.records)?request.body.records:[];
    if(!records.length||records.some((x)=>!['present','absent','late','excused'].includes(x.status)))return error(response,400,'Valid attendance records are required.');
    const client=await db.connect();try{await client.query('BEGIN');
      const owned=await client.query(`SELECT cs.department_id,cs.state,cs.teacher_editable_until FROM class_sessions cs JOIN teachers t ON t.id=cs.teacher_id WHERE cs.id=$1 AND cs.organization_id=$2 AND t.user_id=$3 AND (cs.state='review' OR (cs.state='finalized' AND cs.teacher_editable_until>NOW())) FOR UPDATE`,[request.params.sessionId,membership.organizationId,request.actor.user.id]);
      if(owned.rowCount!==1){await client.query('ROLLBACK');return error(response,409,'Your 48-hour attendance editing window has closed. Ask a department or organization administrator to make a correction.');}
      for(const item of records){const updated=await client.query(`UPDATE attendance_records SET status=$1,evidence_status=CASE WHEN evidence_status='live_match' THEN evidence_status ELSE 'manual' END,reviewed_by_user_id=$2,review_reason=$3,updated_at=NOW() WHERE session_id=$4 AND student_id=$5`,[item.status,request.actor.user.id,item.reason?.trim()||null,request.params.sessionId,item.studentId]);if(updated.rowCount!==1)throw new Error('Student is outside this session.');}
      await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,after_values) VALUES ($1,$2,$3,'REVIEW_ATTENDANCE','class_session',$4,$5::jsonb)`,[membership.organizationId,owned.rows[0].department_id,request.actor.user.id,request.params.sessionId,JSON.stringify({records:records.map(({studentId,status})=>({studentId,status}))})]);
      await client.query('COMMIT');return response.json({updated:records.length});
    }catch{await client.query('ROLLBACK');return error(response,409,'Attendance review could not be saved.');}finally{client.release();}
  });

  router.post('/teacher/sessions/:sessionId/finalize', async (request, response) => {
    const membership=request.actor.memberships.find((item)=>item.role==='teacher');if(!membership||!membership.attendanceEnabled)return error(response,403,'Attendance access is not active.');
    const client=await db.connect();try{await client.query('BEGIN');
      const locked=await client.query(`SELECT cs.id FROM class_sessions cs JOIN teachers t ON t.id=cs.teacher_id WHERE cs.id=$1 AND cs.organization_id=$2 AND t.user_id=$3 AND cs.state='review' FOR UPDATE OF cs`,[request.params.sessionId,membership.organizationId,request.actor.user.id]);
      if(!locked.rowCount){await client.query('ROLLBACK');return error(response,409,'Attendance is not open for finalization.');}
      const unresolved=await client.query(`SELECT COUNT(*)::int count FROM attendance_records ar JOIN class_sessions cs ON cs.id=ar.session_id JOIN teachers t ON t.id=cs.teacher_id WHERE cs.id=$1 AND cs.organization_id=$2 AND t.user_id=$3 AND cs.state='review' AND ar.status='unresolved'`,[request.params.sessionId,membership.organizationId,request.actor.user.id]);
      if(unresolved.rows[0]?.count!==0){await client.query('ROLLBACK');return error(response,409,'Resolve every student before finalizing attendance.');}
      const done=await client.query(`UPDATE class_sessions cs SET state='finalized',finalized_by_user_id=$1,finalized_at=NOW(),submitted_at=NOW(),teacher_editable_until=NOW()+INTERVAL '48 hours' FROM teachers t WHERE cs.id=$2 AND cs.organization_id=$3 AND cs.teacher_id=t.id AND t.user_id=$1 AND cs.state='review' RETURNING cs.department_id,cs.teacher_editable_until`,[request.actor.user.id,request.params.sessionId,membership.organizationId]);
      if(done.rowCount!==1){await client.query('ROLLBACK');return error(response,409,'Attendance is not ready to finalize.');}
      await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id) VALUES ($1,$2,$3,'FINALIZE_ATTENDANCE','class_session',$4)`,[membership.organizationId,done.rows[0].department_id,request.actor.user.id,request.params.sessionId]);await client.query('COMMIT');return response.json({sessionId:request.params.sessionId,state:'finalized',teacherEditableUntil:done.rows[0].teacher_editable_until});
    }catch{await client.query('ROLLBACK');return error(response,409,'Attendance could not be finalized.');}finally{client.release();}
  });

  router.get('/cameras', async (request,response)=>{
    const scope=await cameraActor(request);if(!scope)return error(response,403,'Camera administration is not available.');
    try{const result=await db.query(`SELECT c.id,c.name,c.location,c.purpose,c.source_type AS "sourceType",c.department_id AS "departmentId",d.name AS "departmentName",c.room_id AS "roomId",r.name AS "roomName",c.sdk_provider AS "sdkProvider",c.device_identifier AS "deviceIdentifier",c.processing_profile AS "processingProfile",c.adapter_state AS "adapterState",c.enabled,c.last_tested_at AS "lastTestedAt",c.last_test_status AS "lastTestStatus",(c.connection_secret IS NOT NULL) AS "credentialsConfigured",c.created_at AS "createdAt" FROM cameras c LEFT JOIN departments d ON d.id=c.department_id LEFT JOIN rooms r ON r.id=c.room_id WHERE c.organization_id=$1 AND ($2::uuid[] IS NULL OR c.department_id=ANY($2)) AND c.archived_at IS NULL ORDER BY c.name`,[scope.membership.organizationId,scope.departmentIds]);const options=await db.query(`SELECT (SELECT COALESCE(json_agg(d ORDER BY d.name),'[]') FROM (SELECT id,name,code FROM departments WHERE organization_id=$1 AND ($2::uuid[] IS NULL OR id=ANY($2)) AND archived_at IS NULL)d) departments,(SELECT COALESCE(json_agg(r ORDER BY r.name),'[]') FROM (SELECT id,name,code,department_id AS "departmentId" FROM rooms WHERE organization_id=$1 AND ($2::uuid[] IS NULL OR department_id=ANY($2)) AND archived_at IS NULL)r) rooms`,[scope.membership.organizationId,scope.departmentIds]);return response.json({cameras:result.rows,departments:options.rows[0].departments,rooms:options.rows[0].rooms,canManageOrganization:scope.departmentIds===null});}catch(err){console.error('CAMERAS API ERROR:', err); return error(response,503,'Cameras could not be loaded.');}
  });

  router.post('/cameras', async (request,response)=>{
    const scope=await cameraActor(request);if(!scope)return error(response,403,'Camera administration is not available.');
    const validation=validateCameraInput(request.body);if(validation)return error(response,400,validation);
    const {membership,departmentIds}=scope;const departmentId=request.body.departmentId||null;
    if(request.body.purpose==='attendance'&&!membership.attendanceEnabled)return error(response,403,'Attendance Beta is not active for this organization.');
    if(request.body.purpose!=='attendance'&&!membership.securityEnabled)return error(response,403,'Security camera access is not active for this organization.');
    if(departmentIds&&(!departmentId||!departmentIds.includes(departmentId)))return error(response,403,'You may configure cameras only in your assigned department.');
    if(departmentIds&&request.body.purpose!=='attendance'&&request.body.purpose!=='interior')return error(response,403,'Department cameras may be classroom attendance or department interior cameras.');
    const client=await db.connect();try{await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`camera-quota:${membership.organizationId}`]);
      const moduleKey=request.body.purpose==='attendance'?'attendance_beta':'security';
      const quota=await client.query(`SELECT (limits->>'maxCameras')::integer value FROM organization_entitlements WHERE organization_id=$1 AND module_key=$2 AND status='active' AND starts_at<=NOW() AND (ends_at IS NULL OR ends_at>NOW())`,[membership.organizationId,moduleKey]);
      if(quota.rows[0]?.value){const count=await client.query(`SELECT COUNT(*)::integer value FROM cameras WHERE organization_id=$1 AND purpose ${request.body.purpose==='attendance'?"='attendance'":"<>'attendance'"} AND archived_at IS NULL`,[membership.organizationId]);if(count.rows[0].value>=quota.rows[0].value){await client.query('ROLLBACK');return error(response,409,'The active subscription camera limit has been reached.');}}
      if(departmentId){const department=await client.query(`SELECT id FROM departments WHERE id=$1 AND organization_id=$2 AND archived_at IS NULL`,[departmentId,membership.organizationId]);if(department.rowCount!==1)throw new Error('Invalid department.');}
      if(request.body.purpose==='attendance'){const room=await client.query(`SELECT id FROM rooms WHERE id=$1 AND department_id=$2 AND organization_id=$3 AND archived_at IS NULL`,[request.body.roomId,departmentId,membership.organizationId]);if(room.rowCount!==1)throw new Error('Room is outside the selected department.');}
      const id=randomUUID();const secret=request.body.sourceType!=='browser'?encryptCameraSecret({url:request.body.connectionUrl||'',username:request.body.username||'',password:request.body.password||'',provider:request.body.sdkProvider||'',deviceIdentifier:request.body.deviceIdentifier||''}):null;
      const processingProfile=cameraProcessingProfile(request.body.purpose);const adapterState=cameraAdapterState(request.body.sourceType);
      await client.query(`INSERT INTO cameras (id,organization_id,department_id,name,location,purpose,source_type,connection_secret,room_id,enabled,configured_by_user_id,sdk_provider,device_identifier,processing_profile,adapter_state) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,[id,membership.organizationId,departmentId,request.body.name.trim(),request.body.location.trim(),request.body.purpose,request.body.sourceType,secret,request.body.purpose==='attendance'?request.body.roomId:null,request.body.enabled!==false,request.actor.user.id,request.body.sourceType==='sdk'?request.body.sdkProvider.trim():null,request.body.sourceType==='sdk'?request.body.deviceIdentifier.trim():null,processingProfile,adapterState]);
      await client.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,after_values) VALUES ($1,$2,$3,'CREATE_CAMERA','camera',$4,$5::jsonb)`,[membership.organizationId,departmentId,request.actor.user.id,id,JSON.stringify({name:request.body.name.trim(),location:request.body.location.trim(),purpose:request.body.purpose,sourceType:request.body.sourceType,roomId:request.body.roomId||null,enabled:request.body.enabled!==false})]);
      await client.query('COMMIT');return response.status(201).json({camera:{id,name:request.body.name.trim(),purpose:request.body.purpose,enabled:request.body.enabled!==false}});
    }catch(cause){await client.query('ROLLBACK');if(cause?.code==='23505')return error(response,409,'This classroom already has an enabled attendance camera. Disable or archive it before assigning another.');return error(response,409,cause?.message==='Room is outside the selected department.'?cause.message:'Camera could not be created. Check its name, room assignment, and configuration.');}finally{client.release();}
  });

  router.put('/cameras/:cameraId/state',async(request,response)=>{
    const scope=await cameraActor(request);if(!scope)return error(response,403,'Camera administration is not available.');
    if(typeof request.body?.enabled!=='boolean')return error(response,400,'Enabled must be true or false.');
    const result=await db.query(`UPDATE cameras SET enabled=$1,updated_at=NOW() WHERE id=$2 AND organization_id=$3 AND ($4::uuid[] IS NULL OR department_id=ANY($4)) AND archived_at IS NULL RETURNING id,department_id`,[request.body.enabled,request.params.cameraId,scope.membership.organizationId,scope.departmentIds]);if(result.rowCount!==1)return error(response,404,'Camera not found in your scope.');
    await db.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id,after_values) VALUES ($1,$2,$3,'SET_CAMERA_STATE','camera',$4,$5::jsonb)`,[scope.membership.organizationId,result.rows[0].department_id,request.actor.user.id,request.params.cameraId,JSON.stringify({enabled:request.body.enabled})]);return response.json({id:request.params.cameraId,enabled:request.body.enabled});
  });

  router.delete('/cameras/:cameraId',async(request,response)=>{
    const scope=await cameraActor(request);if(!scope)return error(response,403,'Camera administration is not available.');
    const result=await db.query(`UPDATE cameras SET archived_at=NOW(),enabled=false,updated_at=NOW() WHERE id=$1 AND organization_id=$2 AND ($3::uuid[] IS NULL OR department_id=ANY($3)) AND archived_at IS NULL RETURNING id,department_id`,[request.params.cameraId,scope.membership.organizationId,scope.departmentIds]);if(result.rowCount!==1)return error(response,404,'Camera not found in your scope.');
    await db.query(`INSERT INTO tenant_audit_events (organization_id,department_id,actor_user_id,action,target_type,target_id) VALUES ($1,$2,$3,'ARCHIVE_CAMERA','camera',$4)`,[scope.membership.organizationId,result.rows[0].department_id,request.actor.user.id,request.params.cameraId]);return response.json({archived:true,id:request.params.cameraId});
  });

  return router;
}
