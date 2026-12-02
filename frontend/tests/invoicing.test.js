import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { formatMoney, invoiceStatus, parseAmountToMinor, parseTaxPercent } from '../src/lib/invoiceFormat.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('FR-BILLING-INVOICE-001: typed amounts become exact minor units', () => {
  assert.equal(parseAmountToMinor('25000'), 2_500_000);
  assert.equal(parseAmountToMinor('1,250.5'), 125_050);
  assert.equal(parseAmountToMinor(' 0.07 '), 7);
  assert.equal(parseAmountToMinor('0.1'), 10, 'no floating-point drift');
  for (const bad of ['', 'abc', '-5', '1.234', '1e5', '10000000000']) assert.equal(parseAmountToMinor(bad), null, bad);
  assert.equal(formatMoney(125_050, 'PKR'), 'PKR 1,250.50');
  assert.equal(formatMoney(7), 'PKR 0.07');
  assert.equal(parseTaxPercent('16'), 1600);
  assert.equal(parseTaxPercent('17.5'), 1750);
  assert.equal(parseTaxPercent(''), 0);
  assert.equal(parseTaxPercent('101'), null);
  assert.equal(parseTaxPercent('5.555'), null);
});

test('FR-BILLING-INVOICE-001: overdue issued invoices are shown as overdue, with text not colour alone', () => {
  assert.deepEqual(invoiceStatus({ status: 'issued', overdue: true }), { key: 'overdue', label: 'Overdue' });
  assert.deepEqual(invoiceStatus({ status: 'paid', overdue: false }), { key: 'paid', label: 'Paid' });
});

test('FR-BILLING-INVOICE-001: screens, routes and API calls are wired for each role', () => {
  const app = read('../src/App.jsx');
  const admin = read('../src/pages/AdministrationPage.jsx');
  const api = read('../src/management-api.js');
  const editor = read('../src/components/InvoiceAdministration.jsx');
  const css = read('../src/index.css');
  assert.match(app, /path="\/billing\/invoices\/:invoiceId" element=\{<ProtectedRoute roles=\{\['super_admin', 'org_admin'\]\}>/);
  assert.match(admin, /<InvoiceAdministration \/>/);
  assert.match(admin, /isOrgAdmin && !isSuperAdmin && <OrganizationBilling \/>/);
  for (const call of ['listInvoices', 'createInvoice', 'updateInvoice', 'issueInvoice', 'recordInvoicePayment', 'voidInvoice', 'listOrganizationInvoices', 'getInvoice']) {
    assert.match(api, new RegExp(`${call}: `), call);
  }
  assert.match(editor, /An unpaid invoice never stops access/);
  assert.match(editor, /actionInput\.reason\.trim\(\)\.length >= 10/, 'void needs a reason');
  assert.match(css, /@media print \{[\s\S]*\.no-print/);
});
