import React, { useCallback, useEffect, useState } from 'react';
import AnnouncementsForm from '../components/AnnouncementsForm.jsx';
import StatusBanner from '../components/StatusBanner.jsx';
import { managementApi } from '../management-api.js';
import LatestItems from '../components/LatestItems.jsx';

function AnnouncementList({ title, items, inbox = false, onRead }) {
  return <section className="flat-card overflow-hidden" aria-labelledby={`${inbox ? 'inbox' : 'sent'}-title`}><header className="border-b border-border-subtle p-lg"><h2 id={`${inbox ? 'inbox' : 'sent'}-title`} className="text-headline-md">{title}</h2></header>{items.length === 0 ? <div className="p-lg text-body-sm text-on-surface-muted">No {inbox ? 'received' : 'sent'} announcements yet.</div> : <LatestItems items={items} noun="announcements" className="border-t border-border-subtle p-md">{visible => <ul className="divide-y divide-border-subtle">{visible.map((item) => <li key={item.id} className={`p-lg ${inbox && !item.readAt ? 'bg-primary-subtle/40' : ''}`}><div className="flex flex-wrap items-start justify-between gap-sm"><p className="max-w-3xl whitespace-pre-wrap text-body-md">{item.message}</p>{inbox && !item.readAt && <button type="button" onClick={() => onRead(item.notificationId)} className="btn-secondary min-h-[40px] shrink-0 rounded-md px-md">Mark read</button>}</div><p className="mt-sm text-caption text-on-surface-muted">{inbox ? `From ${item.senderName}` : `${item.recipientCount} recipient${item.recipientCount === 1 ? '' : 's'}`}{item.departmentName ? ` · ${item.departmentName}` : ''} · {new Date(item.createdAt).toLocaleString()}</p></li>)}</ul>}</LatestItems>}</section>;
}

export default function AnnouncementsPage() {
  const [data, setData] = useState(null); const [error, setError] = useState('');
  const load = useCallback(() => { setError(''); return managementApi.announcements().then(setData).catch((cause) => setError(cause.message)); }, []);
  useEffect(() => { load(); }, [load]);
  const markRead = async (id) => { try { await managementApi.markNotificationRead(id); await load(); } catch (cause) { setError(cause.message); } };
  if (!data && !error) return <p role="status" className="text-body-sm text-on-surface-muted">Loading announcements…</p>;
  const unread = data ? data.inbox.filter((item) => !item.readAt).length : 0;
  // A25: reading comes first; counts sit in the inbox heading; senders compose below.
  return <div className="mx-auto max-w-5xl space-y-lg">
    <header className="ledger-page-header"><div><p className="text-label-sm uppercase tracking-wider text-on-surface-muted">Institution communications</p><h1>Announcements</h1><p>Role-scoped updates for your institution, with a history of what was sent.</p></div></header>
    {error && <StatusBanner type="error" message={error} />}{error && !data && <button type="button" onClick={load} className="btn-secondary min-h-[44px] rounded-md px-md">Retry</button>}
    {data && <>
      <AnnouncementList title={`Inbox · ${unread} unread of ${data.inbox.length}`} items={data.inbox} inbox onRead={markRead} />
      {data.audienceRole && <section aria-labelledby="compose-heading" className="space-y-sm"><h2 id="compose-heading" className="text-headline-md">Send an announcement</h2><AnnouncementsForm audienceRole={data.audienceRole} departments={data.departments} onSent={load} /></section>}
      {data.audienceRole && <AnnouncementList title="Sent" items={data.sent} />}
    </>}
  </div>;
}
