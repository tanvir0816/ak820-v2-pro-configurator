'use strict';
/* Regression: renderer scripts share one browser global scope. A duplicate
 * top-level const (designs.js __exports vs protocol.js __exports) threw a
 * SyntaxError that killed designs.js, leaving the preset dropdown empty on
 * the the test PC (2026-12-23) while Node tests stayed green. Load the
 * scripts in index.html order into one vm context, like the browser does. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('renderer scripts load together in one global scope', () => {
  const root = path.join(__dirname, '..');
  const store = {};
  const sandbox = {
    console,
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
    },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const rel of ['src/protocol.js', 'src/designs.js', 'src/registry.js', 'renderer/layout.js']) {
    const code = fs.readFileSync(path.join(root, rel), 'utf8');
    vm.runInContext(code, sandbox, { filename: rel });
  }
  assert.ok(sandbox.AK820Protocol, 'protocol global');
  assert.ok(sandbox.AK820Designs, 'designs global');
  assert.ok(sandbox.AK820Layout, 'layout global');
  assert.ok(sandbox.AK820Registry, 'registry global');
  assert.strictEqual(sandbox.AK820Registry.PROFILES[0].id, 'ak820-v2-pro');
  assert.strictEqual(sandbox.AK820Designs.PRESETS.length, 9);
  assert.strictEqual(sandbox.AK820Designs.PRESETS[0].id, 'bangladesh-flag');
});
