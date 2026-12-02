// FR-BILLING-INVOICE-001: manual invoicing routes (mounted under /api/management).
//
// Super admin: create and edit drafts, issue (assigns the next SSMS-YYYY-NNNN
// number), record a payment received offline, void with a reason, list all.
// University owner/org admin: read their own issued, paid and void invoices.
// Drafts are never visible to universities. Non-payment never changes access.
// Every change is recorded in organization_invoice_events in the same
// transaction; the database trigger (migration 146) freezes issued invoices.

import { createSafeRouter as Router } from './safe-router.js';
import { db as defaultDatabase } from './db.js';
import {
  InvoiceInputError, formatInvoiceNumber, validateInvoiceInput, validatePayment, validateVoidReason,
} from './invoicing.js';

const SELECT_INVOICE = `
  SELECT id, organization_id AS "organizationId", organization_name AS "organizationName", invoice_number AS "invoiceNumber",
         status, currency, to_char(period_start,'YYYY-MM-DD') AS "periodStart", to_char(period_end,'YYYY-MM-DD') AS "periodEnd",
         to_char(due_date,'YYYY-MM-DD') AS "dueDate", line_items AS "lineItems", subtotal_minor::text AS "subtotalMinor",
         tax_rate_bp AS "taxRateBp", tax_minor::text AS "taxMinor", total_minor::text AS "totalMinor", notes,
         created_at AS "createdAt", issued_at AS "issuedAt", to_char(paid_on,'YYYY-MM-DD') AS "paidOn",
         payment_method AS "paymentMethod", payment_reference AS "paymentReference", voided_at AS "voidedAt", void_reason AS "voidReason",
         (status = 'issued' AND due_date < CURRENT_DATE) AS overdue
    FROM organization_invoices`;

const toNumbers = (row) => row && ({
  ...row, subtotalMinor: Number(row.subtotalMinor), taxMinor: Number(row.taxMinor), totalMinor: Number(row.totalMinor),
});

function fail(response, status, message) {
  return response.status(status).json({ error: { message } });
}

const isSuperAdmin = (request) => request.actor?.user?.role === 'super_admin';

/** The caller's organization when they are its owner or org admin, otherwise null. */
function billingOrganization(request) {
  const membership = (request.actor?.memberships || []).find((item) => ['owner', 'org_admin'].includes(item.role));
  return membership?.organizationId || null;
}

async function recordEvent(client, invoice, actorUserId, action, details = {}) {
  await client.query(
    `INSERT INTO organization_invoice_events (invoice_id, organization_id, actor_user_id, action, details) VALUES ($1,$2,$3,$4,$5::jsonb)`,
    [invoice.id, invoice.organizationId ?? invoice.organization_id, actorUserId, action, JSON.stringify(details)],
  );
}

