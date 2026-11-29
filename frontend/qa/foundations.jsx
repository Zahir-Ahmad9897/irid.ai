import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Badge, Button, EmptyState, Feedback, Field, PageHeader, Select, StateStamp, Table, Tabs } from '../src/components/ledger.jsx';
import { Dialog, Skeleton, SkeletonCard, SkeletonRow, ToastProvider, useToast } from '../src/components/ui.jsx';
import '../src/index.css';
import './foundations.css';

const tabs = [
  { value: 'marks', label: 'Marks', panel: 'Marks are ready to review.' },
  { value: 'approval', label: 'Approval history', disabled: true, panel: 'Approval history' },
  { value: 'notes', label: 'Notes', panel: 'No review notes have been added.' },
];

function Section({ title, children }) {
  return <section className="specimen-section"><h2>{title}</h2>{children}</section>;
}

function Register({ density, loading = false, empty = false }) {
  const caption = loading ? 'Loading register' : empty ? 'Empty register' : `${density[0].toUpperCase()}${density.slice(1)} rows`;
  return (
    <Table caption={caption} density={density} aria-busy={loading || undefined}>
      <thead><tr><th scope="col">Course</th><th scope="col" className="ledger-measure">Result</th><th scope="col" className="ledger-measure">Target</th></tr></thead>
      <tbody>
        {loading ? <SkeletonRow cols={3} /> : empty
          ? <tr><td colSpan={3}><EmptyState title="No recorded results" /></td></tr>
          : <tr><td>EXM-104</td><td className="ledger-measure">57.5%</td><td className="ledger-measure">60%</td></tr>}
      </tbody>
    </Table>
  );
}

function Specimens() {
  const [open, setOpen] = useState(false);
  const toast = useToast();
  return (
    <main className="specimen">
      <PageHeader title="Examination ledger" description="irid.ai foundation specimens" annotation="Synthetic examination register"
        actions={<Button variant="secondary" id="toast-trigger" onClick={() => toast.success('Draft saved.', 0)}>Show sample toast</Button>} />

      <div className="specimen-grid">
        <Section title="Buttons">
          <div className="specimen-line">
            <Button id="save-draft">Save draft</Button><Button variant="secondary">Review changes</Button>
            <Button variant="quiet">View history</Button><Button variant="danger">Delete draft</Button>
            <Button disabled>Publish</Button><Button busy>Saving draft</Button>
          </div>
          <div id="action-preview" className="specimen-line" />
        </Section>

        <Section title="Badges and state stamps">
          <div className="specimen-line">
            <StateStamp state="draft" /><StateStamp state="approved" /><StateStamp state="reopened" />
            <Badge tone="info">Imported</Badge><Badge tone="error">Failed</Badge>
          </div>
        </Section>

        <Section title="Fields and selects">
          <div className="specimen-fields">
            <Field id="course-id" label="Course code" required placeholder="EXM-104" hint="Use the code from the register." />
            <Field label="Maximum marks" type="number" defaultValue="-1" error="Enter a value of 0 or greater." />
            <Field label="Locked course code" value="EXM-104" readOnly />
            <Field label="Review note" placeholder="Waiting for approval" disabled />
            <Field label="Comment" multiline rows={2} defaultValue="Review with course coordinator." />
            <Select label="Semester" defaultValue=""><option value="">Choose a semester</option><option>Spring</option></Select>
            <Select label="Reviewer" defaultValue="" error="Select a reviewer."><option value="">Choose a reviewer</option><option>Course coordinator</option></Select>
            <Select label="Approval stage" disabled><option>Locked</option></Select>
          </div>
        </Section>

        <Section title="Table">
          <Register density="compact" />
          <Register density="standard" />
          <Register density="comfortable" />
          <Register density="standard" empty />
          <Register density="standard" loading />
        </Section>

        <Section title="Tabs">
          <Tabs label="Course register" items={tabs} defaultValue="marks" />
        </Section>

        <Section title="Dialog">
          <Button id="dialog-trigger" variant="secondary" onClick={() => setOpen(true)}>Review draft</Button>
          <div id="dialog-preview" />
          <Dialog open={open} onClose={() => setOpen(false)} title="Review draft"
            footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => setOpen(false)}>Finish review</Button></>}>
            Review the marks and targets before publishing the register.
          </Dialog>
        </Section>

        <Section title="Toast">
          <div className="specimen-stack">
            <Feedback tone="success" toast onDismiss={() => {}}>Draft saved.</Feedback>
            <Feedback tone="info" toast onDismiss={() => {}}>The register was imported.</Feedback>
            <Feedback tone="warning" toast onDismiss={() => {}}>There are three records to review.</Feedback>
            <Feedback tone="error" toast onDismiss={() => {}}>The register could not be saved.</Feedback>
          </div>
        </Section>

        <Section title="Empty state and skeleton">
          <EmptyState title="No marks entered" description="Select a course to open its register." action={<Button variant="secondary">Choose course</Button>} />
          <SkeletonCard />
          <Skeleton className="h-4 w-1/2" />
        </Section>
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')).render(<ToastProvider><Specimens /></ToastProvider>);
