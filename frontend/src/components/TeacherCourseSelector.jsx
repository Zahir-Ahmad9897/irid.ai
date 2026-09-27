import React, { useMemo, useState } from 'react';

const searchCourses = (courses, query) => {
  const needle = query.trim().toLowerCase();
  return needle ? courses.filter((course) => `${course.code} ${course.title} ${course.departmentCode} ${course.departmentName}`.toLowerCase().includes(needle)) : courses;
};

function CourseChecklist({ title, description, courses, selected, search, onSearch, onToggle }) {
  return <section className="space-y-sm rounded-md border border-border-subtle p-md">
    <div><h5 className="font-semibold">{title}</h5><p className="text-caption text-on-surface-muted">{description}</p></div>
    <label className="sr-only" htmlFor={`course-search-${title.replaceAll(' ', '-').toLowerCase()}`}>Search {title}</label>
    <input id={`course-search-${title.replaceAll(' ', '-').toLowerCase()}`} type="search" className="input-flat min-h-[44px] w-full rounded-md px-md" value={search} onChange={(event) => onSearch(event.target.value)} placeholder="Search by course, code, or department" />
    <div className="max-h-56 space-y-xs overflow-y-auto" role="group" aria-label={title}>
      {courses.map((course) => <label key={course.id} className="flex min-h-[40px] items-start gap-sm rounded px-sm py-xs hover:bg-surface-hover"><input className="mt-1" type="checkbox" checked={selected.includes(course.id)} onChange={() => onToggle(course.id)} /><span className="text-body-sm"><strong>{course.code}</strong> — {course.title}<span className="block text-caption text-on-surface-muted">{course.departmentCode} — {course.departmentName}</span></span></label>)}
      {!courses.length && <p className="p-sm text-body-sm text-on-surface-muted">No matching courses.</p>}
    </div>
    <p className="text-caption font-semibold text-primary">{selected.length} selected</p>
  </section>;
}

export default function TeacherCourseSelector({ courses = [], homeDepartmentId, primaryCourseIds = [], secondaryCourseIds = [], onChange }) {
  const [primarySearch, setPrimarySearch] = useState('');
  const [secondarySearch, setSecondarySearch] = useState('');
  const primary = useMemo(() => searchCourses(courses.filter((course) => course.departmentId === homeDepartmentId), primarySearch), [courses, homeDepartmentId, primarySearch]);
  const secondary = useMemo(() => searchCourses(courses.filter((course) => course.departmentId !== homeDepartmentId), secondarySearch), [courses, homeDepartmentId, secondarySearch]);
  const toggle = (kind, id) => {
    const current = kind === 'primary' ? primaryCourseIds : secondaryCourseIds;
    const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
    onChange(kind === 'primary' ? { primaryCourseIds: next, secondaryCourseIds } : { primaryCourseIds, secondaryCourseIds: next });
  };
  return <div className="grid gap-md lg:grid-cols-2">
    <CourseChecklist title="Primary courses" description="Courses owned by this teacher’s home department. The timetable places these first." courses={primary} selected={primaryCourseIds} search={primarySearch} onSearch={setPrimarySearch} onToggle={(id) => toggle('primary', id)} />
    <CourseChecklist title="Secondary courses" description="Central organization courses owned by other departments. Search and assign only when this teacher will teach there." courses={secondary} selected={secondaryCourseIds} search={secondarySearch} onSearch={setSecondarySearch} onToggle={(id) => toggle('secondary', id)} />
  </div>;
}
