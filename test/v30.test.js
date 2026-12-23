/* v3.0.0 final: normal-mode audit — no Read current, auto-load, plain copy. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('v3.0 lighting Read current is dev-only, effect auto-loads', () => {
  const html = read('renderer/index.html');
  assert.match(html, /id="readEffect" class="dev-only"/);
  assert.match(html, /Current effect loads automatically/);
  const app = read('renderer/app.js');
  assert.match(app, /name === 'lighting' && cmdDevice && !lightingLoaded/);
  assert.match(app, /await loadLightingFromKeyboard\(\); \/\/ current effect ready/);
  assert.match(app, /skipConfirm: !developerMode \}\);\n  if \(done\) \{ lightingLoaded = true; \$\('lightingStatus'\)\.textContent = '✅ Lighting applied\.'/);
});

test('v3.0 version + logo + no always-confirm checkbox', () => {
  assert.equal(JSON.parse(read('package.json')).version, '3.0.0');
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.build.win.icon, 'build/icon.png');
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'build/icon.png')));
  const html = read('renderer/index.html');
  assert.match(html, /v3\.0\.0/);
  assert.match(html, /logo-img" src="\.\.\/build\/icon\.png"/);
  assert.doesNotMatch(html, /confirmWrites/);
  assert.match(read('README.md'), /AK820-Configurator-3\.0\.0-x64\.exe/);
  assert.match(read('CHANGELOG.md'), /## 3\.0\.0/);
});
