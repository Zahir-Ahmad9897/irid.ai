import React, { useCallback, useEffect, useState } from 'react';
import { Inbox, Megaphone } from 'lucide-react';
import AnnouncementsForm from '../components/AnnouncementsForm.jsx';
import StatusBanner from '../components/StatusBanner.jsx';
import { managementApi } from '../management-api.js';

function AnnouncementList({ title, items, inbox = false, onRead }) {
  return <section className="flat-card overflow-hidden" aria-labelledby={`${inbox ? 'inbox' : 'sent'}-title`}><header className="border-b border-border-subtle p-lg"><h2 id={`${inbox ? 'inbox' : 'sent'}-title`} className="text-headline-md">{title}</h2></header>{items.length === 0 ? <div className="p-lg text-body-sm text-on-surface-muted">No {inbox ? 'received' : 'sent'} announcements yet.</div> : <ul className="divide-y divide-border-subtle">{items.map((item) => <li key={item.id} className={`p-lg ${inbox && !item.readAt ? 'bg-primary-subtle/40' : ''}`}><div className="flex flex-wrap items-start justify-between gap-sm"><p className="max-w-3xl whitespace-pre-wrap text-body-md">{item.message}</p>{inbox && !item.readAt && <button type="button" onClick={() => onRead(item.notificationId)} className="btn-secondary min-h-[40px] shrink-0 rounded-md px-md">Mark read</button>}</div><p className="mt-sm text-caption text-on-surface-muted">{inbox ? `From ${item.senderName}` : `${item.recipientCount} recipient${item.recipientCount === 1 ? '' : 's'}`}{item.departmentName ? ` · ${item.departmentName}` : ''} · {new Date(item.createdAt).toLocaleString()}</p></li>)}</ul>}</section>;
}

export default function AnnouncementsPage() {
  const [data, setData] = useState(null); const [error, setError] = useState('');
  const load = useCallback(() => { setError(''); return managementApi.announcements().then(setData).catch((cause) => setError(cause.message)); }, []);
  useEffect(() => { load(); }, [load]);
  const markRead = async (id) => { try { await managementApi.markNotificationRead(id); await load(); } catch (cause) { setError(cause.message); } };
  if (!data && !error) return <p role="status" className="text-body-sm text-on-surface-muted">Loading announcements…</p>;
  return <div className="mx-auto max-w-5xl space-y-lg"><header className="flex items-start gap-md"><div className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-primary-subtle"><Megaphone className="h-5 w-5 text-primary" aria-hidden="true" /></div><div><h1 className="text-headline-lg">Announcements</h1><p className="mt-xs text-body-sm text-on-surface-muted">Role-scoped operational messages with explicit recipients and auditable delivery.</p></div></header>{error && <StatusBanner type="error" message={error} />}{error && !data && <button type="button" onClick={load} className="btn-secondary min-h-[44px] rounded-md px-md">Retry</button>}{data && <>{data.audienceRole && <AnnouncementsForm audienceRole={data.audienceRole} departments={data.departments} onSent={load} />}<div className="flex items-center gap-sm"><Inbox className="h-5 w-5 text-secondary" aria-hidden="true" /><h2 className="text-headline-md">Message history</h2></div><AnnouncementList title="Inbox" items={data.inbox} inbox onRead={markRead} />{data.audienceRole && <AnnouncementList title="Sent" items={data.sent} />}</>}</div>;
}
