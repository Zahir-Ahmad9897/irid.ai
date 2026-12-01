import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { readFile } from 'node:fs/promises';
import { createMetrics, errorObservability, metricsHandler, normalizeRoute, requestObservability } from '../src/observability.js';

async function serve(t, environment = {}) {
  const lines = [];
  const log = (fields) => lines.push(fields);
  const metrics = createMetrics();
  const app = express();
  app.use(requestObservability(metrics, { log }));
  app.use(express.json());
  const router = express.Router();
  router.post('/organizations/:organizationId/export', (request, response) => response.json({ ok: true, echo: request.body.email }));
  router.get('/boom', () => { throw Object.assign(new Error('duplicate key value (email)=(private@uni.example)'), { code: '23505' }); });
  app.use('/api/management', router);
  app.use(errorObservability(metrics, { log }));
  app.use((_error, _request, response, _next) => response.status(409).json({ error: { message: 'Request could not be completed.' } }));
  app.get('/metrics', metricsHandler(metrics, environment));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  return { base: `http://127.0.0.1:${server.address().port}`, lines };
}

test('FR-OPS-OBSERVE-001: one log line per request with route pattern, status and request id; no personal data', async (t) => {
  const { base, lines } = await serve(t);
  const id = '3f6c2a7e-1111-4222-8333-944455556666';
  const response = await fetch(`${base}/api/management/organizations/${id}/export?email=private@uni.example`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer secret-token', 'x-request-id': 'req-from-gateway-1' },
    body: JSON.stringify({ email: 'private@uni.example' }),
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-request-id'), 'req-from-gateway-1');
  await new Promise((resolve) => setTimeout(resolve, 20));
  const line = lines.find((item) => item.event === 'http_request');
  assert.deepEqual({ ...line, durationMs: 0 }, { level: 'info', event: 'http_request', requestId: 'req-from-gateway-1', method: 'POST', route: '/api/management/organizations/:organizationId/export', status: 200, durationMs: 0 });
  assert.doesNotMatch(JSON.stringify(lines), /private@uni\.example|secret-token|3f6c2a7e/);
});

test('FR-OPS-OBSERVE-001: unsafe incoming request ids are replaced; errors are logged by name and code only', async (t) => {
  const { base, lines } = await serve(t);
  const response = await fetch(`${base}/api/management/boom`, { headers: { 'x-request-id': 'bad id with spaces' } });
  assert.equal(response.status, 409);
  assert.match(response.headers.get('x-request-id'), /^[0-9a-f-]{36}$/);
  await new Promise((resolve) => setTimeout(resolve, 20));
  const error = lines.find((item) => item.event === 'request_error');
  assert.equal(error.errorCode, '23505');
  assert.equal(error.route, '/api/management/boom');
  assert.doesNotMatch(JSON.stringify(lines), /private@uni\.example|duplicate key/, 'database error text can contain personal data');
});

test('FR-OPS-OBSERVE-001: /metrics is Prometheus text, loopback or token only, with bounded labels', async (t) => {
  const { base } = await serve(t, { METRICS_TOKEN: 'metrics-token-for-tests' });
  await fetch(`${base}/api/management/organizations/a1b2c3d4e5f6a7b8c9d0/export`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  await fetch(`${base}/not-a-route/123`);
  const local = await fetch(`${base}/metrics`);
  assert.equal(local.status, 200);
  const text = await local.text();
  assert.match(text, /ssms_http_requests_total\{service="auth-service",method="POST",route="\/api\/management\/organizations\/:organizationId\/export",status="2xx"\} 1/);
  assert.match(text, /route="unmatched",status="4xx"/, 'unknown paths collapse into one label');
  assert.match(text, /ssms_http_request_duration_seconds_bucket\{.*le="\+Inf"\} 1/);
  assert.doesNotMatch(text, /a1b2c3d4e5f6a7b8c9d0|not-a-route/);

  const proxied = await fetch(`${base}/metrics`, { headers: { 'x-forwarded-for': '203.0.113.7' } });
  assert.equal(proxied.status, 404, 'a proxied public request must not read metrics');
  const withToken = await fetch(`${base}/metrics`, { headers: { 'x-forwarded-for': '203.0.113.7', authorization: 'Bearer metrics-token-for-tests' } });
  assert.equal(withToken.status, 200);
});

test('FR-OPS-OBSERVE-001: Better Auth paths keep their fixed path, other unmatched paths do not leak ids', () => {
  assert.equal(normalizeRoute({ originalUrl: '/api/auth/sign-in/email?x=1' }), '/api/auth/sign-in/email');
  assert.equal(normalizeRoute({ originalUrl: '/api/auth/reset-password/AbCdEf1234567890xyz' }), '/api/auth/reset-password/:id');
  assert.equal(normalizeRoute({ originalUrl: '/whatever/3f6c2a7e-1111-4222-8333-944455556666' }), 'unmatched');
});

test('FR-OPS-OBSERVE-001: the server wires request logs, error logs, metrics and crash logging', async () => {
  const server = await readFile(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(server, /app\.set\('trust proxy', 1\);\r?\napp\.use\(requestObservability\(metrics\)\);/);
  assert.match(server, /app\.use\(errorObservability\(metrics\)\);\r?\napp\.use\(requestErrorHandler\);/);
  assert.match(server, /app\.get\('\/metrics', metricsHandler\(metrics\)\);/);
  assert.match(server, /installProcessObservability\(metrics\);/);
});
