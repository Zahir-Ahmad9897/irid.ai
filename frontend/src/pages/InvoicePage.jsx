import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Printer } from 'lucide-react';
import StatusBanner from '../components/StatusBanner.jsx';
import { BrandMark } from '../components/BrandMark.jsx';
import { InvoiceStatusBadge } from '../components/InvoiceAdministration.jsx';
import { managementApi } from '../management-api.js';
import { PAYMENT_METHOD_LABELS, formatMoney } from '../lib/invoiceFormat.js';

// FR-BILLING-INVOICE-001: one invoice, laid out for printing or "Save as PDF".
// The application chrome is hidden in print by the @media print rules in index.css.
export default function InvoicePage() {
  const { invoiceId } = useParams();
  const [state, setState] = useState({ loading: true, error: '', invoice: null });

  useEffect(() => {
    let active = true;
    managementApi.getInvoice(invoiceId)
      .then((data) => active && setState({ loading: false, error: '', invoice: data.invoice }))
      .catch((error) => active && setState({ loading: false, error: error.message, invoice: null }));
    return () => { active = false; };
  }, [invoiceId]);

  if (state.loading) return <p role="status" className="p-lg text-body-sm text-on-surface-muted">Loading invoice…</p>;
  if (state.error) return <div className="mx-auto max-w-3xl space-y-md"><StatusBanner type="error" message={state.error} /><Link to="/administration" className="btn-secondary inline-flex min-h-[44px] items-center rounded-md px-lg">Back to administration</Link></div>;
  const { invoice } = state;
  const title = invoice.invoiceNumber ? `Invoice ${invoice.invoiceNumber}` : 'Draft invoice';

  return <div className="mx-auto max-w-3xl space-y-md">
    <div className="no-print flex flex-wrap items-center justify-between gap-sm">
      <Link to="/administration" className="btn-secondary inline-flex min-h-[44px] items-center rounded-md px-lg">Back to administration</Link>
      <button type="button" onClick={() => window.print()} className="btn-primary inline-flex min-h-[44px] items-center gap-xs rounded-md px-lg"><Printer className="h-4 w-4" aria-hidden="true" />Print or save as PDF</button>
    </div>
    {invoice.status === 'draft' && <div className="no-print"><StatusBanner type="warning" message="This is a draft. It has no invoice number and is not visible to the university until it is issued." /></div>}
    <article className="invoice-sheet flat-card space-y-lg p-lg sm:p-xl" aria-labelledby="invoice-title">
      <header className="flex flex-col gap-md sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-center gap-sm"><BrandMark className="h-9 w-9" /><div><p className="text-label-md font-semibold">SSMS</p><p className="text-caption text-on-surface-muted">Smart Security &amp; Management System</p></div></div>
        <div className="sm:text-right"><h1 id="invoice-title" className="text-headline-md">{title}</h1><div className="mt-xs"><InvoiceStatusBadge invoice={invoice} /></div></div>
      </header>
      <dl className="grid gap-md text-body-sm sm:grid-cols-2">
        <div><dt className="text-caption text-on-surface-muted">Billed to</dt><dd className="font-semibold">{invoice.organizationName}</dd></div>
        <div className="sm:text-right"><dt className="text-caption text-on-surface-muted">Billing period</dt><dd>{invoice.periodStart} – {invoice.periodEnd}</dd></div>
        <div><dt className="text-caption text-on-surface-muted">Issued</dt><dd>{invoice.issuedAt ? String(invoice.issuedAt).slice(0, 10) : 'Not issued'}</dd></div>
        <div className="sm:text-right"><dt className="text-caption text-on-surface-muted">Due date</dt><dd className={invoice.overdue ? 'font-semibold text-status-error' : ''}>{invoice.dueDate}{invoice.overdue ? ' (overdue)' : ''}</dd></div>
      </dl>
      <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-left text-body-sm">
        <thead><tr className="border-b border-border-subtle text-label-md text-on-surface-muted"><th scope="col" className="py-sm">Description</th><th scope="col" className="py-sm text-right">Qty</th><th scope="col" className="py-sm text-right">Unit price</th><th scope="col" className="py-sm text-right">Amount</th></tr></thead>
        <tbody>{invoice.lineItems.map((line, index) => <tr key={index} className="border-b border-border-subtle">
          <td className="py-sm pr-md">{line.description}</td><td className="py-sm text-right tabular-nums">{line.quantity}</td>
          <td className="py-sm text-right tabular-nums">{formatMoney(line.unitAmountMinor, invoice.currency)}</td>
          <td className="py-sm text-right tabular-nums">{formatMoney(line.quantity * line.unitAmountMinor, invoice.currency)}</td></tr>)}</tbody>
        <tfoot className="text-body-sm">
          <tr><th scope="row" colSpan={3} className="pt-md text-right font-normal text-on-surface-muted">Subtotal</th><td className="pt-md text-right tabular-nums">{formatMoney(invoice.subtotalMinor, invoice.currency)}</td></tr>
          <tr><th scope="row" colSpan={3} className="text-right font-normal text-on-surface-muted">Tax ({invoice.taxRateBp / 100}%)</th><td className="text-right tabular-nums">{formatMoney(invoice.taxMinor, invoice.currency)}</td></tr>
          <tr><th scope="row" colSpan={3} className="pt-sm text-right text-label-md">Total due</th><td className="pt-sm text-right text-label-md tabular-nums">{formatMoney(invoice.totalMinor, invoice.currency)}</td></tr>
        </tfoot></table></div>
      {invoice.notes && <p className="whitespace-pre-line text-body-sm text-on-surface-variant">{invoice.notes}</p>}
      {invoice.status === 'paid' && <p className="text-body-sm text-status-success">Paid on {invoice.paidOn} by {PAYMENT_METHOD_LABELS[invoice.paymentMethod] || invoice.paymentMethod}{invoice.paymentReference ? ` (reference ${invoice.paymentReference})` : ''}.</p>}
      {invoice.status === 'void' && <p className="text-body-sm text-on-surface-muted">This invoice was voided and is not payable{invoice.voidReason ? `: ${invoice.voidReason}` : ''}.</p>}
    </article>
  </div>;
}
