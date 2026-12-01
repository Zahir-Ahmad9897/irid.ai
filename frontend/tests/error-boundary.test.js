import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isChunkLoadError } from '../src/lib/chunk-error.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('FR-UI-CRASH-001: pages and the root are wrapped in an error boundary that resets on navigation', () => {
  const app = read('../src/App.jsx');
  const main = read('../src/main.jsx');
  assert.match(app, /<ErrorBoundary resetKey=\{pathname\}>\s*<Suspense/, 'page routes must sit inside a resettable boundary');
  assert.match(main, /<ErrorBoundary>\s*<App \/>/, 'the root must have a last-resort boundary');
});

test('FR-UI-CRASH-001: boundary is announced, offers recovery and never shows error details', () => {
  const source = read('../src/components/ErrorBoundary.jsx');
  assert.match(source, /role="alert"/);
  assert.match(source, /getDerivedStateFromError/);
  assert.match(source, /resetKey !== this\.props\.resetKey/);
  assert.doesNotMatch(source, /error\.(message|stack)\s*}/, 'raw error text must not be rendered');
  assert.doesNotMatch(source, /fetch\(|sendBeacon/, 'errors must not be sent to a third party from here');
});

test('FR-UI-CRASH-001: stale-deployment chunk failures are recognised for a reload prompt', () => {
  assert.equal(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: /assets/x.js')), true);
  assert.equal(isChunkLoadError(new Error('Loading chunk 12 failed.')), true);
  assert.equal(isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'map')")), false);
  assert.equal(isChunkLoadError(null), false);
});
