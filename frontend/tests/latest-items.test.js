import test from 'node:test';
import assert from 'node:assert/strict';
import { latestItems, DEFAULT_PREVIEW_COUNT, LOAD_MORE_COUNT } from '../src/lib/latestItems.js';

test('collapsed lists show the latest three items', () => {
  const items = ['latest', 'second', 'third', 'older'];
  assert.equal(DEFAULT_PREVIEW_COUNT, 3);
  assert.deepEqual(latestItems(items), ['latest', 'second', 'third']);
});

test('each See more step reveals ten additional items without skipping records', () => {
  const items = Array.from({ length: 25 }, (_, index) => index);
  assert.equal(LOAD_MORE_COUNT, 10);
  assert.deepEqual(latestItems(items, DEFAULT_PREVIEW_COUNT + LOAD_MORE_COUNT), items.slice(0, 13));
  assert.deepEqual(latestItems(items, DEFAULT_PREVIEW_COUNT + 2 * LOAD_MORE_COUNT), items.slice(0, 23));
  assert.deepEqual(latestItems(items, DEFAULT_PREVIEW_COUNT + 3 * LOAD_MORE_COUNT), items);
});
