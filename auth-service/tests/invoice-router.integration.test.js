import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { attendanceDatabase, seedAttendance } from './helpers/attendance-db.js';
import { createInvoiceRouter } from '../src/invoice-router.js';
import { deleteTenantRows, exportOrganization } from '../src/organization-offboarding.js';

const ACTORS = {
  super: { user: { id: 'super-1', role: 'super_admin' }, memberships: [] },
  adminA: { user: { id: 'admin-a', role: 'user' }, memberships: [{ role: 'org_admin', organizationId: 'org-a' }] },
  adminB: { user: { id: 'admin-b', role: 'user' }, memberships: [{ role: 'owner', organizationId: 'org-b' }] },
  teacherA: { user: { id: 'teacher-user', role: 'user' }, memberships: [{ role: 'teacher', organizationId: 'org-a' }] },
};

const DRAFT = {
  organizationId: 'org-a', periodStart: '2026-09-01', periodEnd: '2026-12-31', dueDate: '2026-01-15', taxRateBp: 1600,
  lineItems: [{ description: 'SSMS Standard plan', quantity: 1, unitAmountMinor: 10_000_000 }],
};

async function fixture(t) {
  const db = await attendanceDatabase();
  t.after(() => db.pg.close());
  await seedAttendance(db.query, { students: 1 });
  await db.query(`INSERT INTO organization(id,name) VALUES('org-b','University B')`);
  const database = { query: db.query, connect: async () => db.client };
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.actor = ACTORS[request.get('x-test-actor')]; next(); });
  app.use('/api/management', createInvoiceRouter({ database }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/management`;
  const call = async (actor, method, path, body) => {
    const response = await fetch(`${base}${path}`, {
      method, headers: { 'content-type': 'application/json', 'x-test-actor': actor }, body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  };
  return { ...db, call };
}

test('FR-BILLING-INVOICE-001: draft → issue → paid, numbered, audited and visible to the university', async (t) => {
  const { call, query } = await fixture(t);
  const created = await call('super', 'POST', '/invoices', DRAFT);
  assert.equal(created.status, 201);
  const { invoice } = created.body;
  assert.equal(invoice.status, 'draft');
  assert.equal(invoice.organizationName, 'A');
  assert.equal(invoice.totalMinor, 11_600_000);
  assert.equal(invoice.invoiceNumber, null);

  assert.equal((await call('adminA', 'GET', '/organization/invoices')).body.invoices.length, 0, 'drafts are not visible to universities');
  assert.equal((await call('adminA', 'GET', `/invoices/${invoice.id}`)).status, 404);

  const edited = await call('super', 'PUT', `/invoices/${invoice.id}`, { ...DRAFT, taxRateBp: 0 });
  assert.equal(edited.body.invoice.totalMinor, 10_000_000);

  const issued = await call('super', 'POST', `/invoices/${invoice.id}/issue`);
  assert.equal(issued.status, 200);
  assert.match(issued.body.invoice.invoiceNumber, /^SSMS-\d{4}-0001$/);
  assert.equal(issued.body.invoice.overdue, true, 'due date in the past');

  const second = (await call('super', 'POST', '/invoices', { ...DRAFT, dueDate: '2099-01-01' })).body.invoice;
  const secondIssued = await call('super', 'POST', `/invoices/${second.id}/issue`);
  assert.match(secondIssued.body.invoice.invoiceNumber, /-0002$/, 'numbers are sequential');

  const university = await call('adminA', 'GET', '/organization/invoices');
  assert.equal(university.body.invoices.length, 2);
  assert.equal(university.body.overdueCount, 1);
  assert.equal((await call('adminA', 'GET', `/invoices/${invoice.id}`)).body.events, undefined, 'universities do not see the internal history');

  assert.equal((await call('super', 'PUT', `/invoices/${invoice.id}`, DRAFT)).status, 409, 'issued invoices cannot be edited');
  const paid = await call('super', 'POST', `/invoices/${invoice.id}/payment`, { paidOn: '2026-11-30', method: 'bank_transfer', reference: 'TRX-1' });
  assert.equal(paid.body.invoice.status, 'paid');
  assert.equal(paid.body.invoice.overdue, false);
  assert.equal((await call('super', 'POST', `/invoices/${invoice.id}/void`, { reason: 'Trying to void a paid invoice' })).status, 409);
  assert.equal((await call('super', 'POST', `/invoices/${invoice.id}/payment`, { paidOn: '2026-11-30', method: 'cash' })).status, 409);

  const detail = await call('super', 'GET', `/invoices/${invoice.id}`);
  assert.deepEqual(detail.body.events.map((event) => event.action), ['CREATE', 'UPDATE_DRAFT', 'ISSUE', 'RECORD_PAYMENT']);

  const overdue = await call('super', 'GET', '/invoices?status=overdue');
  assert.deepEqual(overdue.body.invoices.map((item) => item.id), []);
  assert.equal((await query(`SELECT lifecycle_status FROM organization WHERE id='org-a'`)).rows[0].lifecycle_status, 'active', 'non-payment never suspends');
});

test('FR-BILLING-INVOICE-001: roles and scope are enforced', async (t) => {
  const { call } = await fixture(t);
  const invoice = (await call('super', 'POST', '/invoices', DRAFT)).body.invoice;
  await call('super', 'POST', `/invoices/${invoice.id}/issue`);
  for (const actor of ['adminA', 'teacherA']) {
    assert.equal((await call(actor, 'POST', '/invoices', DRAFT)).status, 403);
    assert.equal((await call(actor, 'POST', `/invoices/${invoice.id}/payment`, { paidOn: '2026-11-30', method: 'cash' })).status, 403);
    assert.equal((await call(actor, 'GET', '/invoices')).status, 403);
  }
  assert.equal((await call('teacherA', 'GET', '/organization/invoices')).status, 403, 'teachers do not see billing');
  assert.equal((await call('adminB', 'GET', `/invoices/${invoice.id}`)).status, 404, 'another university cannot read it');
  assert.equal((await call('adminB', 'GET', '/organization/invoices')).body.invoices.length, 0);
  assert.equal((await call('super', 'POST', '/invoices', { ...DRAFT, organizationId: 'missing' })).status, 404);
  assert.equal((await call('super', 'POST', '/invoices', { ...DRAFT, lineItems: [] })).status, 400);
  assert.equal((await call('super', 'POST', '/invoices/00000000-0000-0000-0000-000000000000/issue')).status, 404);
});

test('FR-BILLING-INVOICE-001: the database freezes issued invoices and forbids deletion', async (t) => {
  const { call, query } = await fixture(t);
  const invoice = (await call('super', 'POST', '/invoices', DRAFT)).body.invoice;
  await call('super', 'POST', `/invoices/${invoice.id}/issue`);
  await assert.rejects(query('UPDATE organization_invoices SET total_minor=1, subtotal_minor=1, tax_minor=0 WHERE id=$1', [invoice.id]), /cannot be edited/);
  await assert.rejects(query(`UPDATE organization_invoices SET status='draft' WHERE id=$1`, [invoice.id]), /only be marked paid or voided/);
  await assert.rejects(query('DELETE FROM organization_invoices WHERE id=$1', [invoice.id]), /cannot be deleted/);
  await assert.rejects(query('DELETE FROM organization_invoice_events WHERE invoice_id=$1', [invoice.id]), /history cannot be changed/);
  const voided = await call('super', 'POST', `/invoices/${invoice.id}/void`, { reason: 'Issued to the wrong department' });
  assert.equal(voided.body.invoice.status, 'void');
  await assert.rejects(query(`UPDATE organization_invoices SET notes='x' WHERE id=$1`, [invoice.id]), /void invoice cannot be changed/);
});

test('FR-BILLING-INVOICE-001: runtime role reads only its own invoices and cannot write them', async (t) => {
  const { call, query, pg } = await fixture(t);
  const a = (await call('super', 'POST', '/invoices', DRAFT)).body.invoice;
  await call('super', 'POST', '/invoices', { ...DRAFT, organizationId: 'org-b' });
  await pg.exec(`CREATE ROLE invoice_runtime NOSUPERUSER NOBYPASSRLS;
    GRANT USAGE ON SCHEMA public TO invoice_runtime;
    GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO invoice_runtime;
    SET ROLE invoice_runtime;`);
  assert.deepEqual((await query('SELECT id FROM organization_invoices')).rows, [], 'no tenant scope, no rows');
  await pg.exec('BEGIN');
  await query("SELECT set_config('iridai.tenant_id','org-a',true)");
  assert.deepEqual((await query('SELECT id FROM organization_invoices')).rows.map((row) => row.id), [a.id]);
  await pg.exec('SAVEPOINT s');
  await assert.rejects(query(`UPDATE organization_invoices SET notes='changed by tenant' WHERE id=$1 RETURNING id`, [a.id]).then((result) => {
    if (result.rows.length === 0) throw new Error('row-level security hid the row');
  }), /row-level security/);
  await pg.exec('ROLLBACK TO SAVEPOINT s');
  await assert.rejects(query(`INSERT INTO organization_invoices(organization_id,organization_name,period_start,period_end,due_date,line_items,subtotal_minor,tax_minor,total_minor,created_by)
    VALUES('org-a','A','2026-01-01','2026-01-31','2026-02-01','[{"x":1}]',1,0,1,'admin-a')`), /row-level security/);
  await pg.exec('ROLLBACK');
  await pg.exec('RESET ROLE');
});

test('FR-BILLING-INVOICE-001: offboarding exports invoices and keeps them after deletion', async (t) => {
  const { call, client, query } = await fixture(t);
  await query(`ALTER TABLE "user" ADD COLUMN IF NOT EXISTS role text`);
  const invoice = (await call('super', 'POST', '/invoices', DRAFT)).body.invoice;
  await call('super', 'POST', `/invoices/${invoice.id}/issue`);
  let text = '';
  await exportOrganization(client, 'org-a', (chunk) => { text += chunk; });
  const exported = JSON.parse(text);
  assert.equal(exported.tables.organization_invoices.length, 1);
  assert.equal(exported.tables.organization_invoice_events.length, 2);

  await client.query('BEGIN');
  await deleteTenantRows(client, 'org-a');
  await client.query('COMMIT');
  assert.equal((await query(`SELECT 1 FROM organization WHERE id='org-a'`)).rows.length, 0);
  assert.equal((await query(`SELECT COUNT(*)::int n FROM organization_invoices WHERE organization_id='org-a'`)).rows[0].n, 1, 'financial records survive deletion');
  assert.equal((await query(`SELECT COUNT(*)::int n FROM organization_invoice_events WHERE organization_id='org-a'`)).rows[0].n, 2);
});
