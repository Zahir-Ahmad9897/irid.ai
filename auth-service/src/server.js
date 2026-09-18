import { migrateApplication } from './migrations.js';
import { db } from './db.js';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { toNodeHandler } from 'better-auth/node';
import { getMigrations } from 'better-auth/db/migration';
import { auth } from './auth.js';
import { createManagementRouter } from './management.js';
import { startClassSessionExpiryWorker } from './session-expiry.js';

if (process.env.RUN_MIGRATIONS === 'true') {
  const { runMigrations } = await getMigrations(auth.options);
  await runMigrations();
  await migrateApplication(db);
}

const app = express();
app.set('trust proxy', 1);
const origins = (process.env.TRUSTED_ORIGINS || 'http://localhost:3000,http://localhost:5173')
  .split(',')
  .map((value) => value.trim());

app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
app.use(cors({ origin: origins, credentials: true }));
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: 'draft-8', legacyHeaders: false });
const signInLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false });
const managementLimiter = rateLimit({ windowMs: 60 * 1000, limit: 300, standardHeaders: 'draft-8', legacyHeaders: false });
app.post('/api/auth/sign-in/email', signInLimiter);
app.all('/api/auth/*', authLimiter, toNodeHandler(auth));
app.use(express.json({ limit: '2mb' }));
app.use('/api/management', managementLimiter, createManagementRouter());
app.use((error, _request, response, _next) => { response.status(error.status || 500).json({ error: { message: error.status === 413 ? 'Request is too large.' : 'Request could not be completed.' } }); });
app.get('/health', (_request, response) => response.json({ status: 'healthy' }));

const port = Number(process.env.PORT || 3005);
app.listen(port, '0.0.0.0', () => {
  startClassSessionExpiryWorker();
  console.log(`irid.ai auth service listening on ${port}`);
});
