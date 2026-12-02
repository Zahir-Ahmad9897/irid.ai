import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileText, Plus, Trash2 } from 'lucide-react';
import { Modal } from './ui.jsx';
import StatusBanner from './StatusBanner.jsx';
import { managementApi } from '../management-api.js';
import { PAYMENT_METHOD_LABELS, formatMoney, invoiceStatus, parseAmountToMinor, parseTaxPercent } from '../lib/invoiceFormat.js';

// FR-BILLING-INVOICE-001: super-admin manual invoicing. Drafts can be edited;
// issuing assigns the invoice number and freezes the content; payments
// received offline are recorded here. Non-payment never suspends access.

const FILTERS = [['', 'All'], ['draft', 'Drafts'], ['issued', 'Issued'], ['overdue', 'Overdue'], ['paid', 'Paid'], ['void', 'Void']];
const today = () => new Date().toISOString().slice(0, 10);
const emptyLine = () => ({ description: '', quantity: '1', amount: '' });
const emptyForm = () => ({ organizationId: '', periodStart: '', periodEnd: '', dueDate: '', taxPercent: '0', notes: '', lineItems: [emptyLine()] });

export const STATUS_STYLES = {
  draft: 'bg-surface-base text-on-surface-muted border-border-subtle',
  issued: 'bg-status-info-bg text-status-info border-status-info-border',
  overdue: 'bg-status-error-bg text-status-error border-status-error-border',
  paid: 'bg-status-success-bg text-status-success border-status-success-border',
  void: 'bg-surface-base text-on-surface-muted border-border-subtle line-through',
};

export function InvoiceStatusBadge({ invoice }) {
  const status = invoiceStatus(invoice);
  return <span className={`inline-flex min-h-[28px] items-center rounded-md border px-sm text-caption font-semibold ${STATUS_STYLES[status.key] || ''}`}>{status.label}</span>;
}

/** Converts the editable form into the API body, or returns a message describing the first problem. */
export function invoiceFormToInput(form) {
  if (!form.organizationId) return { error: 'Select the organization to bill.' };
  const taxRateBp = parseTaxPercent(form.taxPercent);
  if (taxRateBp === null) return { error: 'Tax must be a percentage from 0 to 100 with at most 2 decimals.' };
  const lineItems = [];
  for (const [index, line] of form.lineItems.entries()) {
    const unitAmountMinor = parseAmountToMinor(line.amount);
    const quantity = Number(line.quantity);
    if (!line.description.trim()) return { error: `Line ${index + 1}: enter a description.` };
    if (!Number.isInteger(quantity) || quantity < 1) return { error: `Line ${index + 1}: quantity must be a whole number of at least 1.` };
    if (unitAmountMinor === null) return { error: `Line ${index + 1}: enter the unit price as a number, e.g. 25000 or 25000.50.` };
    lineItems.push({ description: line.description.trim(), quantity, unitAmountMinor });
  }
  return { input: { organizationId: form.organizationId, periodStart: form.periodStart, periodEnd: form.periodEnd, dueDate: form.dueDate,
    currency: 'PKR', taxRateBp, notes: form.notes, lineItems } };
}

export function previewTotal(form) {
  const taxRateBp = parseTaxPercent(form.taxPercent) ?? 0;
  const subtotal = form.lineItems.reduce((sum, line) => sum + (parseAmountToMinor(line.amount) ?? 0) * (Number.parseInt(line.quantity, 10) || 0), 0);
  return subtotal + Math.floor((subtotal * taxRateBp + 5000) / 10000);
}

