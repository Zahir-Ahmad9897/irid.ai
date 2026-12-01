import { migrateApplication } from './migrations.js';
import { db } from './db.js';
import { createReadinessHandler } from './health.js';
import { PostgresRateLimitStore } from './rate-limit-store.js';
import { withControlDatabase } from './database-scope.js';
import { controlDb } from './db.js';
import { assertRuntimeDatabaseRole } from './db.js';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { toNodeHandler } from 'better-auth/node';
import { getMigrations } from 'better-auth/db/migration';
import { auth } from './auth.js';
import { createManagementRouter } from './management.js';
import { startClassSessionExpiryWorker } from './session-expiry.js';
import { createPublicSignupRouter } from './public-signup.js';
import { requestErrorHandler } from './safe-router.js';
import { createMetrics, errorObservability, installProcessObservability, logEvent, metricsHandler, requestObservability } from './observability.js';

const metrics = createMetrics();
installProcessObservability(metrics);

// Refuse unsafe production credentials before an automatic migration can enable
// forced policies and lock an existing single-owner deployment out.
await assertRuntimeDatabaseRole({ checkMigrations: false });

if (process.env.RUN_MIGRATIONS === 'true') {
  // Backend replicas may start concurrently. Only one process may mutate the
  // shared schema; the session-level advisory lock is released on disconnect.
  const migrationLock = await controlDb.connect();
  try {
    await migrationLock.query('SELECT pg_advisory_lock($1)', [746432901]);
    const { runMigrations } = await getMigrations(auth.options);
    await runMigrations();
    await migrateApplication(controlDb);
  } finally {
    await migrationLock.query('SELECT pg_advisory_unlock($1)', [746432901]);
    migrationLock.release();
  }
}

await assertRuntimeDatabaseRole();

const app = express();
app.set('trust proxy', 1);
app.use(requestObservability(metrics));
const origins = (process.env.TRUSTED_ORIGINS || 'http://localhost:3000,http://localhost:5173')
  .split(',')
  .map((value) => value.trim());

app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
app.use(cors({ origin: origins, credentials: true }));
const sharedLimiter = (scope, windowMs, limit) => rateLimit({
  windowMs, limit, standardHeaders: 'draft-8', legacyHeaders: false,
  store: new PostgresRateLimitStore(db, scope, process.env.BETTER_AUTH_SECRET),
  passOnStoreError: false,
});
const authLimiter = sharedLimiter('auth', 15 * 60 * 1000, 300);
// Per IP: generous, because a campus shares one address. The strict limit is
// per account (FR-AUTH-LOCKOUT-001, sign-in-lockout.js).
const signInLimiter = sharedLimiter('sign-in', 15 * 60 * 1000, 100);
const managementLimiter = sharedLimiter('management', 60 * 1000, 300);
const signupLimiter = sharedLimiter('signup', 60 * 60 * 1000, 10);
app.post('/api/auth/sign-in/email', signInLimiter);
app.all('/api/auth/*', authLimiter, toNodeHandler(auth));
app.use(express.json({ limit: '2mb' }));
app.use('/api/public', signupLimiter, (_req, _res, next) => withControlDatabase(next), createPublicSignupRouter());
app.use('/api/management', managementLimiter, createManagementRouter());
app.use(errorObservability(metrics));
app.use(requestErrorHandler);
app.get('/health/live', (_request, response) => response.json({ status: 'alive' }));
app.get(['/health', '/health/ready'], createReadinessHandler(db));
app.get('/metrics', metricsHandler(metrics));

const port = Number(process.env.PORT || 3005);
app.listen(port, '0.0.0.0', () => {
  startClassSessionExpiryWorker();
  logEvent({ level: 'info', event: 'service_started', port });
});
