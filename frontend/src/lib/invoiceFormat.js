// FR-BILLING-INVOICE-001: money is stored as integer minor units (paisa for
// PKR). These helpers convert typed amounts without floating-point rounding.

export const INVOICE_STATUS_LABELS = Object.freeze({ draft: 'Draft', issued: 'Issued', paid: 'Paid', void: 'Void' });
export const PAYMENT_METHOD_LABELS = Object.freeze({
  bank_transfer: 'Bank transfer', cheque: 'Cheque', cash: 'Cash', online: 'Online payment', other: 'Other',
});

/** "1,250.5" -> 125050. Returns null for anything that is not a non-negative amount with at most 2 decimals. */
export function parseAmountToMinor(value) {
  const text = String(value ?? '').replace(/,/g, '').trim();
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

/** 125050, 'PKR' -> "PKR 1,250.50" */
export function formatMoney(minor, currency = 'PKR') {
  const value = Number(minor) || 0;
  const sign = value < 0 ? '-' : '';
  const absolute = Math.abs(value);
  const whole = Math.floor(absolute / 100).toLocaleString('en-US');
  const cents = String(absolute % 100).padStart(2, '0');
  return `${currency} ${sign}${whole}.${cents}`;
}

/** Display status: an issued invoice past its due date shows as overdue. */
export function invoiceStatus(invoice) {
  if (invoice?.overdue) return { key: 'overdue', label: 'Overdue' };
  return { key: invoice?.status, label: INVOICE_STATUS_LABELS[invoice?.status] || 'Unknown' };
}

/** Percent text ("16" or "16.5") -> basis points, or null when invalid. */
export function parseTaxPercent(value) {
  const text = String(value ?? '').trim();
  if (text === '') return 0;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  const basisPoints = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return basisPoints <= 10000 ? basisPoints : null;
}
