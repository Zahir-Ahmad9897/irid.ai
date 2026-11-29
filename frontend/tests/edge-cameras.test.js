import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createSseParser, reconnectDelay } from '../src/lib/sse.js';
import {
  edgeEligibleCameras, filterEdgeEvents, mergeEdgeEvents, outcomeLabel, policyFormFromDevice, toHourMinute, validatePolicy,
} from '../src/lib/edgeEvents.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const EDGE_SOURCES = [
  '../src/pages/EdgeCamerasPage.jsx',
  '../src/components/edge/EdgeShared.jsx',
  '../src/components/edge/EdgeLiveEvents.jsx',
  '../src/components/edge/EdgeReviewQueue.jsx',
  '../src/components/edge/EdgeDevices.jsx',
  '../src/components/edge/EdgeRegisterDialog.jsx',
  '../src/components/edge/EdgePolicyDialog.jsx',
  '../src/components/edge/IdentityPicker.jsx',
  '../src/hooks/useEdgeEventStream.js',
  '../src/edge-api.js',
  '../src/lib/edgeEvents.js',
  '../src/lib/sse.js',
];

function collect() {
  const events = [];
  return { events, parser: createSseParser((event) => events.push(event)) };
}

// ── SSE parser ──────────────────────────────────────────────────────────
test('SSE parser joins multi-line data and reads the event type', () => {
  const { events, parser } = collect();
  parser.push('event: recognition\ndata: {"a":1,\ndata: "b":2}\n\n');
  assert.deepEqual(events, [{ event: 'recognition', data: '{"a":1,\n"b":2}', id: '' }]);
});

test('SSE parser ignores comment pings and events without data', () => {
  const { events, parser } = collect();
  parser.push(': connected\n\n: ping\n\nevent: recognition\n\n');
  assert.equal(events.length, 0);
  parser.push('data: x\n\n');
  assert.deepEqual(events, [{ event: 'message', data: 'x', id: '' }]);
});

test('SSE parser survives chunk boundaries inside lines, fields and CRLF pairs', () => {
  const { events, parser } = collect();
  const frame = 'event: recognition\r\ndata: {"event_id":"e1","revision":2}\r\n\r\n';
  for (const char of frame) parser.push(char); // worst case: one character per chunk
  assert.equal(events.length, 1);
  assert.equal(events[0].event, 'recognition');
  assert.deepEqual(JSON.parse(events[0].data), { event_id: 'e1', revision: 2 });

  const split = collect();
  split.parser.push('data: one\r');
  split.parser.push('\ndata: two\r');
  split.parser.push('\n\r');
  split.parser.push('\n');
  assert.deepEqual(split.events.map((event) => event.data), ['one\ntwo']);
});

test('SSE parser strips only one leading space and discards an incomplete trailing event', () => {
  const { events, parser } = collect();
  parser.push('data:  indented\ndata:tight\n\ndata: partial');
  parser.end();
  assert.deepEqual(events.map((event) => event.data), [' indented\ntight']);
});

test('SSE reconnect backoff grows from 1 s and caps at 30 s', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 20].map((attempt) => reconnectDelay(attempt)), [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
});

// ── Revision merge ──────────────────────────────────────────────────────
test('a later revision of the same event replaces the earlier row and never duplicates', () => {
  const first = { event_id: 'e1', revision: 1, outcome: 'review', decided_at: '2026-01-01T10:00:00Z' };
  const other = { event_id: 'e2', revision: 1, outcome: 'unknown', decided_at: '2026-01-01T10:00:05Z' };
  let rows = mergeEdgeEvents([], [first, other]);
  rows = mergeEdgeEvents(rows, { ...first, revision: 2, outcome: 'known', display_name: 'A. Khan' });
  assert.equal(rows.length, 2);
  assert.equal(rows.find((row) => row.event_id === 'e1').outcome, 'known');
  assert.deepEqual(rows.map((row) => row.event_id), ['e2', 'e1'], 'rows stay newest-first by decided_at');

  const stale = mergeEdgeEvents(rows, { ...first, revision: 1, outcome: 'unknown' });
  assert.equal(stale.find((row) => row.event_id === 'e1').outcome, 'known', 'a lower revision is ignored');

  const reviewed = mergeEdgeEvents(rows, { event_id: 'e1', revision: 2, review_state: 'confirmed' });
  assert.equal(reviewed.find((row) => row.event_id === 'e1').review_state, 'confirmed', 'equal revision (review update) applies');
  assert.equal(reviewed.length, 2);
});

test('merge caps the in-memory list and does not mutate its input', () => {
  const rows = Array.from({ length: 250 }, (_, index) => ({ event_id: `e${index}`, revision: 1, decided_at: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString() }));
  const input = rows.slice(0, 10);
  const merged = mergeEdgeEvents(input, rows.slice(10));
  assert.equal(merged.length, 200);
  assert.equal(merged[0].event_id, 'e249');
  assert.equal(input.length, 10);
});

test('client filters match camera and outcome', () => {
  const rows = [{ event_id: 'a', camera_id: 'c1', outcome: 'known' }, { event_id: 'b', camera_id: 'c2', outcome: 'unknown' }];
  assert.deepEqual(filterEdgeEvents(rows, { cameraId: 'c2' }).map((row) => row.event_id), ['b']);
  assert.deepEqual(filterEdgeEvents(rows, { outcome: 'known' }).map((row) => row.event_id), ['a']);
});

