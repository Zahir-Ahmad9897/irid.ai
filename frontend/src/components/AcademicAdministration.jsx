import React, { useCallback, useEffect, useState } from 'react';
import { useStickyState } from '../hooks/useStickyState.js';
import { BookOpen, Loader2, Trash2 } from 'lucide-react';
import StatusBanner from './StatusBanner.jsx';
import TimetableGenerator from './TimetableGenerator.jsx';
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
  const [catalog, setCatalog] = useState(null); const [form, setForm] = useStickyState(initial, 'academic-form'); const [kind, setKind] = useStickyState('room', 'academic-kind');
  const [courseSearch, setCourseSearch] = useState('');
  const [roomRemoval, setRoomRemoval] = useState(null); const [roomRemovalReason, setRoomRemovalReason] = useState('');
  const [courseRemoval, setCourseRemoval] = useState(null); const [courseRemovalReason, setCourseRemovalReason] = useState('');
  const [status, setStatus] = useState({ loading: true, pending: false, error: '', success: '' });
  const [expanded, setExpanded] = useStickyState(false, 'academic-admin-expanded');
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
  const removeRoom = async () => {
    if (!roomRemoval || !roomRemovalReason.trim()) return;
    setStatus({ pending: true, error: '', success: '' });
    try { await managementApi.removeRoom(roomRemoval.id, roomRemovalReason.trim()); setRoomRemoval(null); setRoomRemovalReason(''); await load(); setStatus({ loading: false, pending: false, error: '', success: `Room ${roomRemoval.code} removed.` }); }
    catch (error) { setStatus({ loading: false, pending: false, error: error.message, success: '' }); }
  };
  const removeCourse = async () => { if(!courseRemoval||!courseRemovalReason.trim())return; setStatus({pending:true,error:'',success:''}); try{await managementApi.removeCourse(courseRemoval.id,courseRemovalReason.trim());const label=`${courseRemoval.code} — ${courseRemoval.title}`;setCourseRemoval(null);setCourseRemovalReason('');await load();setStatus({loading:false,pending:false,error:'',success:`Course ${label} removed.`});}catch(error){setStatus({loading:false,pending:false,error:error.message,success:''});} };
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
 
  return <section className="flat-card" aria-labelledby="academic-title">
    <button type="button" onClick={() => setExpanded(!expanded)} className="w-full flex items-start justify-between gap-md p-lg text-left hover:bg-surface-hover transition-colors rounded-t-xl" aria-expanded={expanded}>
      <div className="flex items-start gap-md">
        <BookOpen className="w-5 h-5 text-primary mt-xs" aria-hidden="true" />
        <div><h2 id="academic-title" className="text-headline-md text-on-surface">Academic scheduling</h2><p className="text-body-sm text-on-surface-muted mt-xs">Provision teachers, rooms, semesters, courses and recurring weekly classes.</p></div>
      </div>
      <svg className={`w-5 h-5 text-on-surface-muted transform transition-transform ${expanded ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
    </button>
    {expanded && <div className="p-lg border-t border-border-subtle space-y-lg">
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
    {kind === 'room' && <section className="space-y-sm" aria-labelledby="room-register-title"><h3 id="room-register-title" className="text-label-lg text-on-surface">Room register</h3>{!scoped(catalog.rooms).length ? <p className="text-body-sm text-on-surface-muted">No rooms are available in this scope.</p> : <div className="grid gap-sm sm:grid-cols-2">{scoped(catalog.rooms).map((room) => <article key={room.id} className="flex items-center justify-between gap-md rounded-md border border-border-subtle p-md"><div><p className="font-semibold">{room.code} — {room.name}</p><p className="text-caption text-on-surface-muted">{room.cameraId ? 'Attendance camera assigned' : 'No active room camera'}</p></div><button type="button" onClick={() => { setRoomRemoval(room); setRoomRemovalReason(''); }} className="btn-secondary inline-flex min-h-[44px] items-center gap-xs rounded-md px-md text-status-error hover:bg-status-error-bg" aria-label={`Remove room ${room.code}`}><Trash2 className="h-4 w-4" aria-hidden="true" />Remove</button></article>)}</div>}</section>}
    {kind === 'course' && <section className="space-y-sm" aria-labelledby="course-register-title"><h3 id="course-register-title" className="text-label-lg">Course register</h3>{!scoped(catalog.courses).length?<p className="text-body-sm text-on-surface-muted">No courses are available in this scope.</p>:<div className="grid gap-sm sm:grid-cols-2">{scoped(catalog.courses).map((course)=><article key={course.id} className="flex items-center justify-between gap-md rounded-md border border-border-subtle p-md"><div><p className="font-semibold">{course.code} — {course.title}</p><p className="text-caption text-on-surface-muted">{course.deliveryType} · {course.creditHours} credit hour(s)</p></div><button type="button" onClick={()=>{setCourseRemoval(course);setCourseRemovalReason('');}} className="btn-secondary inline-flex min-h-[44px] items-center gap-xs rounded-md px-md text-status-error"><Trash2 className="h-4 w-4" aria-hidden="true"/>Remove</button></article>)}</div>}</section>}
    {roomRemoval && <section role="alertdialog" aria-modal="true" aria-labelledby="remove-room-title" className="space-y-md rounded-md border border-status-error-border bg-status-error-bg p-md"><div><h3 id="remove-room-title" className="font-semibold text-status-error">Remove {roomRemoval.code} — {roomRemoval.name}?</h3><p className="text-body-sm">This archives the room. Removal is blocked if an active timetable, camera, or unfinished class still uses it.</p></div><Field label="Reason for removal" name="roomRemovalReason" value={roomRemovalReason} onChange={(event) => setRoomRemovalReason(event.target.value)} /><div className="flex flex-wrap gap-sm"><button type="button" disabled={status.pending || !roomRemovalReason.trim()} onClick={removeRoom} className="min-h-[44px] rounded-md bg-status-error px-lg font-semibold text-white disabled:opacity-50">Remove room</button><button type="button" onClick={() => setRoomRemoval(null)} className="btn-secondary min-h-[44px] rounded-md px-lg">Cancel</button></div></section>}
    {courseRemoval&&<section role="alertdialog" aria-modal="true" aria-labelledby="remove-course-title" className="space-y-md rounded-md border border-status-error-border bg-status-error-bg p-md"><div><h3 id="remove-course-title" className="font-semibold text-status-error">Remove {courseRemoval.code} — {courseRemoval.title}?</h3><p className="text-body-sm">This archives the course. Courses with active offerings cannot be removed, protecting marks and attendance records.</p></div><Field label="Reason for removal" name="courseRemovalReason" value={courseRemovalReason} onChange={(event)=>setCourseRemovalReason(event.target.value)}/><div className="flex gap-sm"><button type="button" disabled={status.pending||courseRemovalReason.trim().length<5} onClick={removeCourse} className="min-h-[44px] rounded-md bg-status-error px-lg font-semibold text-white disabled:opacity-50">Remove course</button><button type="button" onClick={()=>setCourseRemoval(null)} className="btn-secondary min-h-[44px] rounded-md px-lg">Cancel</button></div></section>}
    <TimetableGenerator catalog={catalog} onGenerated={load} />
    <div><h3 className="text-label-lg text-on-surface">Weekly timetable</h3>{!(catalog.timetable || []).length ? <p className="text-body-sm text-on-surface-muted mt-sm">No classes configured.</p> : <div className="overflow-x-auto mt-sm"><table className="w-full text-left text-body-sm"><thead><tr className="border-b"><th className="py-sm">Course</th><th>Semester</th><th>Teacher</th><th>Day/time</th><th>Room</th></tr></thead><tbody>{catalog.timetable.map((x) => <tr key={x.id} className="border-b border-border-subtle"><td className="py-sm font-semibold">{x.courseCode} — {x.courseTitle}</td><td>{x.semester}</td><td>{x.teacher}</td><td>{['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][x.dayOfWeek]} {x.startTime.slice(0, 5)}–{x.endTime.slice(0, 5)}</td><td>{x.roomCode}</td></tr>)}</tbody></table></div>}</div>
  </div>}</section>;
}
