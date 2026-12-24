'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const css = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'style.css'), 'utf8');
const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');

test('keyboard keys are fluid: zero basis/min-width so rows never wrap or overflow', () => {
  assert.match(css, /\.key\{flex:1 1 0;min-width:0;/);
  assert.match(css, /\.key \.klabel\{[^}]*text-overflow:ellipsis/);
  assert.match(css, /body\{[^}]*overflow-x:hidden/);
  assert.match(css, /\.content\{[^}]*overflow-x:hidden/);
});

test('breakpoints: icon rail then top bar, cards stack, picker wraps', () => {
  assert.match(css, /@media \(max-width:1080px\)\{[\s\S]*?\.sidebar\{width:84px/);
  assert.match(css, /@media \(max-width:860px\)\{[\s\S]*?\.shell\{flex-direction:column\}/);
  assert.match(css, /@media \(max-width:860px\)[\s\S]*?nav#tabs\{flex-direction:row;flex-wrap:wrap/);
  assert.match(css, /\.grid2\{[^}]*minmax\(min\(340px,100%\),1fr\)/);
  assert.match(css, /\.picker-grid\{display:flex;flex-wrap:wrap/);
});

test('electron window is resizable down to small windows', () => {
  assert.match(main, /minWidth: 820, minHeight: 560, resizable: true/);
});

test('v2.4 palette: one accent, no clashing multi-accent gradients', () => {
  assert.match(css, /--accent:#6e7cff/);
  assert.doesNotMatch(css, /--accent2|--accent3|radial-gradient/);
  assert.match(css, /\.panel\{[^}]*padding:32px/);
  assert.match(css, /\.card\{[^}]*padding:24px/);
});

test('v2.4 picker Apply is in a sticky top bar, no scrolling to reach it', () => {
  assert.match(css, /\.picker-bar\{position:sticky;top:12px/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
  assert.ok(html.indexOf('id="pickerApply"') < html.indexOf('id="pickerGroups"'),
    'Apply button comes before the options list');
  assert.ok(html.indexOf('id="pickerSearch"') < html.indexOf('id="pickerGroups"'));
  assert.doesNotMatch(html, /picker-foot/);
});

test('v2.4.1 connection card: dot+title+sub, one-line profile, equal buttons', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
  assert.match(html, /id="connTitle"/);
  assert.match(html, /id="connSub"/);
  assert.match(html, /class="conn-actions"/);
  assert.match(css, /\.conn-dot\{[^}]*border-radius:50%/);
  assert.match(css, /\.conn-sub\{[^}]*text-overflow:ellipsis/);
  assert.match(css, /\.profile-badge\{[^}]*white-space:nowrap;overflow:hidden;text-overflow:ellipsis/);
  assert.doesNotMatch(css, /\.profile-badge\{[^}]*border-radius:999px/);
  assert.match(css, /\.conn-actions\{display:grid;grid-template-columns:1fr 1fr/);
  assert.match(css, /\.conn-actions #connectBtn\{grid-column:1\/-1\}/);
  // rail hides sub/profile; top bar lays actions in a row
  assert.match(css, /@media \(max-width:1080px\)[\s\S]*?\.conn-sub,\.profile-badge,\.meta\{display:none\}/);
  assert.match(css, /@media \(max-width:860px\)[\s\S]*?\.conn-actions\{display:flex/);
});

test('v2.4.2 screen clock sync copy is minimal: Sync clock / Synced', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  assert.match(html, /id="syncClock"[^>]*>Sync clock<\/button>/);
  assert.doesNotMatch(html, /Sets the keyboard clock to this computer’s time/);
  assert.match(app, /'✅ Synced' : '❌ Sync failed'/);
  assert.doesNotMatch(app, /Clock sync sent/);
  // v3.3.3: clock sync is one-click, no confirm on any keyboard
  assert.doesNotMatch(app, /window\.confirm\('Sync keyboard clock/);
});

test('v2.4.3 per-key toolbar: Save as preset replaces Rainbow fill, no row Apply', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  assert.doesNotMatch(html, /rainbowFill|Rainbow fill/);
  assert.doesNotMatch(app, /rainbowFill|Apply to keyboard|designApply/);
  // name input + Save as preset sit in the paint toolbar, before the board
  const toolbar = html.indexOf('id="clearAll"');
  assert.ok(toolbar < html.indexOf('id="designName"'), 'name input after Clear all in toolbar');
  assert.ok(html.indexOf('id="designName"') < html.indexOf('id="saveDesign"'));
  assert.ok(html.indexOf('id="saveDesign"') < html.indexOf('id="perKeyBoard"'),
    'Save as preset is in the toolbar above the board, not a card below');
  assert.doesNotMatch(html, /Save as my preset/);
  assert.match(html, /<h3>My presets<\/h3>/);
});

test('v2.6 system tab: normal mode Appearance + shared Keyboard controls (v3.3.2 locks normal)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
  const sys = html.slice(html.indexOf('id="tab-system"'), html.indexOf('id="tab-screen"'));
  assert.match(sys, /<h3>Appearance<\/h3>[\s\S]*id="themeDark"[\s\S]*id="themeLight"/);
  assert.match(sys, /Return rate \(polling\)[\s\S]*id="sysReportRate"/);
  assert.match(sys, /Key response time[\s\S]*id="sysKeyDelay"/);
  // Everything else lives in the dev-only card.
  const devCard = sys.slice(sys.indexOf('dev-only'));
  for (const id of ['sysSystemMode', 'sysPushButton',
    'sysNkro', 'sysWakeup', 'systemRead', 'systemRestore'])
    assert.ok(devCard.includes('id="' + id + '"'), id + ' is developer-mode only');
  const normalPart = sys.slice(0, sys.indexOf('dev-only'));
  assert.doesNotMatch(normalPart, /sysSystemMode|sysNkro|NKRO|wakeup/i);
  for (const id of ['sysLockWin','sysLockAltTab','sysLockAltF4'])
    assert.ok(!normalPart.includes('id="' + id + '"'), id + ' removed both keyboards v3.3.7');
});

test('v2.6 light theme: full light palette via body class, dark default', () => {
  assert.match(css, /body\.light-theme\{[^}]*--bg:#f4f5f8;[^}]*--panel:#ffffff;/);
  assert.match(css, /body\.light-theme\{[^}]*--text:#1c2130;[^}]*color-scheme:light;/);
  assert.match(css, /:root\{[\s\S]*?color-scheme:dark;/);
  // Surfaces/keys/buttons read variables, not hard-coded dark colours.
  assert.match(css, /\.key\{[^}]*var\(--key-top\).*var\(--key-bottom\)/);
  assert.match(css, /button:hover:not\(:disabled\)\{[^}]*background:var\(--hover\)/);
  assert.match(css, /\.theme-toggle button\.active\{[^}]*background:var\(--accent\)/);
});
