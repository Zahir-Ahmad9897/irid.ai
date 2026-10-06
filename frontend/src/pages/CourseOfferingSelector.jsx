import React from 'react';

export default function CourseOfferingSelector({
  offerings,
  departmentId,
  semesterId,
  selectedIds,
  onChange,
}) {
  const available = offerings.filter(
    (course) =>
      course.departmentId === departmentId &&
      course.semesterId === semesterId
  );

  const toggle = (id, checked) => {
    onChange(
      checked
        ? [...selectedIds, id]
        : selectedIds.filter((selectedId) => selectedId !== id)
    );
  };

  return (
    <fieldset className="space-y-sm">
      <legend className="text-body-sm font-medium">
        Class courses (select at least one)
      </legend>

      {available.map((course) => (
        <label key={course.id} className="flex items-center gap-sm text-body-sm">
          <input
            type="checkbox"
            checked={selectedIds.includes(course.id)}
            onChange={(event) => toggle(course.id, event.target.checked)}
          />
          <span>{course.code} — {course.title}</span>
        </label>
      ))}

      {semesterId && available.length === 0 && (
        <p className="text-body-sm text-on-surface-muted">
          No class courses are available for this semester.
        </p>
      )}
    </fieldset>
  );
}