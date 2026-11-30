import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const generator = readFileSync(new URL('../src/components/TimetableGenerator.jsx', import.meta.url), 'utf8');

// FR-TIMETABLE-QUEUE-001: a busy solver queues the job instead of refusing it,
// and the administrator sees their place in line instead of a frozen 0% bar.
test('a queued generation shows its place in line, not search progress', () => {
  assert.match(generator, /queuePosition: job\.status === 'queued' \? Math\.max\(0, Number\(job\.queue_position\) \|\| 0\) : 0/);
  assert.match(generator, /`Waiting in line: position \$\{status\.queuePosition\}`/);
  assert.match(generator, /generation\(s\) are ahead of yours\./);
  assert.match(generator, /your \{searchMinutes\}-minute search time starts only then/);
  // The progress bar appears only once the search has started.
  assert.match(generator, /status\.queuePosition > 0\s*\n\s*\? <p[^>]*>[\s\S]*?: <progress /);
});

// FR-TIMETABLE-QUALITY-001: the success message states what the quality pass
// changed, using the service's before/after counts, and says nothing otherwise.
test('the success message reports measured quality improvements only', () => {
  const start = generator.indexOf('function qualityNote(quality) {');
  const end = generator.slice(start).search(/\r?\n\}\r?\n/);
  assert.ok(start >= 0 && end > 0);
  const source = generator.slice(start, start + end) + '\n}';
  const qualityNote = new Function(`${source}; return qualityNote;`)();
  const before = { preferences_met: 12, preferences_total: 21, short_days: 30 };

  assert.equal(qualityNote(undefined), '');
  assert.equal(qualityNote({ semesters_improved: 0, before, after: before }), '');
  assert.equal(
    qualityNote({ semesters_improved: 3, before, after: { preferences_met: 17, preferences_total: 21, short_days: 24 } }),
    ' Quality pass improved 3 semester(s): teacher time preferences met 17 of 21 (was 12); days with fewer classes than preferred 24 (was 30).',
  );
  assert.match(generator, /success: `Timetable generated \(\$\{job\.sessions\.length\} session\(s\)\)\.\$\{qualityNote\(job\.quality\)\}`/);
});

test('the waiting state is announced and can still be stopped from the same panel', () => {
  const start = generator.indexOf('{status.pending && <div');
  const panel = generator.slice(start, generator.indexOf('Generation stops automatically when', start));
  assert.match(panel, /role="status" aria-live="polite"/);
  assert.match(panel, /Waiting in line: position/);
  assert.match(panel, /onClick=\{stopGeneration\}/);
});