export function createInvoiceRouter({ database = defaultDatabase } = {}) {
  const router = Router();

  // Runs a super-admin mutation on one invoice inside a transaction with the row locked.
  const mutate = (handler) => async (request, response) => {
    if (!isSuperAdmin(request)) return fail(response, 403, 'Super-admin access required.');
    const client = await database.connect();
    try {
      await client.query('BEGIN');
      const current = toNumbers((await client.query(`${SELECT_INVOICE} WHERE id::text=$1 FOR UPDATE`, [request.params.invoiceId])).rows[0]);
      if (!current) { await client.query('ROLLBACK'); return fail(response, 404, 'Invoice not found.'); }
      const result = await handler({ request, client, current });
      if (result.status) { await client.query('ROLLBACK'); return fail(response, result.status, result.message); }
      await client.query('COMMIT');
      const invoice = toNumbers((await database.query(`${SELECT_INVOICE} WHERE id=$1`, [current.id])).rows[0]);
      return response.json({ invoice });
    } catch (cause) {
      await client.query('ROLLBACK').catch(() => {});
      if (cause instanceof InvoiceInputError) return fail(response, 400, cause.message);
      return fail(response, 409, 'The invoice could not be changed safely. Nothing was saved.');
    } finally {
      client.release();
    }
  };

  router.get('/invoices', async (request, response) => {
    if (!isSuperAdmin(request)) return fail(response, 403, 'Super-admin access required.');
    const status = typeof request.query.status === 'string' ? request.query.status : '';
    if (status && !['draft', 'issued', 'paid', 'void', 'overdue'].includes(status)) return fail(response, 400, 'Unknown invoice status filter.');
    const organizationId = typeof request.query.organizationId === 'string' ? request.query.organizationId : '';
    const rows = (await database.query(
      `${SELECT_INVOICE}
        WHERE ($1 = '' OR status = $1 OR ($1 = 'overdue' AND status = 'issued' AND due_date < CURRENT_DATE))
          AND ($2 = '' OR organization_id = $2)
        ORDER BY created_at DESC LIMIT 200`,
      [status === 'overdue' ? 'overdue' : status, organizationId],
    )).rows.map(toNumbers);
    return response.json({ invoices: rows });
  });

  router.post('/invoices', async (request, response) => {
    if (!isSuperAdmin(request)) return fail(response, 403, 'Super-admin access required.');
    let input;
    try { input = validateInvoiceInput(request.body); } catch (cause) { return fail(response, 400, cause.message); }
    const organization = (await database.query('SELECT id, name FROM organization WHERE id=$1', [request.body?.organizationId])).rows[0];
    if (!organization) return fail(response, 404, 'Organization not found.');
    const client = await database.connect();
    try {
      await client.query('BEGIN');
      const created = (await client.query(
        `INSERT INTO organization_invoices (organization_id, organization_name, currency, period_start, period_end, due_date, line_items,
           subtotal_minor, tax_rate_bp, tax_minor, total_minor, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,$13) RETURNING id, organization_id`,
        [organization.id, organization.name, input.currency, input.periodStart, input.periodEnd, input.dueDate, JSON.stringify(input.lineItems),
          input.subtotalMinor, input.taxRateBp, input.taxMinor, input.totalMinor, input.notes, request.actor.user.id],
      )).rows[0];
      await recordEvent(client, created, request.actor.user.id, 'CREATE', { totalMinor: input.totalMinor });
      await client.query('COMMIT');
      const invoice = toNumbers((await database.query(`${SELECT_INVOICE} WHERE id=$1`, [created.id])).rows[0]);
      return response.status(201).json({ invoice });
    } catch {
      await client.query('ROLLBACK').catch(() => {});
      return fail(response, 409, 'The invoice could not be created. Nothing was saved.');
    } finally {
      client.release();
    }
  });

  router.put('/invoices/:invoiceId', mutate(async ({ request, client, current }) => {
    if (current.status !== 'draft') return { status: 409, message: 'Only a draft can be edited. Void an issued invoice and create a new one.' };
    const input = validateInvoiceInput(request.body);
    await client.query(
      `UPDATE organization_invoices SET currency=$2, period_start=$3, period_end=$4, due_date=$5, line_items=$6::jsonb, subtotal_minor=$7,
         tax_rate_bp=$8, tax_minor=$9, total_minor=$10, notes=$11, updated_at=now() WHERE id=$1`,
      [current.id, input.currency, input.periodStart, input.periodEnd, input.dueDate, JSON.stringify(input.lineItems),
        input.subtotalMinor, input.taxRateBp, input.taxMinor, input.totalMinor, input.notes],
    );
    await recordEvent(client, current, request.actor.user.id, 'UPDATE_DRAFT', { totalMinor: input.totalMinor });
    return {};
  }));

  router.post('/invoices/:invoiceId/issue', mutate(async ({ request, client, current }) => {
    if (current.status !== 'draft') return { status: 409, message: 'Only a draft can be issued.' };
    const year = Number((await client.query(`SELECT EXTRACT(YEAR FROM CURRENT_DATE)::int AS year`)).rows[0].year);
    // Gap-free numbering: the counter row is locked until this transaction ends.
    const next = (await client.query(
      `INSERT INTO platform_invoice_counters (invoice_year, last_number) VALUES ($1, 1)
       ON CONFLICT (invoice_year) DO UPDATE SET last_number = platform_invoice_counters.last_number + 1
       RETURNING last_number`, [year],
    )).rows[0].last_number;
    const invoiceNumber = formatInvoiceNumber(year, next);
    await client.query(
      `UPDATE organization_invoices SET status='issued', invoice_number=$2, issued_at=now(), issued_by=$3, updated_at=now() WHERE id=$1`,
      [current.id, invoiceNumber, request.actor.user.id],
    );
    await recordEvent(client, current, request.actor.user.id, 'ISSUE', { invoiceNumber });
    return {};
  }));

  router.post('/invoices/:invoiceId/payment', mutate(async ({ request, client, current }) => {
    if (current.status !== 'issued') return { status: 409, message: 'Only an issued, unpaid invoice can be marked paid.' };
    const payment = validatePayment(request.body);
    await client.query(
      `UPDATE organization_invoices SET status='paid', paid_on=$2, payment_method=$3, payment_reference=$4, payment_recorded_by=$5,
         payment_recorded_at=now(), updated_at=now() WHERE id=$1`,
      [current.id, payment.paidOn, payment.method, payment.reference, request.actor.user.id],
    );
    await recordEvent(client, current, request.actor.user.id, 'RECORD_PAYMENT', { paidOn: payment.paidOn, method: payment.method });
    return {};
  }));

  router.post('/invoices/:invoiceId/void', mutate(async ({ request, client, current }) => {
    if (!['draft', 'issued'].includes(current.status)) return { status: 409, message: 'A paid or void invoice cannot be voided.' };
    const reason = validateVoidReason(request.body);
    await client.query(
      `UPDATE organization_invoices SET status='void', voided_at=now(), voided_by=$2, void_reason=$3, updated_at=now() WHERE id=$1`,
      [current.id, request.actor.user.id, reason],
    );
    await recordEvent(client, current, request.actor.user.id, 'VOID', { previousStatus: current.status });
    return {};
  }));

  // University view: their own non-draft invoices, plus the overdue count for the warning banner.
  router.get('/organization/invoices', async (request, response) => {
    const organizationId = billingOrganization(request);
    if (!organizationId) return fail(response, 403, 'Organization-administrator access required.');
    const rows = (await database.query(
      `${SELECT_INVOICE} WHERE organization_id=$1 AND status<>'draft' ORDER BY issued_at DESC NULLS LAST LIMIT 200`, [organizationId],
    )).rows.map(toNumbers);
    return response.json({ invoices: rows, overdueCount: rows.filter((row) => row.overdue).length });
  });

  // One invoice for viewing or printing. A university sees only its own non-draft invoices.
  router.get('/invoices/:invoiceId', async (request, response) => {
    const invoice = toNumbers((await database.query(`${SELECT_INVOICE} WHERE id::text=$1`, [request.params.invoiceId])).rows[0]);
    const allowed = invoice && (isSuperAdmin(request) || (invoice.status !== 'draft' && invoice.organizationId === billingOrganization(request)));
    if (!allowed) return fail(response, 404, 'Invoice not found.');
    if (!isSuperAdmin(request)) return response.json({ invoice });
    const events = (await database.query(
      `SELECT action, actor_user_id AS "actorUserId", details, occurred_at AS "occurredAt" FROM organization_invoice_events WHERE invoice_id=$1 ORDER BY occurred_at`,
      [invoice.id],
    )).rows;
    return response.json({ invoice, events });
  });

  return router;
}
