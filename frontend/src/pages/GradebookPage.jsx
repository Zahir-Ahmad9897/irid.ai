import React, { useEffect, useState } from 'react';
import { BookOpenCheck } from 'lucide-react';
import CourseGradebook from '../components/CourseGradebook.jsx';
import AdministrativeGradebook from '../components/AdministrativeGradebook.jsx';
import MarkCorrectionRequestForm from '../components/MarkCorrectionRequestForm.jsx';
import StatusBanner from '../components/StatusBanner.jsx';
import { managementApi } from '../management-api.js';
import { useAuth } from '../context/AuthContext.jsx';

export default function GradebookPage() {
  const { role } = useAuth();
  const administrative = role === 'org_admin' || role === 'department_admin';
  const [courses, setCourses] = useState(null);
  const [offeringId, setOfferingId] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const request = administrative ? managementApi.academicCatalog() : managementApi.teacherSchedule();
    request.then((data) => setCourses(data.timetable.filter((item, index, list) => list.findIndex((other) => other.offeringId === item.offeringId) === index))).catch((cause) => setError(cause.message));
  }, [administrative]);
  return <div className="mx-auto max-w-6xl space-y-lg">
    <header className="flex items-start gap-md"><BookOpenCheck className="h-7 w-7 text-primary" aria-hidden="true" /><div><h1 className="text-headline-lg">{administrative ? 'Department results' : 'Class gradebook'}</h1><p className="text-body-sm text-on-surface-muted">{administrative ? 'Review results in your authorized scope. Corrections are audited and notify affected staff.' : 'Only students enrolled in your assigned courses are shown.'}</p></div></header>
    {error && <StatusBanner type="error" message={error} />}
    <section className="flat-card p-lg"><label htmlFor="gradebook-course" className="text-label-md">Course, semester and teacher</label><select id="gradebook-course" className="input-flat mt-xs min-h-[44px] w-full rounded-md px-md" value={offeringId} onChange={(event) => setOfferingId(event.target.value)}><option value="">Select a class…</option>{(courses || []).map((item) => <option key={item.offeringId} value={item.offeringId}>{item.courseCode} — {item.courseTitle} · {item.semester}{item.teacher ? ` · ${item.teacher}` : ''}</option>)}</select>{courses && !courses.length && <p className="mt-md text-body-sm text-on-surface-muted">No courses are available in your scope.</p>}</section>
    {offeringId && (administrative ? <AdministrativeGradebook key={offeringId} offeringId={offeringId} onClose={() => setOfferingId('')} /> : <><CourseGradebook key={offeringId} offeringId={offeringId} onClose={() => setOfferingId('')} /><MarkCorrectionRequestForm offeringId={offeringId} /></>)}
  </div>;
}
