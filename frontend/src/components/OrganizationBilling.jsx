import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Receipt } from 'lucide-react';
import StatusBanner from './StatusBanner.jsx';
import { InvoiceStatusBadge } from './InvoiceAdministration.jsx';
import { managementApi } from '../management-api.js';
import { formatMoney } from '../lib/invoiceFormat.js';

// FR-BILLING-INVOICE-001: read-only invoices for a university's owner or
// organization administrator, with a warning when one is overdue.
export default function OrganizationBilling() {
  const [state, setState] = useState({ loading: true, error: '', invoices: [], overdueCount: 0 });

  useEffect(() => {
    let active = true;
    managementApi.listOrganizationInvoices()
      .then((data) => active && setState({ loading: false, error: '', invoices: data.invoices || [], overdueCount: data.overdueCount || 0 }))
      .catch((error) => active && setState({ loading: false, error: error.message, invoices: [], overdueCount: 0 }));
    return () => { active = false; };
  }, []);

  return <section className="flat-card overflow-hidden" aria-labelledby="organization-billing-title">
    <div className="border-b border-border-subtle p-lg"><h2 id="organization-billing-title" className="text-headline-md text-on-surface">Billing</h2>
      <p className="mt-xs text-body-sm text-on-surface-muted">Invoices from the SSMS platform for your institution. Open an invoice to print it or save it as PDF.</p></div>
    {state.overdueCount > 0 && <div className="p-md"><StatusBanner type="warning" message={`${state.overdueCount === 1 ? 'One invoice is' : `${state.overdueCount} invoices are`} past the due date. Please arrange payment or contact the platform administrator.`} /></div>}
    {state.error && <div className="p-md"><StatusBanner type="error" message={state.error} /></div>}
    {state.loading ? <p role="status" className="p-lg text-body-sm text-on-surface-muted">Loading invoices…</p>
      : state.invoices.length === 0 ? <div className="p-xl text-center"><Receipt className="mx-auto h-7 w-7 text-on-surface-muted" aria-hidden="true" />
        <h3 className="mt-sm text-label-md text-on-surface">No invoices</h3><p className="mt-xs text-body-sm text-on-surface-muted">Invoices appear here once they are issued.</p></div>
      : <ul className="divide-y divide-border-subtle">{state.invoices.map((invoice) => <li key={invoice.id} className="flex flex-col gap-sm px-lg py-md sm:flex-row sm:items-center sm:justify-between">
        <div><p className="text-body-sm font-semibold text-on-surface">{invoice.invoiceNumber}</p>
          <p className="text-caption text-on-surface-muted">{invoice.periodStart} – {invoice.periodEnd} · due {invoice.dueDate}</p></div>
        <div className="flex flex-wrap items-center gap-sm"><span className="tabular-nums text-body-sm">{formatMoney(invoice.totalMinor, invoice.currency)}</span>
          <InvoiceStatusBadge invoice={invoice} />
          <Link to={`/billing/invoices/${invoice.id}`} className="btn-secondary inline-flex min-h-[40px] items-center rounded-md px-sm" aria-label={`Open invoice ${invoice.invoiceNumber}`}>Open</Link></div>
      </li>)}</ul>}
  </section>;
}
