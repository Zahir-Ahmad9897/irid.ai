import React from 'react';
import { CalendarRange } from 'lucide-react';
import AcademicAdministration from '../components/AcademicAdministration.jsx';

export default function SemesterSchedulingPage() {
  return <div className="mx-auto max-w-6xl space-y-lg">
    <header className="flex items-start gap-md">
      <CalendarRange className="h-7 w-7 text-primary" aria-hidden="true" />
      <div>
        <h1 className="text-headline-lg text-on-surface">Semester scheduling</h1>
        <p className="mt-xs text-body-sm text-on-surface-muted">Organization administrators schedule semesters, review department date requests, and choose which semesters are active.</p>
      </div>
    </header>
    <AcademicAdministration semesterOnly />
  </div>;
}
