import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, ChevronDown, Circle, Clock3, Plus, Save, Sparkles, Trash2 } from 'lucide-react';
import StatusBanner from './StatusBanner.jsx';
import TimetableGenerator from './TimetableGenerator.jsx';
import { managementApi } from '../management-api.js';

const DAYS = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
// FR-TIMETABLE-002: the workspace is a per-account draft. Edits are mirrored to
// this browser immediately and saved to the account automatically, so a
// refresh, tab close, or inactivity logout never loses entered data.
const DRAFT_KEY_PREFIX = 'irid.timetable-workspace-draft.v1';
const AUTOSAVE_DELAY_MS = 1500;
const RETRY_DELAY_MS = 10000;
const emptyWorkspace = () => ({ institutionName: '', departments: [], semesters: [], sections: [], courses: [], teachers: [], assignments: [], rooms: [], daySettings: { dayStart: '08:00', dayEnd: '17:00', breakStart: '13:00', breakDurationMinutes: 60 } });
const COLLECTIONS = ['departments', 'semesters', 'sections', 'courses', 'teachers', 'assignments', 'rooms'];
const normalizeWorkspace = (value) => {
  const base = emptyWorkspace();
  const source = value && typeof value === 'object' ? value : {};
  const normalized = { ...base, ...source, daySettings: { ...base.daySettings, ...(source.daySettings || {}) }, institutionName: typeof source.institutionName === 'string' ? source.institutionName : '' };
  COLLECTIONS.forEach((key) => { if (!Array.isArray(normalized[key])) normalized[key] = []; });
  return normalized;
};
const serialize = (workspace) => JSON.stringify(workspace);
const isoOrNull = (value) => (value ? new Date(value).toISOString() : null);
const readDraft = (key) => { try { return key ? JSON.parse(window.localStorage.getItem(key) || 'null') : null; } catch { return null; } };
const writeDraft = (key, value) => { try { if (key) window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* Storage can be disabled; the server autosave still runs. */ } };
const clearDraft = (key) => { try { if (key) window.localStorage.removeItem(key); } catch { /* Storage can be disabled. */ } };
const clockTime = (timestamp) => new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const id = () => crypto.randomUUID();
const input = 'input-flat min-h-[40px] w-full rounded-md px-sm text-body-sm';
const numberName = (value) => `Semester ${value}`;

