const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => JSON.parse(fs.readFileSync(path.join(__dirname, file), 'utf8'));
const routes = read('phase1-route-evidence.json');
const specimens = read('phase1-foundation-evidence.json');
const baseline = read('baseline-evidence.json');
const link = file => file.split(path.sep).join('/');
const state = entry => [entry.slug, entry.theme, entry.width, Boolean(entry.filled)].join('|');
const beforeImages = new Map(baseline.filter(entry => entry.file).map(entry => [state(entry), entry.file]));
const groups = Map.groupBy(routes, entry => entry.slug);
const widths = [320, 360, 768, 1280, 1536];
const themes = ['light', 'dark'];
const matrix = themes.flatMap(theme => widths.map(width => `${theme}|${width}`)).sort();

function verifyPng(file, width) {
  const png = fs.readFileSync(path.join(__dirname, file));
  assert.equal(png.subarray(1, 4).toString(), 'PNG', file);
  assert.equal(png.readUInt32BE(16), width, file);
}

const lines = ['# Phase 1 image index', '', '## Primitives', '',
  'Captured from the local Chrome specimen. The open dialog and button interaction samples are crops of the same rendered components.',
  '', '| Width | Light | Dark |', '| --- | --- | --- |'];
assert.equal(specimens.length, 10);
for (const width of widths.slice(1)) {
  const links = themes.map(theme => {
    const entry = specimens.find(record => record.width === width && record.theme === theme);
    const file = 'screens/foundations/' + entry.file;
    verifyPng(file, width);
    return `[${theme}](${file})`;
  });
  lines.push(`| ${width} px | ${links.join(' | ')} |`);
}
lines.push('', '## Existing routes', '',
  'Shared foundations are visible on the existing routes below. Before and after images use matching viewport widths, roles, themes and fixture states.',
  '', 'See [route evidence](phase1-route-evidence.json) for keyboard and render samples at every measured width.', '');

let matched = 0;
assert.equal(groups.size, 37);
for (const [slug, entries] of groups) {
  const base = entries.filter(entry => !entry.filled);
  assert.deepEqual(base.map(entry => `${entry.theme}|${entry.width}`).sort(), matrix, slug);
  lines.push(`### ${slug}`, '', `[${slug} image folder](screens/${slug}/)`, '',
    '| Viewport | State | Before | After |', '| --- | --- | --- | --- |');
  for (const entry of entries.filter(record => record.file)) {
    const before = beforeImages.get(state(entry));
    assert.ok(before, 'Missing Phase 0 image for ' + state(entry));
    verifyPng(before, entry.width);
    verifyPng(entry.file, entry.width);
    lines.push(`| ${entry.width} px, ${entry.theme} | ${entry.filled ? 'Populated fixture' : 'Default fixture'} | [Before](${link(before)}) | [After](${link(entry.file)}) |`);
    matched++;
  }
  lines.push('');
}
assert.equal(matched, beforeImages.size, 'Every indexed baseline image has a Phase 1 match');
fs.writeFileSync(path.join(__dirname, 'PHASE1-SCREENS.md'), lines.join('\n'));
console.log(`${groups.size} routes or role views, ${routes.length} route observations, ${matched} matched image pairs, and 8 specimen PNGs validated.`);
