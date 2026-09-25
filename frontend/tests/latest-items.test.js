import test from 'node:test';
import assert from 'node:assert/strict';
import { latestItems, DEFAULT_PREVIEW_COUNT } from '../src/lib/latestItems.js';

test('collapsed lists show the latest three items', () => {
  const items = ['latest', 'second', 'third', 'older'];
  assert.equal(DEFAULT_PREVIEW_COUNT, 3);
  assert.deepEqual(latestItems(items, false), ['latest', 'second', 'third']);
});

test('expanded lists show every item', () => {
  const items = ['latest', 'second', 'third', 'older'];
  assert.deepEqual(latestItems(items, true), items);
});
