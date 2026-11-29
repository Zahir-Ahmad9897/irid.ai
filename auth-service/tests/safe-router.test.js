import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createSafeRouter, requestErrorHandler } from '../src/safe-router.js';

test('async database rejection becomes a safe client error and the server stays usable', async (t) => {
  const app = express(); const router = createSafeRouter();
  router.get('/invalid', async () => { throw Object.assign(new Error('private SQL detail'), { code: '22P02' }); });
  router.get('/healthy', async (_req, res) => res.json({ ok: true }));
  app.use(router); app.use(requestErrorHandler);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const bad = await fetch(base + '/invalid');
  assert.equal(bad.status, 400);
  assert.deepEqual(await bad.json(), { error: { message: 'The request contains invalid data.' } });
  assert.equal((await fetch(base + '/healthy')).status, 200);
});
