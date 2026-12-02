import test from 'node:test';
import assert from 'node:assert/strict';
import {
  InvoiceInputError, computeTotals, formatInvoiceNumber, validateInvoiceInput, validatePayment, validateVoidReason,
} from '../src/invoicing.js';

const valid = {
  periodStart: '2026-09-01', periodEnd: '2026-12-31', dueDate: '2027-01-15', currency: 'PKR', taxRateBp: 1600,
  lineItems: [
    { description: 'SSMS Standard plan, Fall 2026', quantity: 1, unitAmountMinor: 25_000_000 },
    { description: 'Attendance cameras', quantity: 4, unitAmountMinor: 1_250_050 },
  ],
  notes: '  Bank: Example Bank, account 0000  ',
};

test('FR-BILLING-INVOICE-001: totals are integer minor units with half-up tax', () => {
  assert.deepEqual(computeTotals(valid.lineItems, 1600), { subtotalMinor: 30_000_200, taxMinor: 4_800_032, totalMinor: 34_800_232 });
  assert.deepEqual(computeTotals([{ quantity: 1, unitAmountMinor: 3 }], 5000), { subtotalMinor: 3, taxMinor: 2, totalMinor: 5 }, '1.5 rounds up');
  assert.deepEqual(computeTotals([{ quantity: 10_000, unitAmountMinor: 10_000_000_000 }], 0).totalMinor, 100_000_000_000_000);
});

test('FR-BILLING-INVOICE-001: a valid draft is normalized', () => {
  const input = validateInvoiceInput(valid);
  assert.equal(input.totalMinor, 34_800_232);
  assert.equal(input.notes, 'Bank: Example Bank, account 0000');
  assert.equal(input.lineItems[0].description, 'SSMS Standard plan, Fall 2026');
  assert.equal(validateInvoiceInput({ ...valid, notes: '   ' }).notes, null);
  assert.equal(validateInvoiceInput({ ...valid, currency: undefined }).currency, 'PKR');
});

test('FR-BILLING-INVOICE-001: invalid drafts are refused with a clear reason', () => {
  const cases = [
    [{ periodEnd: '2026-08-01' }, /end on or after/],
    [{ dueDate: '2027-02-30' }, /not a valid date/],
    [{ dueDate: '15/01/2027' }, /YYYY-MM-DD/],
    [{ currency: 'EUR' }, /Currency/],
    [{ lineItems: [] }, /between 1 and 50/],
    [{ lineItems: [{ description: '', quantity: 1, unitAmountMinor: 1 }] }, /Line 1 description/],
    [{ lineItems: [{ description: 'x', quantity: 1.5, unitAmountMinor: 1 }] }, /Line 1 quantity/],
    [{ lineItems: [{ description: 'x', quantity: 1, unitAmountMinor: -1 }] }, /Line 1 unit price/],
    [{ lineItems: [{ description: 'x', quantity: 1, unitAmountMinor: '100' }] }, /Line 1 unit price/],
    [{ lineItems: [{ description: 'x', quantity: 1, unitAmountMinor: 0 }] }, /more than zero/],
    [{ taxRateBp: 10_001 }, /Tax rate/],
    [{ notes: 'x'.repeat(1001) }, /Notes/],
  ];
  for (const [change, message] of cases) {
    assert.throws(() => validateInvoiceInput({ ...valid, ...change }), (cause) => cause instanceof InvoiceInputError && message.test(cause.message), JSON.stringify(change));
  }
});

test('FR-BILLING-INVOICE-001: payments need a past date, a method and a reference unless cash', () => {
  const today = '2026-12-01';
  assert.deepEqual(validatePayment({ paidOn: '2026-11-30', method: 'bank_transfer', reference: ' TRX-991 ' }, { today }), { paidOn: '2026-11-30', method: 'bank_transfer', reference: 'TRX-991' });
  assert.deepEqual(validatePayment({ paidOn: today, method: 'cash' }, { today }), { paidOn: today, method: 'cash', reference: null });
  assert.throws(() => validatePayment({ paidOn: '2026-12-02', method: 'cash' }, { today }), /future/);
  assert.throws(() => validatePayment({ paidOn: today, method: 'crypto' }, { today }), /Payment method/);
  assert.throws(() => validatePayment({ paidOn: today, method: 'cheque' }, { today }), /reference/);
  assert.throws(() => validateVoidReason({ reason: 'typo' }), /10–500/);
  assert.equal(validateVoidReason({ reason: '  Wrong billing period entered  ' }), 'Wrong billing period entered');
  assert.equal(formatInvoiceNumber(2026, 7), 'SSMS-2026-0007');
  assert.equal(formatInvoiceNumber(2026, 12345), 'SSMS-2026-12345');
});
