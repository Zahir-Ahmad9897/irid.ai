// FR-BILLING-INVOICE-001: pure rules for manual invoicing (no database access).
// Amounts are integer minor units (paisa for PKR); tax is computed in BigInt
// so large invoices cannot lose precision.

export const INVOICE_CURRENCIES = Object.freeze(['PKR', 'USD']);
export const PAYMENT_METHODS = Object.freeze(['bank_transfer', 'cheque', 'cash', 'online', 'other']);
export const MAX_LINE_ITEMS = 50;
export const MAX_QUANTITY = 10_000;
export const MAX_UNIT_AMOUNT_MINOR = 10_000_000_000; // 100,000,000.00 in major units

export class InvoiceInputError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function parseDate(value, label) {
  if (typeof value !== 'string' || !DATE.test(value)) throw new InvoiceInputError(`${label} must be a date (YYYY-MM-DD).`);
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new InvoiceInputError(`${label} is not a valid date.`);
  return value;
}

function text(value, label, { min = 0, max }) {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (trimmed.length < min || trimmed.length > max) {
    throw new InvoiceInputError(min ? `${label} must be ${min}–${max} characters.` : `${label} must be at most ${max} characters.`);
  }
  return trimmed;
}

function integer(value, label, { min, max }) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new InvoiceInputError(`${label} must be a whole number from ${min} to ${max}.`);
  return value;
}

export function computeTotals(lineItems, taxRateBp) {
  const subtotal = lineItems.reduce((sum, item) => sum + BigInt(item.quantity) * BigInt(item.unitAmountMinor), 0n);
  const tax = (subtotal * BigInt(taxRateBp) + 5000n) / 10000n; // rounded half up
  const total = subtotal + tax;
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new InvoiceInputError('The invoice total is too large.');
  return { subtotalMinor: Number(subtotal), taxMinor: Number(tax), totalMinor: Number(total) };
}

/** Validates a draft invoice body and returns normalized fields with computed totals. */
export function validateInvoiceInput(body) {
  const periodStart = parseDate(body?.periodStart, 'Billing period start');
  const periodEnd = parseDate(body?.periodEnd, 'Billing period end');
  const dueDate = parseDate(body?.dueDate, 'Due date');
  if (periodEnd < periodStart) throw new InvoiceInputError('The billing period must end on or after its start.');
  const currency = body?.currency ?? 'PKR';
  if (!INVOICE_CURRENCIES.includes(currency)) throw new InvoiceInputError(`Currency must be one of ${INVOICE_CURRENCIES.join(', ')}.`);
  if (!Array.isArray(body?.lineItems) || body.lineItems.length < 1 || body.lineItems.length > MAX_LINE_ITEMS) {
    throw new InvoiceInputError(`Add between 1 and ${MAX_LINE_ITEMS} line items.`);
  }
  const lineItems = body.lineItems.map((item, index) => ({
    description: text(item?.description, `Line ${index + 1} description`, { min: 1, max: 200 }),
    quantity: integer(item?.quantity, `Line ${index + 1} quantity`, { min: 1, max: MAX_QUANTITY }),
    unitAmountMinor: integer(item?.unitAmountMinor, `Line ${index + 1} unit price`, { min: 0, max: MAX_UNIT_AMOUNT_MINOR }),
  }));
  const taxRateBp = integer(body?.taxRateBp ?? 0, 'Tax rate', { min: 0, max: 10_000 });
  const notes = text(body?.notes ?? '', 'Notes', { max: 1000 }) || null;
  const totals = computeTotals(lineItems, taxRateBp);
  if (totals.totalMinor <= 0) throw new InvoiceInputError('The invoice total must be more than zero.');
  return { periodStart, periodEnd, dueDate, currency, lineItems, taxRateBp, notes, ...totals };
}

export function validatePayment(body, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const paidOn = parseDate(body?.paidOn, 'Payment date');
  if (paidOn > today) throw new InvoiceInputError('The payment date cannot be in the future.');
  if (!PAYMENT_METHODS.includes(body?.method)) throw new InvoiceInputError(`Payment method must be one of ${PAYMENT_METHODS.join(', ')}.`);
  const reference = text(body?.reference ?? '', 'Payment reference', { max: 120 }) || null;
  if (body.method !== 'cash' && !reference) throw new InvoiceInputError('Enter the bank, cheque or transaction reference.');
  return { paidOn, method: body.method, reference };
}

export function validateVoidReason(body) {
  return text(body?.reason, 'Reason', { min: 10, max: 500 });
}

export function formatInvoiceNumber(year, number) {
  return `SSMS-${year}-${String(number).padStart(4, '0')}`;
}
