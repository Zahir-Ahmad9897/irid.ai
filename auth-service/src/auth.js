import 'dotenv/config';
import { betterAuth } from 'better-auth';
import { admin, jwt, organization, twoFactor } from 'better-auth/plugins';
import { sso } from '@better-auth/sso';
import { institutionProviders, institutionUserResolver } from './institution-sso.js';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { PostgresRateLimitStore } from './rate-limit-store.js';
import { ACCOUNT_LOCKOUT_MESSAGE, ACCOUNT_SIGN_IN_PATH, createSignInLockout } from './sign-in-lockout.js';
import { requiresAdminMfa } from './mfa-policy.js';
// Better Auth owns global authentication and validates organization membership
// internally. Its pool must not inherit a tenant request's operational scope.
import { controlDb as db } from './db.js';
import { createAccountEmail } from './email.js';
import { assertProductionSecurityConfig } from './runtime-config.js';
import {
  adminAccessControl,
  departmentAdmin,
  logViewer,
  organizationAccessControl,
  organizationAdmin,
  superAdmin,
  teacher,
  student,
  userAc,
} from './permissions.js';

const required = ['DATABASE_URL', 'BETTER_AUTH_SECRET', 'BETTER_AUTH_URL'];
for (const key of required) {
  if (!process.env[key]) throw new Error(`${key} is required`);
}

assertProductionSecurityConfig(process.env);

const trustedOrigins = (process.env.TRUSTED_ORIGINS || 'http://localhost:3000,http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const accountEmail = createAccountEmail();
const ssoProviders = institutionProviders();
const signInLockout = createSignInLockout(new PostgresRateLimitStore(db, 'sign-in-account', process.env.BETTER_AUTH_SECRET));

export const auth = betterAuth({
  appName: 'SSMS',
  baseURL: process.env.BETTER_AUTH_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  trustedOrigins,
  database: db,
  disabledPaths: ['/sign-up/email'],
  advanced: { database: { joins: true } },
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 12,
    sendResetPassword: accountEmail.sendResetPassword,
    revokeSessionsOnPasswordReset: true,
    requireEmailVerification: process.env.REQUIRE_EMAIL_VERIFICATION === 'true',
  },
  emailVerification: {
    sendVerificationEmail: accountEmail.sendVerificationEmail,
    sendOnSignUp: accountEmail.configured,
    autoSignInAfterVerification: false,
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== ACCOUNT_SIGN_IN_PATH) return;
      if (!(await signInLockout.allow(ctx.body?.email))) {
        throw new APIError('TOO_MANY_REQUESTS', { message: ACCOUNT_LOCKOUT_MESSAGE });
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path === ACCOUNT_SIGN_IN_PATH && ctx.context.newSession) await signInLockout.succeeded(ctx.body?.email);
    }),
  },
  session: {
    expiresIn: 60 * 60 * 8,
    updateAge: 60 * 15,
  },
  databaseHooks: {
    session: {
      create: {
        before: async (session) => {
          const access = await db.query(
            `SELECT EXISTS (
               SELECT 1 FROM "user" u
               WHERE u.id = $1 AND u.role = 'super_admin'
             ) OR EXISTS (
               SELECT 1 FROM member m
               JOIN organization o ON o.id=m."organizationId" AND o.lifecycle_status='active'
               WHERE m."userId" = $1
                 AND m.role IN ('owner', 'org_admin', 'department_admin', 'teacher', 'student', 'log_viewer')
             ) AS allowed`,
            [session.userId],
          );
          if (access.rows[0]?.allowed === true) return true;
          const external = await db.query(`SELECT 1 FROM external_timetable_subscriptions WHERE user_id=$1 AND status='active'`, [session.userId]);
          return external.rowCount === 1;
        },
      },
    },
  },
  plugins: [
    twoFactor({ issuer: 'SSMS', skipVerificationOnEnable: false, allowPasswordless: true }),
    sso({
      providersLimit: 0, defaultSSO: ssoProviders,
      domainVerification: { enabled: true },
      organizationProvisioning: { disabled: true },
      disableImplicitSignUp: true,
      resolveUser: institutionUserResolver(ssoProviders),
      guardProviderMutation: async () => { throw new Error('Provider changes require deployment configuration review.'); },
    }),
    admin({
      ac: adminAccessControl,
      roles: { super_admin: superAdmin, user: userAc },
      defaultRole: 'user',
    }),
    organization({
      ac: organizationAccessControl,
      roles: {
        owner: organizationAdmin,
        org_admin: organizationAdmin,
        department_admin: departmentAdmin,
        teacher,
        student,
        log_viewer: logViewer,
      },
      creatorRole: 'owner',
      sendInvitationEmail: accountEmail.sendInvitationEmail,
      requireEmailVerificationOnInvitation: true,
      allowUserToCreateOrganization: (user) => user.role === 'super_admin',
      dynamicAccessControl: {
        enabled: true,
        maximumRolesPerOrganization: 25,
      },
    }),
    jwt({
      jwt: {
        issuer: process.env.BETTER_AUTH_URL,
        audience: process.env.AUTH_AUDIENCE || 'iridai-api',
        expirationTime: '15m',
        definePayload: async ({ user }) => {
          const access = await db.query(
            `SELECT m."organizationId" AS organization_id,
                    m.role AS organization_role,
                    COALESCE(array_agg(DISTINCT daa.department_id)
                      FILTER (WHERE daa.department_id IS NOT NULL), '{}') AS department_ids,
                    COALESCE(array_agg(DISTINCT oe.module_key)
                      FILTER (WHERE oe.status = 'active' AND oe.starts_at<=NOW() AND (oe.ends_at IS NULL OR oe.ends_at > NOW())), '{}') AS modules
             FROM member m
             JOIN organization o ON o.id=m."organizationId" AND o.lifecycle_status='active'
             LEFT JOIN department_admin_assignments daa ON daa.member_id = m.id
             LEFT JOIN organization_entitlements oe ON oe.organization_id = m."organizationId"
             WHERE m."userId" = $1
             GROUP BY m.id
             ORDER BY (m."organizationId" = (SELECT organization_id FROM user_active_organizations WHERE user_id=$1)) DESC NULLS LAST, m."createdAt" ASC
             LIMIT 1`,
            [user.id],
          );
          const tenant = access.rows[0] || {};
          if (requiresAdminMfa(user, { role: tenant.organization_role }) && !user.twoFactorEnabled) {
            throw new APIError('FORBIDDEN', { message: 'Set up two-factor authentication in account security before using protected tools.' });
          }
          const external = tenant.organization_id ? null : (await db.query(`SELECT status FROM external_timetable_subscriptions WHERE user_id=$1`, [user.id])).rows[0];
          return {
            sub: user.id, email: user.email, name: user.name,
            role: user.role || 'user',
            organization_id: tenant.organization_id || null,
            organization_role: tenant.organization_role || null,
            department_ids: tenant.department_ids || [],
            modules: tenant.modules?.length ? tenant.modules : (external?.status === 'active' ? ['timetable'] : []),
            account_type: external ? 'external_user' : 'organization',
          };
        },
      },
    }),
  ],
});
