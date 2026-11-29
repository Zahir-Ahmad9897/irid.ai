import { createSafeRouter as Router } from './safe-router.js';
import { auth } from './auth.js';
import { db } from './db.js';
import { MODULES } from './modules.js';
import { randomUUID } from 'node:crypto';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function fail(response, status, message) {
  return response.status(status).json({ error: { message } });
}

export function createPublicSignupRouter() {
  const router = Router();
  router.post('/signup', async (request, response) => {
    const accountType = request.body?.accountType === 'org_admin' ? 'org_admin' : 'external_user';
    const name = String(request.body?.name || '').trim();
    const email = String(request.body?.email || '').trim().toLowerCase();
    const password = request.body?.password;
    if (!name || name.length > 120) return fail(response, 400, 'Your name is required.');
    if (!EMAIL.test(email)) return fail(response, 400, 'Enter a valid email address.');
    if (typeof password !== 'string' || password.length < 12) return fail(response, 400, 'Password must contain at least 12 characters.');
    const organizationName = String(request.body?.organizationName || '').trim();
    const organizationSlug = String(request.body?.organizationSlug || '').trim().toLowerCase();
    if (accountType === 'org_admin' && (!organizationName || !SLUG.test(organizationSlug))) {
      return fail(response, 400, 'Organization name and a lowercase URL slug are required.');
    }

    let createdUser;
    try {
      createdUser = (await auth.api.createUser({ body: { name, email, password, role: 'user' } })).user;
      // Close the short provisioning window before any membership is created.
      // Better Auth rejects banned users before the application session hook runs.
      await db.query(`UPDATE "user" SET banned=TRUE WHERE id=$1`, [createdUser.id]);
      if (accountType === 'external_user') {
        await db.query(`INSERT INTO external_timetable_subscriptions(user_id,status,plan,changed_by_user_id) VALUES($1,'pending','alpha',$1)`, [createdUser.id]);
        await db.query(`INSERT INTO external_timetable_workspaces(user_id) VALUES($1)`, [createdUser.id]);
        await db.query(`INSERT INTO public_signup_requests(id,user_id,account_type,requested_plan) VALUES($1,$2,'external_user','alpha')`, [randomUUID(), createdUser.id]);
      } else {
        const organization = await auth.api.createOrganization({ body: {
          name: organizationName, slug: organizationSlug, userId: createdUser.id,
        } });
        await db.query(`UPDATE member SET role='org_admin' WHERE "userId"=$1 AND "organizationId"=$2`, [createdUser.id, organization.id]);
        await db.query(`UPDATE organization SET lifecycle_status='pending',lifecycle_changed_at=NOW(),lifecycle_changed_by_user_id=$2 WHERE id=$1`, [organization.id, createdUser.id]);
        for (const moduleKey of MODULES) {
          await db.query(`INSERT INTO organization_entitlements(organization_id,module_key,status,changed_by_user_id) VALUES($1,$2,'suspended',$3) ON CONFLICT(organization_id,module_key) DO UPDATE SET status='suspended',changed_by_user_id=EXCLUDED.changed_by_user_id,changed_at=NOW()`, [organization.id,moduleKey,createdUser.id]);
        }
        await db.query(`INSERT INTO organization_settings(organization_id) VALUES($1) ON CONFLICT DO NOTHING`, [organization.id]);
        await db.query(`INSERT INTO public_signup_requests(id,user_id,account_type,organization_id,requested_plan) VALUES($1,$2,'org_admin',$3,'alpha')`, [randomUUID(), createdUser.id, organization.id]);
      }
      return response.status(202).json({ accountType, email: createdUser.email, status: 'pending' });
    } catch (cause) {
      if (createdUser?.id) {
        try { await auth.api.removeUser({ body: { userId: createdUser.id } }); } catch { /* best effort rollback */ }
      }
      return fail(response, 409, cause?.message || 'The account could not be created.');
    }
  });
  return router;
}
