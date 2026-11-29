const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const evidence = JSON.parse(fs.readFileSync(path.join(__dirname, 'baseline-evidence.json'), 'utf8'));
const groups = Map.groupBy(evidence, item => item.slug);
const captures = evidence.filter(item => item.file);
for (const item of evidence) {
  assert.ok(item.title, 'Missing heading at ' + item.slug);
  const expected = ['home', 'missing-route'].includes(item.slug) ? '/' : item.slug.startsWith('shell-') ? '/welcome' : '/' + item.slug;
  assert.equal(item.route, expected, 'Wrong page captured for ' + item.slug);
  if (item.file) {
    const png = fs.readFileSync(path.join(__dirname, item.file));
    assert.equal(png.toString('ascii', 1, 4), 'PNG');
    assert.equal(png.readUInt32BE(16), item.width);
  }
}

const save = (filename, lines) => fs.writeFileSync(path.join(__dirname, filename), lines.join('\n') + '\n');
const escape = text => String(text || '').replace(/\s+/g, ' ').replaceAll('|', '\\|');
const screens = ['# Phase 0 images', '',
  '2026-11-29. Chrome rendered the original app with synthetic accounts and local fixture responses. “Sparse” describes a baseline with mostly empty lists or setup data. “Idle” describes a form, landing or camera view before interaction. The filled examples include the synthetic schedule, event sample and role home screens. Captures show the first viewport.', '',
  '| Page or role | 360 px light | 768 px light | 1280 px light | 1280 px dark |',
  '| --- | --- | --- | --- | --- |'];
const consoleLog = ['# Browser console and network', '',
  '2026-11-29. Browser Runtime and Network events were examined per capture, including console warnings and errors, JavaScript exceptions, failed transport and HTTP 4xx/5xx responses. Request paths are logged without headers, queries or bodies. The final captures use local fixtures. The initial OBE fixture failure and direct-entry redirects are recorded in ISSUES.md.', '',
  '| Page or role | Observed browser warnings, errors or failed requests | Local API paths observed |',
  '| --- | --- | --- |'];
const a11y = ['# Baseline accessibility', '',
  '2026-11-29. Chrome sampled Tab order in the 320 px viewport with reduced motion enabled. Each row records the first main controls reached within 30 tabs. A repeated target can occur when focus cycles through a page with few controls. Visible focus refers to a computed outline or box shadow. The check covers document overflow and the initial screen only. Full task completion, dialogs, field errors, local table scrolling, touch targets and filled content need workflow-specific checks. [WCAG 2.2](https://www.w3.org/TR/WCAG22/)', '',
  '| Page or role | 320 px reflow | Main controls reached using Tab | Measured token sets |',
  '| --- | --- | --- | --- |'];

function luminance(hex) {
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    .reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
}
function contrast(colorA, colorB) {
  const values = [luminance(colorA), luminance(colorB)].sort((a, b) => b - a);
  return ((values[0] + 0.05) / (values[1] + 0.05)).toFixed(2) + ':1';
}

for (const [slug, items] of groups) {
  const label = items[0].title + (slug.startsWith('shell-') || slug === 'missing-route' ? ' (' + slug + ')' : '');
  const linkGroup = (width, theme) => items.filter(item => item.width === width && item.theme === theme && item.file)
    .map(item => '[' + path.basename(item.file).split('-')[1] + '](' + item.file.replaceAll('\\', '/') + ')').join(' · ') || '—';
  screens.push('| ' + escape(label) + ' | ' + [linkGroup(360, 'light'), linkGroup(768, 'light'), linkGroup(1280, 'light'), linkGroup(1280, 'dark')].join(' | ') + ' |');
  const events = [...new Set(items.flatMap(item => item.console))];
  const api = [...new Set(items.flatMap(item => item.api))];
  consoleLog.push('| ' + slug + ' | ' + (events.map(escape).join('<br>') || 'None observed') + ' | ' + api.map(item => '`' + escape(item) + '`').join('<br>') + ' |');
  const phone = items.filter(item => item.width === 320);
  const controls = phone.map(item => {
    const sample = [...new Set(item.focus.filter(step => step.main).map(step => escape(step.control) + (step.visible ? ' (visible)' : ' (no indicator found)')))];
    return (item.filled ? 'Filled: ' : '') + (sample.join(' → ') || 'No main control reached');
  }).join('<br>');
  a11y.push('| ' + slug + ' | ' + (phone.every(item => item.overflow <= 0) ? 'No page overflow' : 'Overflow') + ' | ' + controls
    + ' | ' + [...new Set(items.map(item => item.theme))].map(theme => '[' + theme + '](#' + theme + '-token-contrast)').join(', ') + ' |');
}

for (const theme of ['light', 'dark']) {
  const values = Object.fromEntries(evidence.find(item => item.theme === theme).colors);
  a11y.push('', '## ' + theme + ' token contrast', '',
    '| Pair | Colors | Ratio |', '| --- | --- | --- |');
  for (const [label, foreground, background] of [
    ['Body on canvas', '--on-surface', '--bg-color'], ['Secondary on canvas', '--on-surface-variant', '--bg-color'],
    ['Muted on canvas', '--on-surface-muted', '--bg-color'], ['Body on raised surface', '--on-surface', '--surface-elevated'],
    ['Secondary on raised surface', '--on-surface-variant', '--surface-elevated'], ['Muted on raised surface', '--on-surface-muted', '--surface-elevated'],
    ['Primary button text', '--on-primary-text', '--accent-primary'], ['Focus ring on canvas', '--accent-primary', '--bg-color'],
    ['Focus ring on raised surface', '--accent-primary', '--surface-elevated'],
  ]) {
    const colors = [values[foreground], values[background]];
    a11y.push('| ' + label + ' | ' + colors.join(' / ') + ' | ' + contrast(...colors) + ' |');
  }
}
a11y.push('', 'Shared token ratios apply where the matching tokens are actually used. Component-specific foreground and background pairs, including blended status surfaces, will be measured in the page passes.');
save('SCREENS.md', screens);
save('CONSOLE.md', consoleLog);
save('A11Y.md', a11y);
console.log(groups.size + ' route or role entries, ' + captures.length + ' indexed PNGs checked, ' + evidence.filter(item => item.width === 320).length + ' narrow-screen records.');
