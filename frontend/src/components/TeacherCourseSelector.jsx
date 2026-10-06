import React, { useMemo, useState } from 'react';

const searchCourses = (courses, query) => {
  const needle = query.trim().toLowerCase();
  return needle ? courses.filter((course) => `${course.code} ${course.title} ${course.departmentCode} ${course.departmentName}`.toLowerCase().includes(needle)) : courses;
};

function CourseChecklist({ title, description, courses, selected, activeCourseIds, search, onSearch, onToggle, activeSemesterForCourse, sectionsForCourse, sectionAssignments, onSectionChange }) {
  return <section className="space-y-sm rounded-md border border-border-subtle p-md">
    <div><h5 className="font-semibold">{title}</h5><p className="text-caption text-on-surface-muted">{description}</p></div>
    <label className="sr-only" htmlFor={`course-search-${title.replaceAll(' ', '-').toLowerCase()}`}>Search {title}</label>
    <input id={`course-search-${title.replaceAll(' ', '-').toLowerCase()}`} type="search" className="input-flat min-h-[44px] w-full rounded-md px-md" value={search} onChange={(event) => onSearch(event.target.value)} placeholder="Search by course, code, or department" />
    <div className="max-h-72 space-y-xs overflow-y-auto" role="group" aria-label={title}>
      {courses.map((course) => {
        const chosen = selected.includes(course.id);
        const active = activeCourseIds.includes(course.id);
        const availableSections = sectionsForCourse(course);
        const activeSemester = activeSemesterForCourse(course);
        const hasActiveSemester = Boolean(activeSemester);
        return <div key={course.id} className="rounded px-sm py-xs hover:bg-surface-hover">
          <div className="flex min-h-[44px] items-start justify-between gap-sm">
            <label className="flex items-start gap-sm"><input className="mt-1" type="checkbox" checked={chosen} onChange={() => onToggle(course.id)} /><span className="text-body-sm"><strong>{course.code}</strong> — {course.title}<span className="block text-caption text-on-surface-muted">{course.departmentCode} — {course.departmentName} · semester {course.academicLevel || 'not set'}</span></span></label>
            {chosen && <span className="rounded-full bg-status-success-bg px-sm py-xs text-caption font-semibold text-status-success">Assigned · {activeSemester.name}</span>}
          </div>
          {chosen && !hasActiveSemester && <p className="ml-6 text-caption text-status-warning">Activate the matching semester before this course can be scheduled.</p>}
          {active && availableSections.length > 0 && <label className="ml-6 block pb-xs text-caption"><span className="text-on-surface-muted">Active semester section (optional)</span><select className="input-flat mt-xs min-h-[40px] w-full rounded-md px-sm" value={sectionAssignments[course.id] || ''} onChange={(event) => onSectionChange(course.id, event.target.value)}><option value="">All sections / co-teaching</option>{availableSections.map((section) => <option key={section.id} value={section.id}>Section {section.code}</option>)}</select></label>}
        </div>;
      })}
      {!courses.length && <p className="p-sm text-body-sm text-on-surface-muted">No matching courses.</p>}
    </div>
    <p className="text-caption font-semibold text-primary">{selected.length} enrolled · {selected.filter((id) => activeCourseIds.includes(id)).length} active</p>
  </section>;
}

export default function TeacherCourseSelector({ courses = [], semesters = [], sections = [], homeDepartmentId, primaryCourseIds = [], secondaryCourseIds = [], activeCourseIds = [], sectionAssignments = {}, onChange }) {
  const [primarySearch, setPrimarySearch] = useState('');
  const [secondarySearch, setSecondarySearch] = useState('');
  const primary = useMemo(() => searchCourses(courses.filter((course) => course.activeSemesterId && course.departmentId === homeDepartmentId), primarySearch), [courses, homeDepartmentId, primarySearch]);
  const secondary = useMemo(() => searchCourses(courses.filter((course) => course.activeSemesterId && course.departmentId !== homeDepartmentId), secondarySearch), [courses, homeDepartmentId, secondarySearch]);
  const toggle = (kind, id) => {
    const current = kind === 'primary' ? primaryCourseIds : secondaryCourseIds;
    const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
    const nextSections = next.includes(id) ? sectionAssignments : Object.fromEntries(Object.entries(sectionAssignments).filter(([courseId]) => courseId !== id));
    const nextActive = next.includes(id) ? [...new Set([...activeCourseIds, id])] : activeCourseIds.filter((courseId) => courseId !== id);
    onChange(kind === 'primary' ? { primaryCourseIds: next, secondaryCourseIds, activeCourseIds: nextActive, sectionAssignments: nextSections } : { primaryCourseIds, secondaryCourseIds: next, activeCourseIds: nextActive, sectionAssignments: nextSections });
  };
  const sectionsForCourse = (course) => {
    const semester = semesters.find((item) => item.isActive && item.id === course.activeSemesterId);
    return semester ? sections.filter((section) => section.semesterId === semester.id && !section.implicit) : (course.availableSections || []);
  };
  const activeSemesterForCourse = (course) => semesters.find((item) => item.isActive && item.id === course.activeSemesterId);
  const setSection = (courseId, sectionId) => onChange({ primaryCourseIds, secondaryCourseIds, activeCourseIds, sectionAssignments: { ...sectionAssignments, [courseId]: sectionId } });
  return <div className="grid gap-md lg:grid-cols-2">
    <CourseChecklist title="Primary courses" description="Assign active home-department courses to this teacher." courses={primary} selected={primaryCourseIds} activeCourseIds={activeCourseIds} search={primarySearch} onSearch={setPrimarySearch} onToggle={(id) => toggle('primary', id)} activeSemesterForCourse={activeSemesterForCourse} sectionsForCourse={sectionsForCourse} sectionAssignments={sectionAssignments} onSectionChange={setSection} />
    <CourseChecklist title="Secondary courses" description="Assign active cross-department courses to this teacher." courses={secondary} selected={secondaryCourseIds} activeCourseIds={activeCourseIds} search={secondarySearch} onSearch={setSecondarySearch} onToggle={(id) => toggle('secondary', id)} activeSemesterForCourse={activeSemesterForCourse} sectionsForCourse={sectionsForCourse} sectionAssignments={sectionAssignments} onSectionChange={setSection} />
  </div>;
}
