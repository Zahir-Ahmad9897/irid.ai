import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { db } from '../src/db.js';
import { createIncidentRouter } from '../src/incident-router.js';

test('incident workflow enforces organization, department, and reviewer boundaries', async () => {
  const pg = new PGlite();
  await pg.exec(`CREATE TABLE organization(id text primary key,name text,slug text,"createdAt" timestamptz default now());
    CREATE TABLE "user"(id text primary key,name text,email text,banned boolean default false);
    CREATE TABLE member(id text primary key,"userId" text,"organizationId" text,role text,"createdAt" timestamptz default now());`);
  for (const file of (await readdir(new URL('../../backend/migrations/', import.meta.url))).sort()) {
    await pg.exec(await readFile(new URL(`../../backend/migrations/${file}`, import.meta.url), 'utf8'));
  }
  const query = async (sql, params = []) => {
    const result = await pg.query(sql, params);
    return { ...result, rowCount: result.rows.length || result.affectedRows || 0 };
  };
  const oldQuery = db.query;
  const oldConnect = db.connect;
  db.query = query;
  db.connect = async () => ({ query, release() {} });

  const departmentA = randomUUID();
  const departmentB = randomUUID();
  await pg.exec(`INSERT INTO organization(id,name) VALUES('org-a','Institution A');
    INSERT INTO "user"(id,name) VALUES('org-admin','Organization Admin'),('dept-admin','Department Admin'),('reviewer','Security Reviewer');
    INSERT INTO member(id,"userId","organizationId",role) VALUES
      ('org-member','org-admin','org-a','org_admin'),
      ('dept-member','dept-admin','org-a','department_admin'),
      ('review-member','reviewer','org-a','log_viewer');`);
  await query("INSERT INTO departments(id,organization_id,code,name) VALUES($1,'org-a','A','Department A'),($2,'org-a','B','Department B')", [departmentA, departmentB]);
  await query("INSERT INTO department_admin_assignments(department_id,member_id) VALUES($1,'dept-member')", [departmentA]);

  const actors = {
    org: { user: { id: 'org-admin' }, memberships: [{ memberId: 'org-member', organizationId: 'org-a', role: 'org_admin', securityEnabled: true }] },
    department: { user: { id: 'dept-admin' }, memberships: [{ memberId: 'dept-member', organizationId: 'org-a', role: 'department_admin', securityEnabled: true }] },
    reviewer: { user: { id: 'reviewer' }, memberships: [{ memberId: 'review-member', organizationId: 'org-a', role: 'log_viewer', securityEnabled: true }] },
  };
  let actor = actors.org;
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.actor = actor; next(); });
  app.use(createIncidentRouter());
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, method = 'GET', body) => {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: await response.json() };
  };

  try {
    const created = await call('/incidents', 'POST', { title: 'Camera repeatedly unavailable', description: 'The entrance camera stopped reporting during operating hours.', severity: 'high', departmentId: departmentA });
    assert.equal(created.status, 201);

    actor = actors.reviewer;
    assert.equal((await call('/incidents')).status, 200, 'security reviewer may read incidents');
    assert.equal((await call('/incidents', 'POST', { title: 'Unauthorized creation', description: 'A reviewer must not create operational incidents.', severity: 'low' })).status, 403);

    actor = actors.department;
    assert.equal((await call('/incidents')).data.total, 1, 'department administrator sees assigned department');
    assert.equal((await call('/incidents', 'POST', { title: 'Outside department incident', description: 'This department is outside the administrator assignment.', severity: 'medium', departmentId: departmentB })).status, 403);
    assert.equal((await call(`/incidents/${created.data.incident.id}/status`, 'PATCH', { status: 'investigating', note: 'Camera owner contacted for diagnosis.' })).status, 200);
    assert.equal((await call(`/incidents/${created.data.incident.id}/status`, 'PATCH', { status: 'resolved', note: 'no' })).status, 400, 'resolution requires a meaningful note');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.query = oldQuery;
    db.connect = oldConnect;
    await pg.close();
  }
});
