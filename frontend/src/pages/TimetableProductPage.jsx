import React, { useEffect, useState } from 'react';
import { Building2, Database, PenLine } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { managementApi } from '../management-api.js';
import ManualTimetableWorkspace from '../components/ManualTimetableWorkspace.jsx';
import TimetableGenerator from '../components/TimetableGenerator.jsx';
import StatusBanner from '../components/StatusBanner.jsx';
import TimetableRulesPanel from '../components/TimetableRulesPanel.jsx';

// Last loaded catalog per user, so returning to this page renders at once while
// a fresh copy loads in the background (in-memory only; cleared on reload).
const catalogCache = new Map();
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

/** Institution teaching day, break and per-semester weekdays (system data). */
function InstitutionDaysStep({ catalog, setCatalog, role, setNotice, setError }) {
  const canEdit = role !== 'department_admin';
  const saveDays = async () => {
    try {
      await managementApi.updateDaySettings(catalog.daySettings);
      setNotice('Institution day settings saved.');
      setCatalog(await managementApi.academicCatalog());
    } catch (cause) { setError(cause.message); }
  };
  const saveSemester = async (semester) => {
    try {
      await managementApi.setSemesterActiveDays(semester.id, semester.activeWeekdays.length, semester.activeWeekdays);
      setNotice(`${semester.name} weekdays saved.`);
    } catch (cause) { setError(cause.message); }
  };
  return <>
    <fieldset className="rounded-md border border-border-subtle p-md">
      <legend className="px-xs text-label-md font-semibold">Teaching day and break</legend>
      <div className="grid gap-md sm:grid-cols-4">
        {[['dayStart', 'Day start', 'time'], ['dayEnd', 'Day end', 'time'], ['breakStart', 'Break start', 'time'], ['breakDurationMinutes', 'Break minutes', 'number']].map(([key, label, type]) => (
          <label key={key} className="space-y-xs text-label-md"><span>{label}</span>
            <input type={type} step={type === 'time' ? 1800 : 30} min={type === 'number' ? 30 : undefined} className="input-flat min-h-[44px] w-full rounded-md px-md"
              value={catalog.daySettings?.[key] || ''} disabled={!canEdit}
              onChange={(event) => setCatalog((current) => ({ ...current, daySettings: { ...current.daySettings, [key]: type === 'number' ? Number(event.target.value) : event.target.value } }))} />
          </label>
        ))}
      </div>
      {canEdit && <button type="button" className="btn-secondary mt-md min-h-[44px] rounded-md px-md" onClick={saveDays}>Save day settings</button>}
    </fieldset>
    <div className="max-h-96 overflow-auto rounded-md border border-border-subtle" tabIndex={0} aria-label="Semester active weekdays">
      <table className="w-full min-w-[680px] text-left text-body-sm">
        <thead className="sticky top-0 bg-surface-elevated"><tr><th scope="col" className="p-sm">Department</th><th scope="col">Semester</th><th scope="col">Active weekdays</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{(catalog.semesters || []).map((semester) => (
          <tr key={semester.id} className="border-t border-border-subtle">
            <td className="p-sm">{catalog.departments.find((department) => department.id === semester.departmentId)?.name}</td>
            <td>Semester {semester.academicLevel}</td>
            <td><div className="flex flex-wrap gap-sm">{WEEKDAYS.map((day, index) => (
              <label key={day} className="flex min-h-[44px] items-center gap-xs">
                <input type="checkbox" checked={(semester.activeWeekdays || []).includes(index + 1)}
                  onChange={(event) => setCatalog((current) => ({ ...current, semesters: current.semesters.map((item) => item.id === semester.id ? { ...item, activeWeekdays: event.target.checked ? [...(item.activeWeekdays || []), index + 1].sort() : item.activeWeekdays.filter((value) => value !== index + 1) } : item) }))} />{day}
              </label>
            ))}</div></td>
            <td><button type="button" className="btn-secondary min-h-[44px] rounded-md px-sm" onClick={() => saveSemester(semester)}>Save</button></td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  </>;
}

export default function TimetableProductPage() {
  const { role, user, accessContext } = useAuth();
  const institutionName = accessContext?.memberships?.[0]?.organizationName || '';
  const canUseSystemData = ['org_admin', 'department_admin'].includes(role);
  const [mode, setMode] = useState(canUseSystemData ? 'system' : 'manual');
  const [catalog, setCatalogState] = useState(() => catalogCache.get(user?.id) || null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [rulesStatus, setRulesStatus] = useState({ blocker: '' });
  const setCatalog = (value) => setCatalogState((current) => {
    const next = typeof value === 'function' ? value(current) : value;
    const filtered = next ? { ...next, semesters: (next.semesters || []).filter((semester) => semester.isActive) } : next;
    if (user?.id) { if (filtered) catalogCache.set(user.id, filtered); else catalogCache.delete(user.id); }
    return filtered;
  });
  useEffect(() => {
    if (mode !== 'system' || !canUseSystemData) return;
    managementApi.academicCatalog().then(setCatalog).catch((cause) => setError(cause.message));
  }, [mode, canUseSystemData]);

  const rulesStep = {
    id: 'rules', title: 'Rules', blocker: rulesStatus.blocker,
    description: 'The rules every generated timetable follows. Start from a preset and change only what differs.',
    content: <TimetableRulesPanel onStatusChange={setRulesStatus} />,
  };
  const daysStep = catalog && {
    id: 'days', title: 'Days & weekdays',
    description: 'Teaching hours, the daily break, and the weekdays each semester attends.',
    content: <InstitutionDaysStep catalog={catalog} setCatalog={setCatalog} role={role} setNotice={setNotice} setError={setError} />,
  };

  return <div className="mx-auto max-w-[1500px] space-y-lg">
    <header className="flex items-start gap-md">
      <div className="grid h-12 w-12 place-items-center rounded-xl bg-primary-soft"><Building2 className="h-6 w-6 text-primary" /></div>
      <div><p className="text-label-sm uppercase tracking-wider text-primary">Standalone scheduling product</p><h1 className="text-display-lg">Auto timetable generator</h1><p className="mt-xs text-body-sm text-on-surface-muted">Work through the steps one at a time; each step can be revisited before you generate.</p></div>
    </header>
    <div className="grid gap-sm sm:grid-cols-2" role="tablist" aria-label="Timetable data source">
      <button type="button" role="tab" aria-selected={mode === 'system'} disabled={!canUseSystemData} onClick={() => setMode('system')} className={`flat-card min-h-[56px] p-md text-left disabled:cursor-not-allowed disabled:opacity-50 ${mode === 'system' ? 'border-primary ring-2 ring-primary/20' : ''}`}><span className="flex items-center gap-sm font-semibold"><Database className="h-5 w-5 text-primary" />Use system data</span><span className="mt-xs block text-caption text-on-surface-muted">Available only to organization and department administrators.</span></button>
      <button type="button" role="tab" aria-selected={mode === 'manual'} onClick={() => setMode('manual')} className={`flat-card min-h-[56px] p-md text-left ${mode === 'manual' ? 'border-primary ring-2 ring-primary/20' : ''}`}><span className="flex items-center gap-sm font-semibold"><PenLine className="h-5 w-5 text-primary" />Use manual data</span><span className="mt-xs block text-caption text-on-surface-muted">Create and customize an independent timetable dataset.</span></button>
    </div>
    {mode === 'manual'
      ? <ManualTimetableWorkspace storageScope={user?.id} leadingSteps={[rulesStep]} />
      : <>
        {error && <StatusBanner type="error" message={error} onDismiss={() => setError('')} />}
        {notice && <StatusBanner type="success" message={notice} onDismiss={() => setNotice('')} />}
        {!catalog && !error
          ? <p role="status" className="flat-card p-lg">Loading institution scheduling data…</p>
          : catalog && <TimetableGenerator catalog={catalog} role={role} storageScope={user?.id} institutionName={institutionName}
            leadingSteps={[rulesStep, daysStep]} onGenerated={() => managementApi.academicCatalog().then(setCatalog)} />}
      </>}
  </div>;
}
