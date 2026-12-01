import React from "react";
import { CheckCircle2, Circle } from "lucide-react";
import { courseFileChecklist } from "../../lib/obeChecklist.js";

// One glance at what is left before this course file can be approved.
export default function CourseFileChecklist({ data, governance, dirty, latestSurvey }) {
  const { items, remaining } = courseFileChecklist({ data, governance, dirty, latestSurvey });
  return (
    <section aria-labelledby="course-file-checklist" className="rounded-lg border border-border-subtle bg-surface-base p-md">
      <h3 id="course-file-checklist" className="text-headline-sm">
        {remaining === 0 ? "Course file complete" : `${remaining} step${remaining === 1 ? "" : "s"} left before approval`}
      </h3>
      <ul className="mt-sm space-y-xs">
        {items.map((item) => (
          <li key={item.id} className="flex items-start gap-sm text-body-sm">
            {item.done
              ? <CheckCircle2 className="mt-[2px] h-4 w-4 shrink-0 text-status-success" aria-hidden="true" />
              : <Circle className="mt-[2px] h-4 w-4 shrink-0 text-on-surface-muted" aria-hidden="true" />}
            <span>
              <span className="font-semibold">{item.done ? "Done: " : item.required ? "To do: " : "Optional: "}</span>
              {item.label}
              {!item.done && item.hint && <span className="block text-on-surface-muted">{item.hint}</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
