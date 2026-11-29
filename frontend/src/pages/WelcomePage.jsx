import React from 'react';
import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { PageHeader } from '../components/ledger.jsx';

// A10: the role's next action and its active scope come first; secondary
// destinations are a short ruled list instead of equal-weight cards.
const PLANS = {
  external_user: {
    lead: ['/timetable', 'Open timetable workspace', 'Build a manual catalog, validate it, and generate an editable weekly schedule.'],
    more: [['/timetable', 'Add resources', 'Departments, semesters, courses, teachers, rooms and day settings.']],
  },
  super_admin: {
    lead: ['/administration', 'Review access requests', 'Approve institutions and activate subscriptions.'],
    more: [],
  },
  teacher: {
    lead: ['/teaching', 'Open my classes', 'Start today’s class and review attendance.'],
    more: [['/tasks', 'My tasks', 'Requests and notices that need your action.'], ['/gradebook', 'Assessments', 'Enter marks for your course offerings.'], ['/obe', 'Outcome based education', 'Prepare course files and attainment evidence.']],
  },
  department_admin: {
    lead: ['/dashboard', 'Open department overview', 'See what needs attention in your department.'],
    more: [['/tasks', 'My tasks', 'Pending items assigned to you.'], ['/semester-scheduling', 'Semester scheduling', 'Semesters, offerings and timetable inputs.'], ['/gradebook', 'Department results', 'Review assessed results.']],
  },
  org_admin: {
    lead: ['/dashboard', 'Open institution overview', 'See exceptions and work that needs attention.'],
    more: [['/tasks', 'My tasks', 'Pending reviews and requests.'], ['/administration', 'Administration', 'Departments, people, roles and cameras.'], ['/timetable', 'Timetable', 'Check readiness and generate schedules.']],
  },
};

const MODULE_NAMES = { security: 'Security', assessments: 'Assessments', obe: 'OBE', attendance_beta: 'Attendance', timetable: 'Timetable' };

export default function WelcomePage() {
  const { user, role, entitlements, accessContext } = useAuth();
  const plan = PLANS[role] || { lead: ['/tasks', 'Open my tasks', 'Items that need your attention.'], more: [] };
  const [leadPath, leadLabel, leadHelp] = plan.lead;
  const membership = accessContext?.memberships?.find((item) => item.organizationId === accessContext?.activeOrganizationId) || accessContext?.memberships?.[0];
  const modules = Object.entries(entitlements || {}).filter(([, enabled]) => enabled).map(([key]) => MODULE_NAMES[key] || key.replaceAll('_', ' '));
  return <div className="mx-auto max-w-4xl space-y-lg">
    <PageHeader title={`Welcome, ${user?.name || 'operator'}.`}
      description={leadHelp}
      annotation={<>Signed in as <strong className="capitalize">{role?.replaceAll('_', ' ')}</strong>{membership?.organizationName ? <> at <strong>{membership.organizationName}</strong></> : null}</>}
      actions={<Link to={leadPath} className="ledger-button ledger-button--primary">{leadLabel}<ArrowRight aria-hidden="true" /></Link>} />
    {plan.more.length > 0 && <section aria-labelledby="welcome-more">
      <h2 id="welcome-more" className="auth-section-title">Also available to you</h2>
      <ul className="welcome-list">{plan.more.map(([to, title, body]) => <li key={to + title}><Link to={to}><span className="font-semibold">{title}</span><span className="auth-meta">{body}</span></Link></li>)}</ul>
    </section>}
    <section aria-labelledby="welcome-access">
      <h2 id="welcome-access" className="auth-section-title">Your active access</h2>
      <p className="mt-sm text-body-sm">{modules.length ? <>Modules enabled for your institution: <span>{modules.join(' · ')}</span>.</> : 'No institution modules are enabled for this account yet.'}</p>
    </section>
  </div>;
}