// ── Policy and cameras ──────────────────────────────────────────────────
test('policy validation mirrors the backend contract', () => {
  const base = policyFormFromDevice({ alert_start: '22:00:00', alert_end: '06:00:00' });
  assert.equal(base.alert_start, '22:00');
  assert.deepEqual(validatePolicy(base).payload, {
    t_high: 0.4, t_low: 0.28, margin: 0.05, night_t_high: null, night_t_low: null, night_margin: null,
    restricted: false, alert_start: '22:00', alert_end: '06:00', shadow_mode: true,
  });
  assert.ok(validatePolicy({ ...base, t_high: '0.9' }).errors.t_high);
  assert.ok(validatePolicy({ ...base, t_low: '0.4' }).errors.t_low, 't_low must be below t_high');
  assert.ok(validatePolicy({ ...base, margin: '0.31' }).errors.margin);
  assert.ok(validatePolicy({ ...base, alert_end: '24:00' }).errors.alert_end);
  const night = validatePolicy({ ...base, night_enabled: true, night_t_high: '0.5', night_t_low: '', night_margin: '0.05' });
  assert.ok(night.errors.night_t_low, 'night thresholds are all set or all null');
  const nightOk = validatePolicy({ ...base, night_enabled: true, night_t_high: '0.5', night_t_low: '0.3', night_margin: '0.05' });
  assert.deepEqual([nightOk.payload.night_t_high, nightOk.payload.night_t_low, nightOk.payload.night_margin], [0.5, 0.3, 0.05]);
  assert.equal(toHourMinute('bad', '06:00'), '06:00');
});

test('only enabled entrance, interior, exit and attendance cameras can host an edge device', () => {
  const cameras = ['entrance', 'interior', 'exit', 'attendance', 'parking'].map((purpose) => ({ id: purpose, purpose, enabled: true }));
  cameras.push({ id: 'off', purpose: 'entrance', enabled: false });
  assert.deepEqual(edgeEligibleCameras(cameras).map((camera) => camera.id), ['entrance', 'interior', 'exit', 'attendance']);
});

// ── Source contracts ────────────────────────────────────────────────────
test('the one-time device secret is never persisted in browser storage', () => {
  for (const path of EDGE_SOURCES) {
    assert.doesNotMatch(read(path), /localStorage|sessionStorage|indexedDB|useStickyState/, `${path} must not persist edge data`);
  }
  const dialog = read('../src/components/edge/EdgeRegisterDialog.jsx');
  assert.match(dialog, /shown <strong>only once<\/strong>/);
  assert.match(dialog, /cannot be displayed again/);
  assert.match(dialog, /navigator\.clipboard\.writeText/);
  assert.match(dialog, /const close = \(\) => \{[\s\S]*?setIssued\(null\)/, 'closing the dialog drops the secret');
});

test('edge UI uses similarity semantics, never confidence or certainty wording', () => {
  for (const path of EDGE_SOURCES) {
    const source = read(path);
    assert.doesNotMatch(source, /confidence/i, `${path} must say similarity, not confidence`);
    assert.doesNotMatch(source, /\b(?:verified|certain match)\b|100\s*%/i, `${path} must not imply certainty`);
  }
  assert.deepEqual(['known', 'unknown', 'review', 'spoof_suspected'].map(outcomeLabel), ['Known', 'Unknown', 'Review required', 'Spoof suspected']);
  assert.match(read('../src/components/edge/EdgePolicyDialog.jsx'), /Logs only, no alerts, until thresholds are calibrated/);
});

test('the stream uses fetch with a bearer header, abort cleanup and backoff', () => {
  const api = read('../src/edge-api.js');
  const hook = read('../src/hooks/useEdgeEventStream.js');
  assert.doesNotMatch(api + hook, /new EventSource/);
  assert.match(api, /Authorization', `Bearer \$\{token\}`/);
  assert.match(api, /getReader\(\)/);
  assert.match(hook, /new AbortController\(\)/);
  assert.match(hook, /controller\.abort\(\)/);
  assert.match(hook, /reconnectDelay\(attempt\)/);
  assert.match(hook, /mergeEdgeEvents\(current, events, MAX_LIVE_EVENTS\)/);
});

test('edge route and navigation are gated like the other security pages', () => {
  const app = read('../src/App.jsx');
  const sidebar = read('../src/components/Sidebar.jsx');
  assert.match(app, /'\/edge': 'Edge cameras'/);
  assert.match(app, /path="\/edge" element=\{<ProtectedRoute roles=\{\['org_admin', 'department_admin'\]\} module="security">/);
  assert.match(sidebar, /to: '\/edge', label: 'Edge cameras', Icon: Cpu, roles: \['org_admin', 'department_admin'\], module: 'security'/);
  const live = read('../src/components/edge/EdgeLiveEvents.jsx');
  assert.match(live, /aria-pressed=\{paused\}/);
  assert.match(live, /ledger-stack/, 'events stack as labelled records on narrow screens');
  assert.match(read('../src/components/edge/EdgeDevices.jsx'), /ConfirmModal/, 'revoke requires confirmation');
});
