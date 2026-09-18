import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, Loader2 } from 'lucide-react';
import StatusBanner from './StatusBanner.jsx';
import { managementApi } from '../management-api.js';
import CredentialPasswordField from './CredentialPasswordField.jsx';

const fieldClass = 'w-full min-h-[44px] px-md py-sm rounded-md input-flat text-body-md';
const initial = { departmentId: '', name: '', code: '', title: '', creditHours: '', deliveryType: 'lecture', specialization: '', email: '', password: '', startsOn: '', endsOn: '', semesterType: '', courseId: '', courseIds: [], semesterId: '', teacherId: '', roomId: '', dayOfWeek: '1', startTime: '', endTime: '', effectiveFrom: '', effectiveUntil: '' };

function Field({ label, name, type = 'text', value, onChange, required = true }) {
  if (type === 'password') return <CredentialPasswordField id={name} name={name} label={label} value={value} onChange={onChange} required={required} />;
  return <label className="space-y-xs text-label-md text-on-surface"><span>{label}</span><input className={fieldClass} name={name} type={type} value={value || ''} onChange={onChange} required={required} /></label>;
}
function Select({ label, name, value, onChange, items, text }) {
  return <label className="space-y-xs text-label-md text-on-surface"><span>{label}</span><select className={fieldClass} name={name} value={value} onChange={onChange} required><option value="">Select…</option>{items.map((x) => <option key={x.id} value={x.id}>{text(x)}</option>)}</select></label>;
}