export default function InvoiceAdministration() {
  const [filter, setFilter] = useState('');
  const [state, setState] = useState({ loading: true, error: '', invoices: [] });
  const [notice, setNotice] = useState('');
  const [organizations, setOrganizations] = useState([]);
  const [editor, setEditor] = useState(null); // { invoiceId?: string }
  const [form, setForm] = useState(emptyForm());
  const [formError, setFormError] = useState('');
  const [action, setAction] = useState(null); // { type: 'issue'|'payment'|'void', invoice }
  const [actionInput, setActionInput] = useState({ paidOn: today(), method: 'bank_transfer', reference: '', reason: '' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setState((current) => ({ ...current, loading: true, error: '' }));
    try {
      const data = await managementApi.listInvoices(filter);
      setState({ loading: false, error: '', invoices: data.invoices || [] });
    } catch (error) {
      setState({ loading: false, error: error.message, invoices: [] });
    }
  }, [filter]);

  useEffect(() => { load(); }, [load]);

  const openEditor = async (invoice = null) => {
    setFormError('');
    setNotice('');
    if (!organizations.length) {
      try { setOrganizations((await managementApi.listOrganizations('', 1, 100)).organizations || []); }
      catch (error) { setFormError(error.message); }
    }
    setForm(invoice ? {
      organizationId: invoice.organizationId, periodStart: invoice.periodStart, periodEnd: invoice.periodEnd, dueDate: invoice.dueDate,
      taxPercent: String(invoice.taxRateBp / 100), notes: invoice.notes || '',
      lineItems: invoice.lineItems.map((line) => ({ description: line.description, quantity: String(line.quantity), amount: (line.unitAmountMinor / 100).toFixed(2) })),
    } : emptyForm());
    setEditor({ invoiceId: invoice?.id });
  };

  const setLine = (index, field, value) => setForm((current) => ({
    ...current, lineItems: current.lineItems.map((line, position) => (position === index ? { ...line, [field]: value } : line)),
  }));

  const saveDraft = async () => {
    const { input, error } = invoiceFormToInput(form);
    if (error) return setFormError(error);
    setBusy(true);
    try {
      if (editor.invoiceId) await managementApi.updateInvoice(editor.invoiceId, input);
      else await managementApi.createInvoice(input);
      setEditor(null);
      setNotice('Draft saved. Issue it when it is ready to send.');
      await load();
    } catch (cause) {
      setFormError(cause.message);
    } finally {
      setBusy(false);
    }
  };

  const openAction = (type, invoice) => {
    setNotice('');
    setActionInput({ paidOn: today(), method: 'bank_transfer', reference: '', reason: '' });
    setAction({ type, invoice });
  };

  const runAction = async () => {
    const { type, invoice } = action;
    setBusy(true);
    try {
      if (type === 'issue') {
        const result = await managementApi.issueInvoice(invoice.id);
        setNotice(`Issued as ${result.invoice.invoiceNumber}. Open it to print or save as PDF for the university.`);
      } else if (type === 'payment') {
        await managementApi.recordInvoicePayment(invoice.id, { paidOn: actionInput.paidOn, method: actionInput.method, reference: actionInput.reference.trim() });
        setNotice(`Payment recorded for ${invoice.invoiceNumber}.`);
      } else {
        await managementApi.voidInvoice(invoice.id, actionInput.reason.trim());
        setNotice(`${invoice.invoiceNumber || 'Draft'} was voided.`);
      }
      setAction(null);
      await load();
    } catch (error) {
      setState((current) => ({ ...current, error: error.message }));
      setAction(null);
    } finally {
      setBusy(false);
    }
  };

  const actionReady = action && (action.type === 'issue'
    || (action.type === 'payment' && actionInput.paidOn && (actionInput.method === 'cash' || actionInput.reference.trim()))
    || (action.type === 'void' && actionInput.reason.trim().length >= 10));

  return <section className="flat-card overflow-hidden" aria-labelledby="invoice-administration-title">
    <div className="flex flex-col gap-md border-b border-border-subtle p-lg sm:flex-row sm:items-end sm:justify-between">
      <div><h2 id="invoice-administration-title" className="text-headline-md text-on-surface">Invoices</h2>
        <p className="mt-xs text-body-sm text-on-surface-muted">Bill universities manually and record payments received by bank transfer, cheque or cash. An unpaid invoice never stops access; suspend an organization yourself if needed.</p></div>
      <button type="button" onClick={() => openEditor()} className="btn-primary inline-flex min-h-[44px] items-center gap-xs rounded-md px-lg"><Plus className="h-4 w-4" aria-hidden="true" />New invoice</button>
    </div>
    <div className="flex flex-wrap gap-xs border-b border-border-subtle px-lg py-sm" role="group" aria-label="Filter invoices by status">
      {FILTERS.map(([key, label]) => <button key={key || 'all'} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}
        className={`min-h-[36px] rounded-md border px-sm text-caption font-semibold ${filter === key ? 'border-primary bg-primary text-white' : 'border-border-subtle text-on-surface-muted'}`}>{label}</button>)}
    </div>
    {state.error && <div className="p-md"><StatusBanner type="error" message={state.error} /></div>}
    {notice && <div className="p-md"><StatusBanner type="success" message={notice} /></div>}
    {state.loading ? <p role="status" className="p-lg text-body-sm text-on-surface-muted">Loading invoices…</p>
      : state.invoices.length === 0 ? <div className="p-xl text-center"><FileText className="mx-auto h-7 w-7 text-on-surface-muted" aria-hidden="true" />
        <h3 className="mt-sm text-label-md text-on-surface">No invoices{filter ? ' with this status' : ' yet'}</h3>
        <p className="mt-xs text-body-sm text-on-surface-muted">Use New invoice to bill a university for a subscription period.</p></div>
      : <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-body-sm"><thead><tr className="border-b border-border-subtle text-label-md text-on-surface-muted">
        <th scope="col" className="px-lg py-sm">Invoice</th><th scope="col" className="px-lg py-sm">Organization</th><th scope="col" className="px-lg py-sm">Period</th>
        <th scope="col" className="px-lg py-sm">Due</th><th scope="col" className="px-lg py-sm text-right">Total</th><th scope="col" className="px-lg py-sm">Status</th><th scope="col" className="px-lg py-sm text-right">Actions</th></tr></thead>
        <tbody>{state.invoices.map((invoice) => <tr key={invoice.id} className="border-b border-border-subtle last:border-0">
          <td className="px-lg py-md font-semibold">{invoice.invoiceNumber || 'Draft'}</td>
          <td className="px-lg py-md">{invoice.organizationName}</td>
          <td className="px-lg py-md text-caption text-on-surface-muted">{invoice.periodStart} – {invoice.periodEnd}</td>
          <td className="px-lg py-md">{invoice.dueDate}</td>
          <td className="px-lg py-md text-right tabular-nums">{formatMoney(invoice.totalMinor, invoice.currency)}</td>
          <td className="px-lg py-md"><InvoiceStatusBadge invoice={invoice} /></td>
          <td className="px-lg py-md"><div className="flex flex-wrap justify-end gap-xs">
            <Link to={`/billing/invoices/${invoice.id}`} className="btn-secondary inline-flex min-h-[40px] items-center rounded-md px-sm">View</Link>
            {invoice.status === 'draft' && <><button type="button" onClick={() => openEditor(invoice)} className="btn-secondary min-h-[40px] rounded-md px-sm">Edit</button>
              <button type="button" onClick={() => openAction('issue', invoice)} className="btn-primary min-h-[40px] rounded-md px-sm">Issue</button></>}
            {invoice.status === 'issued' && <button type="button" onClick={() => openAction('payment', invoice)} className="btn-primary min-h-[40px] rounded-md px-sm">Record payment</button>}
            {['draft', 'issued'].includes(invoice.status) && <button type="button" onClick={() => openAction('void', invoice)} className="min-h-[40px] rounded-md px-sm text-status-error hover:bg-status-error-bg">Void</button>}
          </div></td></tr>)}</tbody></table></div>}

    <Modal open={!!editor} onClose={() => !busy && setEditor(null)} size="lg" title={editor?.invoiceId ? 'Edit draft invoice' : 'New invoice'}
      footer={<>
        <span className="mr-auto text-body-sm text-on-surface-muted">Total {formatMoney(previewTotal(form), 'PKR')}</span>
        <button type="button" onClick={() => setEditor(null)} disabled={busy} className="min-h-[44px] rounded-lg border border-border-subtle px-6 text-body-sm">Cancel</button>
        <button type="button" onClick={saveDraft} disabled={busy} className="btn-primary min-h-[44px] rounded-lg px-6 disabled:opacity-50">{busy ? 'Saving…' : 'Save draft'}</button>
      </>}>
      <div className="space-y-md">
        {formError && <StatusBanner type="error" message={formError} />}
        <div><label htmlFor="invoice-organization" className="mb-xs block text-label-md">Organization</label>
          <select id="invoice-organization" value={form.organizationId} disabled={!!editor?.invoiceId} onChange={(event) => setForm((current) => ({ ...current, organizationId: event.target.value }))} className="input-flat min-h-[44px] w-full rounded-md px-md">
            <option value="">Select an organization</option>
            {organizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}
          </select></div>
        <div className="grid gap-md sm:grid-cols-3">
          {[['periodStart', 'Period start'], ['periodEnd', 'Period end'], ['dueDate', 'Due date']].map(([field, label]) => <div key={field}>
            <label htmlFor={`invoice-${field}`} className="mb-xs block text-label-md">{label}</label>
            <input id={`invoice-${field}`} type="date" value={form[field]} onChange={(event) => setForm((current) => ({ ...current, [field]: event.target.value }))} className="input-flat min-h-[44px] w-full rounded-md px-md" /></div>)}
        </div>
        <fieldset className="space-y-sm"><legend className="text-label-md">Line items (amounts in PKR)</legend>
          {form.lineItems.map((line, index) => <div key={index} className="grid gap-sm sm:grid-cols-[1fr_90px_140px_auto]">
            <input aria-label={`Line ${index + 1} description`} value={line.description} maxLength={200} onChange={(event) => setLine(index, 'description', event.target.value)} placeholder="e.g. SSMS Standard plan, Fall 2026" className="input-flat min-h-[44px] rounded-md px-md" />
            <input aria-label={`Line ${index + 1} quantity`} inputMode="numeric" value={line.quantity} onChange={(event) => setLine(index, 'quantity', event.target.value)} className="input-flat min-h-[44px] rounded-md px-md" />
            <input aria-label={`Line ${index + 1} unit price in PKR`} inputMode="decimal" value={line.amount} onChange={(event) => setLine(index, 'amount', event.target.value)} placeholder="Unit price" className="input-flat min-h-[44px] rounded-md px-md text-right" />
            <button type="button" aria-label={`Remove line ${index + 1}`} disabled={form.lineItems.length === 1} onClick={() => setForm((current) => ({ ...current, lineItems: current.lineItems.filter((_, position) => position !== index) }))} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-on-surface-muted hover:bg-surface-base disabled:opacity-40"><Trash2 className="h-4 w-4" aria-hidden="true" /></button>
          </div>)}
          {form.lineItems.length < 50 && <button type="button" onClick={() => setForm((current) => ({ ...current, lineItems: [...current.lineItems, emptyLine()] }))} className="btn-secondary inline-flex min-h-[40px] items-center gap-xs rounded-md px-sm"><Plus className="h-4 w-4" aria-hidden="true" />Add line</button>}
        </fieldset>
        <div className="grid gap-md sm:grid-cols-[160px_1fr]">
          <div><label htmlFor="invoice-tax" className="mb-xs block text-label-md">Tax (%)</label>
            <input id="invoice-tax" inputMode="decimal" value={form.taxPercent} onChange={(event) => setForm((current) => ({ ...current, taxPercent: event.target.value }))} className="input-flat min-h-[44px] w-full rounded-md px-md" /></div>
          <div><label htmlFor="invoice-notes" className="mb-xs block text-label-md">Notes on the invoice (optional)</label>
            <input id="invoice-notes" maxLength={1000} value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} placeholder="e.g. bank account details for payment" className="input-flat min-h-[44px] w-full rounded-md px-md" /></div>
        </div>
      </div>
    </Modal>

    <Modal open={!!action} onClose={() => !busy && setAction(null)}
      title={action?.type === 'issue' ? 'Issue invoice?' : action?.type === 'payment' ? `Record payment for ${action?.invoice.invoiceNumber}` : 'Void invoice?'}
      footer={<>
        <button type="button" onClick={() => setAction(null)} disabled={busy} className="min-h-[44px] rounded-lg border border-border-subtle px-6 text-body-sm">Cancel</button>
        <button type="button" onClick={runAction} disabled={busy || !actionReady}
          className={`min-h-[44px] rounded-lg px-6 text-body-sm font-semibold text-white disabled:opacity-50 ${action?.type === 'void' ? 'bg-status-error' : 'bg-primary'}`}>
          {busy ? 'Saving…' : action?.type === 'issue' ? 'Issue invoice' : action?.type === 'payment' ? 'Record payment' : 'Void invoice'}</button>
      </>}>
      {action?.type === 'issue' && <p className="text-body-sm text-on-surface-variant">{action.invoice.organizationName} will be billed {formatMoney(action.invoice.totalMinor, action.invoice.currency)}, due {action.invoice.dueDate}. Issuing assigns the invoice number and makes it visible to the university. It can no longer be edited, only voided.</p>}
      {action?.type === 'payment' && <div className="space-y-md">
        <p className="text-body-sm text-on-surface-variant">Amount due: <strong>{formatMoney(action.invoice.totalMinor, action.invoice.currency)}</strong>. Record the payment only after the money has been received.</p>
        <div className="grid gap-md sm:grid-cols-2">
          <div><label htmlFor="payment-date" className="mb-xs block text-label-md">Received on</label>
            <input id="payment-date" type="date" max={today()} value={actionInput.paidOn} onChange={(event) => setActionInput((current) => ({ ...current, paidOn: event.target.value }))} className="input-flat min-h-[44px] w-full rounded-md px-md" /></div>
          <div><label htmlFor="payment-method" className="mb-xs block text-label-md">Method</label>
            <select id="payment-method" value={actionInput.method} onChange={(event) => setActionInput((current) => ({ ...current, method: event.target.value }))} className="input-flat min-h-[44px] w-full rounded-md px-md">
              {Object.entries(PAYMENT_METHOD_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></div>
        </div>
        <div><label htmlFor="payment-reference" className="mb-xs block text-label-md">Reference {actionInput.method === 'cash' ? '(optional)' : '(bank, cheque or transaction number)'}</label>
          <input id="payment-reference" maxLength={120} value={actionInput.reference} onChange={(event) => setActionInput((current) => ({ ...current, reference: event.target.value }))} className="input-flat min-h-[44px] w-full rounded-md px-md" /></div>
      </div>}
      {action?.type === 'void' && <div className="space-y-md">
        <StatusBanner type="warning" message={`${action.invoice.invoiceNumber || 'This draft'} will be kept for the record but marked void. This cannot be undone.`} />
        <div><label htmlFor="void-reason" className="mb-xs block text-label-md">Reason (at least 10 characters)</label>
          <textarea id="void-reason" rows="3" maxLength="500" value={actionInput.reason} onChange={(event) => setActionInput((current) => ({ ...current, reason: event.target.value }))} className="w-full rounded-md p-sm input-flat" /></div>
      </div>}
    </Modal>
  </section>;
}