function Collection({ title, help, children, open, onToggle, ready, locked = false }) {
  const anchor = `manual-${title.toLowerCase().replace(/\s*\(.*/, '').replace(/[^a-z]+/g, '-')}`;
  return <section id={anchor} className={`scroll-mt-24 overflow-hidden rounded-xl border bg-surface-elevated transition-colors ${open ? 'border-primary/50' : 'border-border-subtle'}`}><button type="button" aria-expanded={open} aria-controls={`${anchor}-content`} onClick={onToggle} disabled={locked} className="flex min-h-[68px] w-full items-center gap-sm px-md text-left hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-60"><span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${ready ? 'bg-status-success-bg text-status-success' : 'bg-primary-soft text-primary'}`}>{ready ? <CheckCircle2 className="h-5 w-5" aria-hidden="true" /> : <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />}</span><span><span className="block font-semibold">{title}</span><span className="mt-0.5 block text-caption font-normal text-on-surface-muted">{locked ? 'Complete the previous step to unlock' : help}</span></span><span className="ml-auto hidden rounded-full bg-surface-base px-sm py-xs text-caption font-medium text-on-surface-muted sm:block">{ready ? 'Ready' : locked ? 'Locked' : open ? 'Close' : 'Open'}</span></button>{open && !locked && <div id={`${anchor}-content`} className="max-h-[34rem] space-y-sm overflow-y-auto border-t border-border-subtle bg-surface-base/50 p-md">{children}</div>}</section>;
}
function DeleteButton({ label, onClick }) { return <button type="button" onClick={onClick} aria-label={`Delete ${label}`} className="grid min-h-[40px] min-w-[40px] place-items-center rounded-md text-status-error hover:bg-status-error-bg"><Trash2 className="h-4 w-4" aria-hidden="true" /></button>; }
function AddButton({ label, onClick }) { return <button type="button" onClick={onClick} className="btn-secondary inline-flex min-h-[40px] items-center gap-xs rounded-md px-md"><Plus className="h-4 w-4" aria-hidden="true" />Add {label}</button>; }

export function workspaceCatalog(workspace) {
  const activeSemesters = workspace.semesters.filter((item) => item.active !== false);
  const assignedCourseIds = new Set(workspace.assignments.map((item) => item.courseId));
  const courseRows = [
    ...workspace.courses.filter((course) => !assignedCourseIds.has(course.id)).map((course) => ({ course, assignment: null, semester: null })),
    ...workspace.assignments.map((assignment) => ({ assignment, course: workspace.courses.find((item) => item.id === assignment.courseId), semester: workspace.semesters.find((item) => item.id === assignment.semesterId) })).filter((item) => item.course && item.semester),
  ];
  return {
    institutionName: workspace.institutionName || '',
    departments: workspace.departments.map((item) => ({ ...item, createdAt: item.id })),
    semesters: activeSemesters.map((item) => ({ id: item.id, departmentId: item.departmentId, name: numberName(item.number), academicLevel: Number(item.number), isActive: true, activeDays: item.activeWeekdays.length, activeWeekdays: item.activeWeekdays })),
    courses: courseRows.map(({ course, assignment, semester }) => ({ id: assignment?.id || course.id, sourceCourseId: course.id, code: course.code, title: course.name, departmentId: semester?.departmentId || course.departmentId, ownerDepartmentId: course.departmentId, academicLevel: Number(semester?.number || course.semesterNumber), creditHours: Number(course.sessionHours) * Number(course.sessionsPerWeek), sessionHours: Number(course.sessionHours), sessionsPerWeek: Number(course.sessionsPerWeek), deliveryType: course.type, sectionIds: assignment?.sectionId ? [assignment.sectionId] : undefined })),
    teachers: workspace.teachers.map((teacher) => ({ ...teacher, approvedCourseIds: workspace.assignments.filter((assignment) => assignment.teacherId === teacher.id).flatMap((assignment) => [assignment.id, assignment.courseId]) })),
    teacherCourseAssignments: workspace.assignments.map((item) => ({ ...item, teacherId: item.teacherId, courseId: item.id, semesterId: item.semesterId })),
    rooms: workspace.rooms.map((room) => ({ ...room, roomType: room.type, allowedDepartmentIds: room.borrowable ? workspace.departments.filter((department) => department.id !== room.departmentId).map((department) => department.id) : [] })),
    sections: workspace.sections.map((section) => { const semester = workspace.semesters.find((item) => item.id === section.semesterId); return { id: section.id, code: section.code, semesterId: section.semesterId, departmentId: semester?.departmentId, studentCount: Number(section.studentCount), implicit: false }; }), courseSectionAssignments: [], timetable: [], daySettings: workspace.daySettings,
  };
}

export default function ManualTimetableWorkspace({ storageScope }) {
  const [workspace, setWorkspace] = useState(emptyWorkspace);
  const [savedWorkspace, setSavedWorkspace] = useState(emptyWorkspace);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [openPanel, setOpenPanel] = useState('departments');
  const [load, setLoad] = useState({ loading: true, error: '', attempt: 0 });
  const [save, setSave] = useState({ pending: false, error: '', savedAt: null, conflict: null, notice: '' });
  const [readiness, setReadiness] = useState(null);
  const draftKey = storageScope ? `${DRAFT_KEY_PREFIX}:${storageScope}` : null;
  const latestRef = useRef({ workspace, savedWorkspace, updatedAt, conflict: null });
  const savingRef = useRef(false);
  const queuedRef = useRef(false);
  const autosaveTimer = useRef(null);
  const retryTimer = useRef(null);
  const isDirty = serialize(workspace) !== serialize(savedWorkspace);
  latestRef.current = { workspace, savedWorkspace, updatedAt, conflict: save.conflict, dirty: isDirty };

  useEffect(() => {
    let active = true;
    setLoad((current) => ({ ...current, loading: true, error: '' }));
    managementApi.timetableWorkspace().then((data) => {
      if (!active) return;
      const server = normalizeWorkspace(data.workspace);
      const serverUpdatedAt = data.updatedAt || null;
      setReadiness(data.validation || null);
      const draft = readDraft(draftKey);
      const draftIsCurrent = Boolean(draft?.workspace) && isoOrNull(draft.baseUpdatedAt) === isoOrNull(serverUpdatedAt);
      if (draftIsCurrent && serialize(normalizeWorkspace(draft.workspace)) !== serialize(server)) {
        setWorkspace(normalizeWorkspace(draft.workspace));
        setSave((current) => ({ ...current, notice: 'Restored unsaved changes from this browser. They will be saved to your account automatically.' }));
      } else {
        if (draft && !draftIsCurrent) clearDraft(draftKey);
        setWorkspace(server);
      }
      setSavedWorkspace(server);
      setUpdatedAt(serverUpdatedAt);
      setLoad({ loading: false, error: '', attempt: 0 });
    }).catch((error) => { if (active) setLoad((current) => ({ ...current, loading: false, error: error.message })); });
    return () => { active = false; };
  }, [draftKey, load.attempt]);

  const persist = async ({ overwrite = false } = {}) => {
    if (savingRef.current) { queuedRef.current = true; return; }
    const { workspace: current, updatedAt: base, conflict } = latestRef.current;
    savingRef.current = true;
    setSave((state) => ({ ...state, pending: true, error: '' }));
    try {
      const result = await managementApi.saveTimetableWorkspace(current, overwrite ? (conflict?.updatedAt ?? null) : base);
      setSavedWorkspace(current);
      setUpdatedAt(result.updatedAt);
      setReadiness(result.validation || null);
      setSave({ pending: false, error: '', savedAt: Date.now(), conflict: null, notice: '' });
      if (serialize(current) === serialize(latestRef.current.workspace)) clearDraft(draftKey);
    } catch (error) {
      if (error.status === 409 && error.data?.workspace) {
        setSave((state) => ({ ...state, pending: false, error: '', conflict: { workspace: normalizeWorkspace(error.data.workspace), updatedAt: error.data.updatedAt || null } }));
      } else {
        setSave((state) => ({ ...state, pending: false, error: `${error.message} Your changes are kept in this browser and will be retried automatically.` }));
        clearTimeout(retryTimer.current);
        retryTimer.current = setTimeout(() => { if (latestRef.current.dirty && !latestRef.current.conflict) persist(); }, RETRY_DELAY_MS);
      }
    } finally {
      savingRef.current = false;
      if (queuedRef.current) { queuedRef.current = false; if (latestRef.current.dirty && !latestRef.current.conflict) persist(); }
    }
  };

  useEffect(() => {
    if (load.loading || load.error) return undefined;
    if (!isDirty) { clearDraft(draftKey); return undefined; }
    writeDraft(draftKey, { workspace, baseUpdatedAt: updatedAt, savedAt: Date.now() });
    if (save.conflict) return undefined;
    clearTimeout(autosaveTimer.current);
    autosaveTimer.current = setTimeout(() => persist(), AUTOSAVE_DELAY_MS);
    return () => clearTimeout(autosaveTimer.current);
  }, [workspace, savedWorkspace, updatedAt, load.loading, load.error, save.conflict, draftKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const guard = (event) => { if (latestRef.current.dirty || savingRef.current) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', guard);
    return () => { window.removeEventListener('beforeunload', guard); clearTimeout(autosaveTimer.current); clearTimeout(retryTimer.current); };
  }, []);

  const acceptLatestCopy = () => {
    const { conflict } = latestRef.current;
    if (!conflict) return;
    setWorkspace(conflict.workspace);
    setSavedWorkspace(conflict.workspace);
    setUpdatedAt(conflict.updatedAt);
    clearDraft(draftKey);
    setSave({ pending: false, error: '', savedAt: Date.now(), conflict: null, notice: 'Loaded the latest saved copy of your workspace.' });
  };
  const keepMyChanges = () => persist({ overwrite: true });

  const patch = (kind, itemId, values) => setWorkspace((current) => ({ ...current, [kind]: current[kind].map((item) => item.id === itemId ? { ...item, ...values } : item) }));
  const remove = (kind, itemId) => setWorkspace((current) => {
    const next = { ...current, [kind]: current[kind].filter((item) => item.id !== itemId) };
    if (kind === 'departments') {
      const semesters = current.semesters.filter((x) => x.departmentId !== itemId);
      const semesterIds = new Set(semesters.map((item) => item.id));
      Object.assign(next, { semesters, sections: current.sections.filter((x) => semesterIds.has(x.semesterId)), courses: current.courses.filter((x) => x.departmentId !== itemId), teachers: current.teachers.filter((x) => x.departmentId !== itemId), rooms: current.rooms.filter((x) => x.departmentId !== itemId) });
    }
    if (kind === 'semesters') next.sections = current.sections.filter((item) => item.semesterId !== itemId);
    const teacherIds = new Set(next.teachers.map((x) => x.id)); const courseIds = new Set(next.courses.map((x) => x.id)); const semesterIds = new Set(next.semesters.map((x) => x.id));
    const sectionIds = new Set(next.sections.map((x) => x.id));
    next.assignments = current.assignments.filter((x) => teacherIds.has(x.teacherId) && courseIds.has(x.courseId) && semesterIds.has(x.semesterId) && (!x.sectionId || sectionIds.has(x.sectionId)));
    return next;
  });
  const catalog = useMemo(() => workspaceCatalog(workspace), [workspace]);
  const setupSteps = useMemo(() => [
    { label: 'Departments', count: workspace.departments.length, ready: workspace.departments.length > 0 && workspace.departments.every((item) => item.code.trim() && item.name.trim()) },
    { label: 'Active semesters', count: workspace.semesters.length, ready: workspace.semesters.length > 0 && workspace.semesters.every((item) => item.departmentId && item.activeWeekdays.length) },
    { label: 'Sections', count: workspace.sections.length, ready: workspace.sections.length > 0 && workspace.sections.every((item) => item.semesterId && item.code.trim() && Number(item.studentCount) > 0) },
    { label: 'Courses', count: workspace.courses.length, ready: workspace.courses.length > 0 && workspace.courses.every((item) => item.departmentId && item.code.trim() && item.name.trim()) },
    { label: 'Teachers', count: workspace.teachers.length, ready: workspace.teachers.length > 0 && workspace.teachers.every((item) => item.departmentId && item.name.trim()) },
    { label: 'Assignments', count: workspace.assignments.length, ready: workspace.assignments.length > 0 && workspace.assignments.every((item) => item.teacherId && item.courseId && item.semesterId) },
    { label: 'Rooms / labs', count: workspace.rooms.length, ready: workspace.rooms.length > 0 && workspace.rooms.every((item) => item.departmentId && item.code.trim() && item.name.trim() && Number(item.capacity) > 0) },
  ], [workspace]);
  if (load.loading) return <p role="status" aria-busy="true">Loading timetable workspace…</p>;
  if (load.error) return <section className="flat-card space-y-md p-lg" aria-labelledby="manual-workspace-load-error"><h2 id="manual-workspace-load-error" className="text-headline-md">Your workspace could not be loaded</h2><StatusBanner type="error" message={load.error} /><p className="text-body-sm text-on-surface-muted">Editing is paused so an empty page cannot overwrite your saved work. Retry once the connection is back.</p><button type="button" onClick={() => setLoad((current) => ({ ...current, attempt: current.attempt + 1 }))} className="btn-primary min-h-[44px] rounded-md px-lg">Retry loading</button></section>;
  const departments = workspace.departments;
  const readyCount = setupSteps.filter((step)=>step.ready).length;
  const anchors = ['departments','active-semesters','sections','courses','teachers','teacher-course-assignments','rooms-and-labs'];
  const nextStepIndex = setupSteps.findIndex((step) => !step.ready);
  const recommendedIndex = nextStepIndex === -1 ? setupSteps.length - 1 : nextStepIndex;
  const openStep = (index) => { setOpenPanel(anchors[index]); requestAnimationFrame(() => document.getElementById(`manual-${anchors[index]}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })); };
  const panelProps = (index) => ({ open: openPanel === anchors[index], onToggle: () => setOpenPanel((current) => current === anchors[index] ? '' : anchors[index]), ready: setupSteps[index].ready, locked: index > 0 && !setupSteps[index - 1].ready });
  const hasRecords = COLLECTIONS.some((key) => workspace[key].length > 0);
  const saveSummary = save.conflict ? 'Save paused — resolve the conflict below.'
    : save.pending ? 'Saving to your account…'
      : save.error ? 'Not saved yet — kept in this browser.'
        : isDirty ? 'Unsaved changes — saving automatically.'
          : save.savedAt ? `All changes saved at ${clockTime(save.savedAt)}.`
            : updatedAt ? `All changes saved (last saved ${clockTime(updatedAt)}).` : 'All changes saved.';
  return <div className="space-y-lg">
    <section className="overflow-hidden rounded-2xl border border-border-subtle bg-surface-elevated shadow-sm" aria-labelledby="manual-setup-progress"><div className="grid gap-lg p-lg lg:grid-cols-[1fr_20rem]"><div><div className="inline-flex items-center gap-xs rounded-full bg-primary-soft px-sm py-xs text-caption font-semibold text-primary"><Sparkles className="h-4 w-4" aria-hidden="true" />Guided manual workspace</div><h2 id="manual-setup-progress" className="mt-md text-2xl font-bold">Let’s build your first timetable</h2><p className="mt-sm max-w-3xl text-body-sm text-on-surface-muted">Add the essentials in seven short steps. We’ll unlock each step when its required information is ready.</p><div className="mt-lg flex flex-wrap items-center gap-md"><button type="button" onClick={() => openStep(recommendedIndex)} className="btn-primary inline-flex min-h-[44px] items-center gap-sm rounded-md px-lg">{readyCount === setupSteps.length ? 'Review setup' : `Continue: ${setupSteps[recommendedIndex].label}`}<ArrowRight className="h-4 w-4" aria-hidden="true" /></button><span className="inline-flex items-center gap-xs text-caption text-on-surface-muted"><Clock3 className="h-4 w-4" aria-hidden="true" />Changes save to your account automatically, so you can refresh, sign out, and continue later</span></div></div><div className="rounded-xl border border-border-subtle bg-surface-base p-md"><div className="flex items-end justify-between"><div><p className="text-label-md">Generation readiness</p><p className="mt-xs text-3xl font-bold text-primary">{Math.round((readyCount/setupSteps.length)*100)}%</p></div><span className="text-caption font-semibold text-on-surface-muted">{readyCount}/{setupSteps.length}</span></div><div className="mt-md h-2 overflow-hidden rounded-full bg-border-subtle" role="progressbar" aria-label="Timetable setup progress" aria-valuemin="0" aria-valuemax={setupSteps.length} aria-valuenow={readyCount}><div className="h-full rounded-full bg-status-success transition-all" style={{width:`${Math.round((readyCount/setupSteps.length)*100)}%`}}/></div><p className="mt-sm text-caption text-on-surface-muted">{readyCount === setupSteps.length ? 'All resource groups are ready for review.' : `${setupSteps.length-readyCount} resource groups remaining.`}</p></div></div><ol className="grid border-t border-border-subtle sm:grid-cols-2 lg:grid-cols-4">{setupSteps.map((step,index)=>{const locked=index>0&&!setupSteps[index-1].ready;return <li key={step.label} className="border-b border-border-subtle p-sm sm:border-r"><button type="button" disabled={locked} onClick={()=>openStep(index)} className="flex min-h-[52px] w-full items-center gap-sm rounded-md px-sm text-left hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50">{step.ready?<CheckCircle2 className="h-5 w-5 shrink-0 text-status-success" aria-hidden="true"/>:<Circle className="h-5 w-5 shrink-0 text-on-surface-muted" aria-hidden="true"/>}<span><span className="block text-caption text-on-surface-muted">Step {index+1}{locked?' · Locked':''}</span><span className="block text-label-md">{step.label} · {step.count}</span></span></button></li>})}</ol></section>
    <section className="flat-card space-y-md p-lg"><div className="sticky top-16 z-20 -mx-lg -mt-lg flex flex-wrap items-center justify-between gap-md border-b border-border-subtle bg-surface-elevated/95 p-md backdrop-blur"><div><h2 className="text-headline-md">Manual scheduling data</h2><p role="status" aria-live="polite" className={`mt-xs text-body-sm ${save.error || save.conflict ? 'font-semibold text-status-error' : 'text-on-surface-muted'}`}>{saveSummary}</p></div><button type="button" onClick={() => persist()} disabled={save.pending || !isDirty || Boolean(save.conflict)} className="btn-primary inline-flex min-h-[44px] items-center gap-sm rounded-md px-lg disabled:cursor-not-allowed disabled:opacity-60"><Save className="h-4 w-4" aria-hidden="true" />{save.pending ? 'Saving…' : isDirty ? 'Save now' : 'Saved'}</button></div>
      {save.error && <StatusBanner type="error" message={save.error} onDismiss={() => setSave((state) => ({ ...state, error: '' }))} />}
      {save.notice && <StatusBanner type="success" message={save.notice} onDismiss={() => setSave((state) => ({ ...state, notice: '' }))} />}
      {save.conflict && <section role="alert" className="space-y-sm rounded-md border border-status-warning-border bg-status-warning-bg p-md" aria-labelledby="workspace-conflict-title"><h3 id="workspace-conflict-title" className="font-semibold">This workspace was changed elsewhere</h3><p className="text-body-sm">Another tab or device saved a newer copy{save.conflict.updatedAt ? ` at ${clockTime(save.conflict.updatedAt)}` : ''}. Choose which version to keep. Your current edits stay in this browser until you decide.</p><div className="flex flex-wrap gap-sm"><button type="button" onClick={acceptLatestCopy} className="btn-primary min-h-[40px] rounded-md px-md">Use the latest saved copy</button><button type="button" onClick={keepMyChanges} disabled={save.pending} className="btn-secondary min-h-[40px] rounded-md px-md">Keep my changes and overwrite</button></div></section>}
      {readiness && hasRecords && !isDirty && <div role="status" className="rounded-md border border-status-info-border bg-status-info-bg px-md py-sm text-body-sm text-status-info"><span className="font-semibold">Before generating: </span>{readiness}</div>}
      <Collection title={`Departments (${departments.length})`} help="Start with the department name and short code" {...panelProps(0)}>
        {departments.map((item) => <div key={item.id} className="grid gap-sm rounded-md border border-border-subtle p-sm sm:grid-cols-[1fr_1fr_auto]"><input aria-label="Department code" className={input} value={item.code} onChange={(e) => patch('departments',item.id,{code:e.target.value.toUpperCase()})} placeholder="CSE" /><input aria-label="Department name" className={input} value={item.name} onChange={(e) => patch('departments',item.id,{name:e.target.value})} placeholder="Computer Science" /><DeleteButton label={item.name || 'department'} onClick={() => remove('departments',item.id)} /></div>)}
        <AddButton label="department" onClick={() => setWorkspace((x) => ({ ...x, departments: [...x.departments,{id:id(),code:'',name:''}] }))} />
      </Collection>
      <Collection title={`Active semesters (${workspace.semesters.length})`} help="Choose semester numbers and teaching weekdays" {...panelProps(1)}>
        {workspace.semesters.map((item) => <div key={item.id} className="space-y-sm rounded-md border border-border-subtle p-sm"><div className="grid gap-sm sm:grid-cols-[1fr_10rem_auto]"><select aria-label="Semester department" className={input} value={item.departmentId} onChange={(e) => patch('semesters',item.id,{departmentId:e.target.value})}><option value="">Department…</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.code} — {d.name}</option>)}</select><select aria-label="Semester number" className={input} value={item.number} onChange={(e) => patch('semesters',item.id,{number:Number(e.target.value)})}>{Array.from({length:14},(_,i)=>i+1).map((n)=><option key={n} value={n}>Semester {n}</option>)}</select><DeleteButton label="semester" onClick={() => remove('semesters',item.id)} /></div><fieldset className="flex flex-wrap gap-md"><legend className="text-caption font-semibold">Active weekdays</legend>{DAYS.map((day,index)=><label key={day} className="flex items-center gap-xs text-body-sm"><input type="checkbox" checked={item.activeWeekdays.includes(index+1)} onChange={(e)=>patch('semesters',item.id,{activeWeekdays:e.target.checked?[...item.activeWeekdays,index+1].sort():item.activeWeekdays.filter((x)=>x!==index+1)})}/>{day}</label>)}</fieldset></div>)}
        <AddButton label="semester" onClick={() => setWorkspace((x) => ({ ...x, semesters: [...x.semesters,{id:id(),departmentId:departments[0]?.id||'',number:1,active:true,activeWeekdays:[1,2,3,4,5]}] }))} />
      </Collection>
      <Collection title={`Sections (${workspace.sections.length})`} help="Add class sections and expected student counts" {...panelProps(2)}>
        {workspace.sections.map((item) => <div key={item.id} className="grid gap-sm rounded-md border border-border-subtle p-sm sm:grid-cols-[1fr_9rem_9rem_auto]"><select aria-label="Section semester" className={input} value={item.semesterId} onChange={(event)=>patch('sections',item.id,{semesterId:event.target.value})}><option value="">Semester…</option>{workspace.semesters.map((semester)=><option key={semester.id} value={semester.id}>{departments.find((department)=>department.id===semester.departmentId)?.code} · Semester {semester.number}</option>)}</select><input aria-label="Section code" className={input} value={item.code} onChange={(event)=>patch('sections',item.id,{code:event.target.value.toUpperCase()})} placeholder="A"/><input aria-label="Section student count" type="number" min="1" className={input} value={item.studentCount} onChange={(event)=>patch('sections',item.id,{studentCount:Number(event.target.value)})}/><DeleteButton label={`section ${item.code}`} onClick={()=>remove('sections',item.id)}/></div>)}
        <AddButton label="section" onClick={()=>setWorkspace((current)=>({...current,sections:[...current.sections,{id:id(),semesterId:current.semesters[0]?.id||'',code:'A',studentCount:40}]}))}/>
      </Collection>
      <Collection title={`Courses (${workspace.courses.length})`} help="Define course duration and weekly frequency" {...panelProps(3)}>
        {workspace.courses.map((item) => <div key={item.id} className="grid gap-sm rounded-md border border-border-subtle p-sm sm:grid-cols-2 lg:grid-cols-[1fr_8rem_1fr_7rem_8rem_8rem_auto]"><select aria-label="Course department" className={input} value={item.departmentId} onChange={(e)=>patch('courses',item.id,{departmentId:e.target.value})}>{departments.map((d)=><option key={d.id} value={d.id}>{d.code}</option>)}</select><input aria-label="Course code" className={input} value={item.code} onChange={(e)=>patch('courses',item.id,{code:e.target.value.toUpperCase()})} placeholder="CS-101"/><input aria-label="Course name" className={input} value={item.name} onChange={(e)=>patch('courses',item.id,{name:e.target.value})} placeholder="Course name"/><select aria-label="Course semester" className={input} value={item.semesterNumber} onChange={(e)=>patch('courses',item.id,{semesterNumber:Number(e.target.value)})}>{Array.from({length:14},(_,i)=>i+1).map((n)=><option key={n} value={n}>Sem {n}</option>)}</select><select aria-label="Session hours" className={input} value={item.sessionHours} onChange={(e)=>patch('courses',item.id,{sessionHours:Number(e.target.value)})}>{[0.5,1,1.5,2,2.5,3].map((n)=><option key={n}>{n}</option>)}</select><select aria-label="Sessions per week" className={input} value={item.sessionsPerWeek} onChange={(e)=>patch('courses',item.id,{sessionsPerWeek:Number(e.target.value)})}>{[1,2,3,4,5,6,7].map((n)=><option key={n}>{n} / week</option>)}</select><div className="flex"><select aria-label="Course type" className={input} value={item.type} onChange={(e)=>patch('courses',item.id,e.target.value==='lab'?{type:'lab',sessionHours:3,sessionsPerWeek:1}:{type:'lecture'})}><option value="lecture">Lecture</option><option value="lab">Lab</option></select><DeleteButton label={item.name||'course'} onClick={()=>remove('courses',item.id)}/></div></div>)}
        <AddButton label="course" onClick={() => setWorkspace((x)=>({...x,courses:[...x.courses,{id:id(),departmentId:departments[0]?.id||'',code:'',name:'',semesterNumber:1,sessionHours:1.5,sessionsPerWeek:2,type:'lecture'}]}))}/>
      </Collection>
      <Collection title={`Teachers (${workspace.teachers.length})`} help="Add available teachers and department scope" {...panelProps(4)}>
        {workspace.teachers.map((item)=><div key={item.id} className="space-y-sm rounded-md border border-border-subtle p-sm"><div className="grid gap-sm sm:grid-cols-[1fr_1fr_13rem_auto]"><input aria-label="Teacher name" className={input} value={item.name} onChange={(e)=>patch('teachers',item.id,{name:e.target.value})} placeholder="Teacher name"/><select aria-label="Teacher department" className={input} value={item.departmentId} onChange={(e)=>patch('teachers',item.id,{departmentId:e.target.value})}>{departments.map((d)=><option key={d.id} value={d.id}>{d.code} — {d.name}</option>)}</select><select aria-label="Teacher type" className={input} value={item.schedulingType} onChange={(e)=>patch('teachers',item.id,{schedulingType:e.target.value})}><option value="primary">Primary only</option><option value="secondary-capable">Secondary-capable</option></select><DeleteButton label={item.name||'teacher'} onClick={()=>remove('teachers',item.id)}/></div><fieldset><legend className="text-caption font-semibold">Preferred teaching time</legend><div className="mt-xs grid gap-sm sm:grid-cols-3"><input aria-label={`Preferred start for ${item.name || 'teacher'}`} type="time" step="1800" min={workspace.daySettings.dayStart} max={workspace.daySettings.dayEnd} className={input} value={item.preferredStart || ''} onChange={(event)=>patch('teachers',item.id,{preferredStart:event.target.value})}/><input aria-label={`Preferred end for ${item.name || 'teacher'}`} type="time" step="1800" min={workspace.daySettings.dayStart} max={workspace.daySettings.dayEnd} className={input} value={item.preferredEnd || ''} onChange={(event)=>patch('teachers',item.id,{preferredEnd:event.target.value})}/><select aria-label={`Preference priority for ${item.name || 'teacher'}`} className={input} value={item.preferencePriority || 'low'} onChange={(event)=>patch('teachers',item.id,{preferencePriority:event.target.value})}><option value="low">Low priority</option><option value="medium">Medium priority</option><option value="high">High priority</option><option value="maximum">Maximum priority</option></select></div>{Boolean(item.preferredStart) !== Boolean(item.preferredEnd) && <p className="mt-xs text-caption text-status-error">Enter both a preferred start and end, or clear both.</p>}</fieldset></div>)}
        <AddButton label="teacher" onClick={()=>setWorkspace((x)=>({...x,teachers:[...x.teachers,{id:id(),name:'',departmentId:departments[0]?.id||'',schedulingType:'primary',preferredStart:'',preferredEnd:'',preferencePriority:'low'}]}))}/>
      </Collection>
      <Collection title={`Teacher-course assignments (${workspace.assignments.length})`} help="Connect teachers, courses, semesters, and sections" {...panelProps(5)}>
        {workspace.assignments.map((item)=>{const teacher=workspace.teachers.find((value)=>value.id===item.teacherId);const semester=workspace.semesters.find((value)=>value.id===item.semesterId);const targetDepartmentId=semester?.departmentId;const teacherIsVisiting=teacher?.departmentId!==targetDepartmentId;const allowed=workspace.courses.filter((course)=>item.role==='primary'?(course.departmentId===targetDepartmentId&&teacher?.departmentId===targetDepartmentId&&Number(course.semesterNumber)===Number(semester?.number)):((!teacherIsVisiting||teacher?.schedulingType==='secondary-capable')&&(teacherIsVisiting||course.departmentId!==targetDepartmentId)));const sections=workspace.sections.filter((section)=>section.semesterId===item.semesterId);const course=workspace.courses.find((value)=>value.id===item.courseId);const reason=item.role==='secondary'?(teacherIsVisiting&&course?.departmentId!==targetDepartmentId?'Visiting teacher + offered course':teacherIsVisiting?'Visiting teacher':'Course offered from another department'):'Home teacher + home course';return <div key={item.id} className="space-y-xs rounded-md border border-border-subtle p-sm"><div className="grid gap-sm sm:grid-cols-2 lg:grid-cols-[1fr_1fr_9rem_1fr_9rem_auto]"><select aria-label="Assigned teacher" className={input} value={item.teacherId} onChange={(event)=>patch('assignments',item.id,{teacherId:event.target.value,courseId:''})}>{workspace.teachers.map((value)=><option key={value.id} value={value.id}>{value.name} ({departments.find((department)=>department.id===value.departmentId)?.code})</option>)}</select><select aria-label="Assignment semester" className={input} value={item.semesterId} onChange={(event)=>patch('assignments',item.id,{semesterId:event.target.value,sectionId:'',courseId:''})}>{workspace.semesters.map((value)=><option key={value.id} value={value.id}>{departments.find((department)=>department.id===value.departmentId)?.code} · Semester {value.number}</option>)}</select><select aria-label="Assignment role" className={input} value={item.role} onChange={(event)=>patch('assignments',item.id,{role:event.target.value,courseId:''})}><option value="primary">Primary</option><option value="secondary">Secondary / cross-department</option></select><select aria-label="Assigned course" className={input} value={item.courseId} onChange={(event)=>patch('assignments',item.id,{courseId:event.target.value})}><option value="">Course…</option>{allowed.map((value)=><option key={value.id} value={value.id}>{value.code} — {value.name} ({departments.find((department)=>department.id===value.departmentId)?.code}, Sem {value.semesterNumber})</option>)}</select><select aria-label="Assigned section" className={input} value={item.sectionId||''} onChange={(event)=>patch('assignments',item.id,{sectionId:event.target.value})}><option value="">All sections</option>{sections.map((value)=><option key={value.id} value={value.id}>Section {value.code}</option>)}</select><DeleteButton label="assignment" onClick={()=>remove('assignments',item.id)}/></div><p className="text-caption text-on-surface-muted">{reason}</p></div>})}
        <AddButton label="assignment" onClick={()=>setWorkspace((x)=>({...x,assignments:[...x.assignments,{id:id(),teacherId:x.teachers[0]?.id||'',semesterId:x.semesters[0]?.id||'',sectionId:'',courseId:'',role:'primary'}]}))}/>
      </Collection>
      <Collection title={`Rooms and labs (${workspace.rooms.length})`} help="Add capacity, room type, and borrowing rules" {...panelProps(6)}>
        {workspace.rooms.map((item)=><div key={item.id} className="grid gap-sm rounded-md border border-border-subtle p-sm sm:grid-cols-[1fr_8rem_1fr_8rem_8rem_auto]"><select aria-label="Room department" className={input} value={item.departmentId} onChange={(e)=>patch('rooms',item.id,{departmentId:e.target.value})}>{departments.map((d)=><option key={d.id} value={d.id}>{d.code}</option>)}</select><input aria-label="Room code" className={input} value={item.code} onChange={(e)=>patch('rooms',item.id,{code:e.target.value.toUpperCase()})} placeholder="R-1"/><input aria-label="Room name" className={input} value={item.name} onChange={(e)=>patch('rooms',item.id,{name:e.target.value})} placeholder="Room 1"/><select aria-label="Room type" className={input} value={item.type} onChange={(e)=>patch('rooms',item.id,{type:e.target.value})}><option value="lecture">Room</option><option value="lab">Lab</option></select><input aria-label="Room capacity" type="number" min="1" className={input} value={item.capacity} onChange={(e)=>patch('rooms',item.id,{capacity:Number(e.target.value)})}/><div className="flex items-center gap-sm"><label className="flex items-center gap-xs text-caption"><input type="checkbox" checked={item.borrowable} onChange={(e)=>patch('rooms',item.id,{borrowable:e.target.checked})}/>Borrowable</label><DeleteButton label={item.name||'room'} onClick={()=>remove('rooms',item.id)}/></div></div>)}
        <AddButton label="room/lab" onClick={()=>setWorkspace((x)=>({...x,rooms:[...x.rooms,{id:id(),departmentId:departments[0]?.id||'',code:'',name:'',type:'lecture',capacity:40,borrowable:false}]}))}/>
      </Collection>
      <Collection title="Institution day settings" help="Name your institution and set the teaching day and protected break" open={openPanel === 'day-settings'} onToggle={() => setOpenPanel((current) => current === 'day-settings' ? '' : 'day-settings')} ready><label className="block space-y-xs text-label-md"><span>Institution name (printed on generated timetables)</span><input aria-label="Institution name" className={input} maxLength={160} value={workspace.institutionName} onChange={(e)=>setWorkspace((x)=>({...x,institutionName:e.target.value}))} placeholder="e.g. City University"/></label><div className="mt-md grid gap-md sm:grid-cols-4">{[['dayStart','Day start','time'],['dayEnd','Day end','time'],['breakStart','Break start','time'],['breakDurationMinutes','Break minutes','number']].map(([key,label,type])=><label key={key} className="space-y-xs text-label-md"><span>{label}</span><input type={type} min={type==='number'?30:undefined} max={type==='number'?180:undefined} step={type==='number'?30:1800} className={input} value={workspace.daySettings[key]} onChange={(e)=>setWorkspace((x)=>({...x,daySettings:{...x.daySettings,[key]:type==='number'?Number(e.target.value):e.target.value}}))}/></label>)}</div><p className="mt-sm text-caption text-on-surface-muted">Times use 30-minute boundaries. The break can be any 30 to 180 minute window inside the teaching day; the generator never schedules a session across it.</p></Collection>
    </section>
    <TimetableGenerator catalog={catalog} role="external_user" dataSource="manual" storageScope={storageScope} institutionName={workspace.institutionName} />
  </div>;
}