export default function AcademicAdministration() {
  const [catalog, setCatalog] = useState(null); const [form, setForm] = useState(initial); const [kind, setKind] = useState('room');
  const [courseSearch, setCourseSearch] = useState('');
  const [status, setStatus] = useState({ loading: true, pending: false, error: '', success: '' });
  const load = useCallback(async () => {
    setStatus((current) => ({ ...current, loading: true, error: '' }));
    try {
      const data = await managementApi.academicCatalog();
      setCatalog(data);
      setStatus((current) => ({ ...current, loading: false }));
    } catch (error) {
      setCatalog(null);
      setStatus({ loading: false, pending: false, error: error.message, success: '' });
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  const change = (e) => setForm((old) => ({ ...old, [e.target.name]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault(); setStatus({ pending: true, error: '', success: '' }); try {
      await managementApi.createAcademicResource({ ...form, kind, dayOfWeek: Number(form.dayOfWeek) });
      setStatus({ pending: false, error: '', success: `${kind === 'timetable' ? 'Weekly timetable entry' : kind} created.` }); setForm(initial); await load();
    } catch (error) { setStatus({ pending: false, error: error.message, success: '' }); }
  };
  if (status.loading) return <p role="status" className="text-body-sm text-on-surface-muted">Loading academic configuration…</p>;
  if (!catalog) return <section className="flat-card p-lg space-y-md" aria-labelledby="academic-load-error-title">
    <div><h2 id="academic-load-error-title" className="text-headline-md text-on-surface">Academic setup could not be loaded</h2>
      <p className="text-body-sm text-on-surface-muted mt-xs">The academic service may be stopped or temporarily unavailable. Your existing configuration has not been changed.</p></div>
    <StatusBanner type="error" message={status.error || 'Academic configuration is unavailable.'} />
    <button type="button" onClick={load} className="btn-secondary min-h-[44px] px-lg rounded-md">Retry loading</button>
  </section>;
  const departments = catalog.departments || []; const selectedDepartment = form.departmentId;
  const scoped = (items) => (items || []).filter((x) => !selectedDepartment || x.departmentId === selectedDepartment);
  const matchingCourses = scoped(catalog.courses).filter((course) => `${course.code} ${course.title}`.toLowerCase().includes(courseSearch.trim().toLowerCase()));
  return <section className="flat-card p-lg space-y-lg" aria-labelledby="academic-title"><header className="flex items-start gap-md"><BookOpen className="w-5 h-5 text-primary mt-xs" aria-hidden="true" /><div><h2 id="academic-title" className="text-headline-md text-on-surface">Academic scheduling</h2><p className="text-body-sm text-on-surface-muted mt-xs">Provision teachers, rooms, semesters, courses and recurring weekly classes.</p></div></header>
    <div className="flex flex-wrap gap-xs" role="group" aria-label="Academic resource type">{['room', 'semester', 'course', 'timetable'].map((x) => <button key={x} type="button" onClick={() => { setKind(x); setStatus({ pending: false, error: '', success: '' }); }} className={kind === x ? 'btn-primary min-h-[40px] px-md rounded-md capitalize' : 'btn-secondary min-h-[40px] px-md rounded-md capitalize'}>{x}</button>)}</div>
    <p className="text-body-sm text-on-surface-muted">Teachers are enrolled with their photo and login from <strong>Enroll identity</strong>, then appear automatically in timetable selection.</p>
    <p className="text-body-sm text-on-surface-muted">{kind === 'teacher' ? `${scoped(catalog.teachers).length} teacher(s) in ${selectedDepartment ? 'this department' : 'all departments'}` : kind === 'course' ? `${scoped(catalog.courses).length} course(s) registered` : kind === 'semester' ? `${scoped(catalog.semesters).length} semester(s) configured` : kind === 'room' ? `${scoped(catalog.rooms).length} room(s) available` : `${(catalog.timetable || []).length} timetable entry(ies)`}</p>
    {status.error && <StatusBanner type="error" message={status.error} />}{status.success && <StatusBanner type="success" message={status.success} />}
    <form onSubmit={submit} className="grid gap-md sm:grid-cols-2">
      {kind !== 'timetable' && <Select label="Department" name="departmentId" value={form.departmentId} onChange={change} items={departments} text={(x) => `${x.code} — ${x.name}`} />}
      {kind === 'teacher' && <><Field label="Teacher name" name="name" value={form.name} onChange={change} /><Field label="Specialization" name="specialization" value={form.specialization} onChange={change} /><Field label="Email" name="email" type="email" value={form.email} onChange={change} /><Field label="Initial password (12+ characters)" name="password" type="password" value={form.password} onChange={change} /><Select label="Teaching semester" name="semesterId" value={form.semesterId} onChange={change} items={scoped(catalog.semesters)} text={(x) => x.name} /><div className="sm:col-span-2 space-y-sm"><label htmlFor="teacher-course-search" className="text-label-md">Assign courses</label><input id="teacher-course-search" type="search" value={courseSearch} onChange={(e) => setCourseSearch(e.target.value)} className={fieldClass} placeholder="Search by course name or code" /><div className="max-h-52 overflow-y-auto border border-border-subtle rounded-md p-sm space-y-xs" role="group" aria-label="Courses assigned to teacher">{matchingCourses.map((course) => <label key={course.id} className="flex min-h-[40px] items-center gap-sm px-sm rounded hover:bg-surface-hover"><input type="checkbox" checked={form.courseIds.includes(course.id)} onChange={(e) => setForm((old) => ({ ...old, courseIds: e.target.checked ? [...old.courseIds, course.id] : old.courseIds.filter((id) => id !== course.id) }))} /><span className="text-body-sm"><strong>{course.code}</strong> — {course.title}</span></label>)}{!matchingCourses.length && <p className="text-body-sm text-on-surface-muted p-sm">No matching courses in this department.</p>}</div><p className="text-caption text-on-surface-muted">{form.courseIds.length} course(s) selected</p></div></>}
      {kind === 'room' && <><Field label="Room code" name="code" value={form.code} onChange={change} /><Field label="Room name" name="name" value={form.name} onChange={change} /></>}
      {kind === 'semester' && <><Field label="Semester name" name="name" value={form.name} onChange={change} /><label className="space-y-xs text-label-md text-on-surface"><span>Semester type</span><select className={fieldClass} name="semesterType" value={form.semesterType} onChange={change} required><option value="">Select type…</option><option value="fall">Fall</option><option value="spring">Spring</option></select></label><Field label="Starts" name="startsOn" type="date" value={form.startsOn} onChange={change} /><Field label="Ends" name="endsOn" type="date" value={form.endsOn} onChange={change} /></>}
      {kind === 'course' && <><Field label="Course code" name="code" value={form.code} onChange={change} /><Field label="Course name" name="title" value={form.title} onChange={change} /><label className="space-y-xs text-label-md"><span>Course type</span><select className={fieldClass} name="deliveryType" value={form.deliveryType} onChange={change}><option value="lecture">Lecture</option><option value="lab">Lab</option></select></label><Field label="Credit hours" name="creditHours" type="number" value={form.deliveryType === 'lab' ? '1' : form.creditHours} onChange={change} required={form.deliveryType !== 'lab'} /></>}
      {kind === 'timetable' && <><Select label="Course" name="courseId" value={form.courseId} onChange={change} items={catalog.courses || []} text={(x) => `${x.code} — ${x.title}`} /><Select label="Semester" name="semesterId" value={form.semesterId} onChange={change} items={catalog.semesters || []} text={(x) => x.name} /><Select label="Teacher" name="teacherId" value={form.teacherId} onChange={change} items={catalog.teachers || []} text={(x) => x.name} /><Select label="Room" name="roomId" value={form.roomId} onChange={change} items={catalog.rooms || []} text={(x) => `${x.code} — ${x.name}`} /><label className="space-y-xs text-label-md"><span>Weekday</span><select className={fieldClass} name="dayOfWeek" value={form.dayOfWeek} onChange={change}>{['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</select></label><Field label="Start time" name="startTime" type="time" value={form.startTime} onChange={change} /><Field label="End time" name="endTime" type="time" value={form.endTime} onChange={change} /><Field label="Effective from" name="effectiveFrom" type="date" value={form.effectiveFrom} onChange={change} /><Field label="Effective until" name="effectiveUntil" type="date" value={form.effectiveUntil} onChange={change} required={false} /></>}
      <div className="sm:col-span-2"><button disabled={status.pending} className="btn-primary min-h-[44px] px-lg rounded-md inline-flex items-center gap-sm">{status.pending && <Loader2 className="w-4 h-4 animate-spin" />}Create {kind}</button></div>
    </form>
    <div><h3 className="text-label-lg text-on-surface">Weekly timetable</h3>{!(catalog.timetable || []).length ? <p className="text-body-sm text-on-surface-muted mt-sm">No classes configured.</p> : <div className="overflow-x-auto mt-sm"><table className="w-full text-left text-body-sm"><thead><tr className="border-b"><th className="py-sm">Course</th><th>Semester</th><th>Teacher</th><th>Day/time</th><th>Room</th></tr></thead><tbody>{catalog.timetable.map((x) => <tr key={x.id} className="border-b border-border-subtle"><td className="py-sm font-semibold">{x.courseCode} — {x.courseTitle}</td><td>{x.semester}</td><td>{x.teacher}</td><td>{['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][x.dayOfWeek]} {x.startTime.slice(0, 5)}–{x.endTime.slice(0, 5)}</td><td>{x.roomCode}</td></tr>)}</tbody></table></div>}</div>
  </section>;
}
