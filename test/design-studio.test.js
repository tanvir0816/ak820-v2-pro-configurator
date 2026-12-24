'use strict';
/* Design Studio flow regression harness (v1.3.3).
 * Loads protocol/designs/layout/app into one vm context with a DOM stub
 * built from renderer/index.html ids and a fake wired HID keyboard that
 * answers AA reads/writes from in-memory blocks (effect read-back
 * normalised like the author's firmware: byte4/tail 00, per-key mode
 * 0x80 reads as 0, rainbow byte forced to 1).
 * Simulates: preset -> save -> restart -> load saved preset -> main
 * Apply -> Apply again. This is the flow the owner reported broken on 2026-12-23
 * ("ekbar save korle pore ar kora jayna apply"). */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

class El {
  constructor(tag, doc) {
    this.tagName = (tag || 'div').toUpperCase();
    this.ownerDocument = doc;
    this.children = []; this.parent = null;
    this.listeners = {}; this.dataset = {}; this.style = {};
    this.value = ''; this.checked = false; this.disabled = false;
    this.textContent = ''; this.title = ''; this.files = [];
    this.scrollTop = 0; this.scrollHeight = 0; this.id = '';
    this._classes = new Set(); this._html = '';
    const self = this;
    this.classList = {
      add: (...c) => c.forEach((x) => self._classes.add(x)),
      remove: (...c) => c.forEach((x) => self._classes.delete(x)),
      toggle: (c, force) => { if (force === undefined) force = !self._classes.has(c);
        if (force) self._classes.add(c); else self._classes.delete(c); return force; },
      contains: (c) => self._classes.has(c),
    };
  }
  get className() { return [...this._classes].join(' '); }
  set className(v) { this._classes = new Set(String(v).split(/\s+/).filter(Boolean)); }
  set innerHTML(v) {
    this._html = v; this.children = [];
    // Materialise simple child tags the renderer queries afterwards
    // (<strong>, <span class="ksub">, ...).
    for (const m of String(v).matchAll(/<(\w+)(?:\s+class="([^"]*)")?[^>]*>/g)) {
      const child = new El(m[1], this.ownerDocument);
      if (m[2]) child.className = m[2];
      this.appendChild(child);
    }
    if (v && !this.children.length) this.textContent = String(v).replace(/<[^>]+>/g, '');
  }
  get innerHTML() { return this._html; }
  appendChild(child) { child.parent = this; this.children.push(child); return child; }
  append(...kids) { kids.forEach((k) => this.appendChild(k)); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn); }
  async dispatch(type, event = {}) {
    event.target = event.target || this;
    event.preventDefault = event.preventDefault || (() => {});
    const results = [];
    for (const fn of this.listeners[type] || []) results.push(await fn(event));
    return results;
  }
  click() { return this.dispatch('click'); }
  focus() { this.ownerDocument.activeElement = this; }
  blur() { if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = null; }
  select() {}
  descendants() { const out = []; const walk = (el) => { for (const c of el.children) { out.push(c); walk(c); } }; walk(this); return out; }
  matches(sel) {
    if (sel.startsWith('.')) return this._classes.has(sel.slice(1));
    if (sel.startsWith('#')) return this.id === sel.slice(1);
    return this.tagName === sel.toUpperCase();
  }
  querySelector(sel) { return this.descendants().find((el) => el.matches(sel)) || null; }
  querySelectorAll(sel) { return this.descendants().filter((el) => el.matches(sel)); }
  closest(sel) {
    const parts = sel.trim().split(/\s+/);
    let el = this;
    while (el) {
      if (el.matches && el.matches(parts[parts.length - 1])) {
        if (parts.length === 1) return el;
        let anc = el.parent;
        while (anc) { if (anc.matches && anc.matches(parts[0])) return el; anc = anc.parent; }
      }
      el = el.parent;
    }
    return null;
  }
}

function makeDocument() {
  const html = fs.readFileSync(path.join(ROOT, 'renderer/index.html'), 'utf8');
  const byId = new Map();
  const doc = {
    body: null,
    createElement: (tag) => new El(tag, doc),
    getElementById: (id) => byId.get(id) || null,
    querySelector(sel) { return doc.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) {
      const all = [...byId.values()];
      const deep = [];
      for (const el of all) { deep.push(el, ...el.descendants()); }
      if (sel === '.tab') return deep.filter((el) => el._classes.has('tab'));
      if (sel === '.panel') return deep.filter((el) => el._classes.has('panel'));
      if (sel === '.mod:checked') return [];
      const board = sel.match(/^#(\w+) \.key$/);
      if (board) { const b = byId.get(board[1]); return b ? b.descendants().filter((el) => el._classes.has('key')) : []; }
      const attr = sel.match(/^\[data-([\w-]+)\]$/);
      if (attr) {
        const key = attr[1].replace(/-(\w)/g, (_, c) => c.toUpperCase());
        return deep.filter((el) => el.dataset && key in el.dataset);
      }
      const keyBtn = sel.match(/^#(\w+) \[data-key-id="([^"]+)"\]$/);
      if (keyBtn) { const b = byId.get(keyBtn[1]);
        return b ? b.descendants().filter((el) => el.dataset.keyId === keyBtn[2]) : []; }
      return deep.filter((el) => el.matches(sel));
    },
    execCommand: () => true,
    _listeners: {},
    addEventListener(type, fn) { (doc._listeners[type] ||= []).push(fn); },
    async dispatchKey(type, code, target) {
      const e = { code, target: target || doc.activeElement, repeat: false,
        _prevented: false, preventDefault() { this._prevented = true; }, stopPropagation() {} };
      for (const fn of doc._listeners[type] || []) await fn(e);
    },
  };
  doc.body = new El('body', doc);
  for (const m of html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"([^>]*)>/g)) {
    const el = new El(m[1], doc);
    el.id = m[2];
    const cls = (m[0].match(/class="([^"]*)"/) || [])[1];
    if (cls) el.className = cls;
    if (/\bdisabled\b/.test(m[0])) el.disabled = true;
    if (/\bchecked\b/.test(m[0])) el.checked = true;
    const val = (m[0].match(/value="([^"]*)"/) || [])[1];
    if (val !== undefined) el.value = val;
    byId.set(el.id, el);
  }
  // Tab buttons (no ids in the HTML).
  for (const m of html.matchAll(/<button[^>]*data-tab="([^"]+)"[^>]*>/g)) {
    const b = new El('button', doc);
    b.className = (m[0].match(/class="([^"]*)"/) || [])[1] || 'tab';
    b.dataset.tab = m[1];
    byId.set('tabbtn-' + m[1], b);
  }
  return doc;
}

function makeKeyboard(opts = {}) {
  const blocks = {
    0x10: new Uint8Array(48), 0x11: new Uint8Array(56),
    0x13: Uint8Array.from([11, 255, 255, 255, 0, 0, 0, 0, 1, 6, 3, 0, 0, 0, 0, 0]),
    0x12: new Uint8Array(512), 0x16: new Uint8Array(512),
    0x14: new Uint8Array(512), 0x15: new Uint8Array(912),
    0x1c: new Uint8Array(512), 0x33: new Uint8Array(512),
  };
  blocks[0x10][17] = 79; // battery
  const writeToRead = { 0x22: 0x12, 0x26: 0x16, 0x23: 0x13, 0x24: 0x14, 0x25: 0x15, 0x21: 0x11 };
  const dev = {
    productName: 'AJAZZ KEYBOARD', vendorId: 0x0c45, productId: 0x80b1, opened: false,
    collections: [{ usagePage: 0xff68, usage: 0x0061,
      inputReports: [{ reportId: 0 }], outputReports: [{ reportId: 0 }], featureReports: [] }],
    listeners: [], writes: [],
    async open() { this.opened = true; },
    async close() { this.opened = false; },
    addEventListener(type, fn) { if (type === 'inputreport') this.listeners.push(fn); },
    removeEventListener(type, fn) { this.listeners = this.listeners.filter((f) => f !== fn); },
    async sendReport(_id, req) {
      const cmd = req[1], len = req[2], addr = req[3] | (req[4] << 8);
      const reply = new Uint8Array(64);
      reply[0] = 0x55; reply[1] = cmd; reply[2] = len; reply[3] = req[3]; reply[4] = req[4];
      if (blocks[cmd]) {
        reply.set(blocks[cmd].slice(addr, addr + len), 8);
      } else if (writeToRead[cmd]) {
        const data = req.slice(8, 8 + len);
        if (!(opts.failKeymapWrite && cmd === 0x22)) reply.set(data, 8); // echo verbatim (or corrupted)
        const stored = Uint8Array.from(data);
        if (cmd === 0x23) { // firmware normalisation observed on the unit
          if (stored[0] === 0x80) stored[0] = 20; // 2026-12-23 hardware: 128 -> 20
          stored[4] = 0; stored[14] = 0; stored[15] = 0;
          stored[8] = 1; // rainbow/colorMode forced on
          if (opts.normalizeSpeedInPerKey && data[0] === 0x80) stored[10] = 0;
        }
        if (!(opts.failKeymapWrite && cmd === 0x22)) blocks[writeToRead[cmd]].set(stored, addr); // failed write does not land
        dev.writes.push({ cmd, addr, len });
      } else if (cmd === 0x34) {
        reply.set(req.slice(8, 8 + len), 8);
      }
      queueMicrotask(() => {
        for (const fn of [...dev.listeners])
          fn({ reportId: 0, data: new DataView(reply.buffer.slice(0)) });
      });
    },
  };
  return { dev, blocks };
}

function boot(storage, keyboard) {
  const document = makeDocument();
  let dateOffset = 0;
  class FakeDate extends Date { static now() { return Date.now() + dateOffset; } }
  const sandbox = {
    console, document, localStorage: storage, Date: FakeDate, btoa, atob, performance,
    setTimeout, clearTimeout, queueMicrotask,
    navigator: { hid: {
      requestDevice: async () => [keyboard.dev],
      getDevices: async () => [keyboard.dev],
      addEventListener: () => {},
    } },
    confirm: () => { sandbox._confirms = (sandbox._confirms || 0) + 1; return true; },
    addEventListener: () => {},
    Blob: class {}, URL: { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const rel of ['src/protocol.js', 'src/designs.js', 'src/registry.js', 'renderer/layout.js', 'renderer/app.js'])
    vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), sandbox, { filename: rel });
  return { sandbox, document, $: (id) => document.getElementById(id),
    skipSettle: () => { dateOffset += 10000; } };
}
function makeStorage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k), _map: map };
}
const tick = () => new Promise((r) => setTimeout(r, 20));
async function connect(app) {
  await app.$('connectBtn').click();
  await tick();
  app.skipSettle();
}

test('design studio: preset -> save -> restart -> load saved preset -> main Apply twice', async () => {
  const storage = makeStorage();
  const kb = makeKeyboard();

  // Session 1: load preset offline, save it.
  let app = boot(storage, kb);
  assert.strictEqual(app.$('presetSel').children.length, 1, 'built-in optgroup only before saving');
  assert.strictEqual(app.$('presetSel').children[0].children.length, 4, 'built-in presets populated');
  app.$('presetSel').value = 'bangladesh-flag';
  await app.$('applyPreset').click();
  app.$('designName').value = 'My flag';
  await app.$('saveDesign').click();
  assert.match(app.$('perKeyStatus').textContent, /saved/);
  assert.strictEqual(JSON.parse(storage.getItem('ak820.designs')).length, 1);

  // Session 2 (restart): saved preset row offers Load + Delete only —
  // no per-row "Apply to keyboard"; applying is the main Apply button.
  app = boot(storage, kb);
  const rows = app.$('designList').children;
  assert.strictEqual(rows.length, 1, 'saved design listed after restart');
  const rowBtns = rows[0].descendants().filter((el) => el.tagName === 'BUTTON');
  assert.deepStrictEqual(rowBtns.map((b) => b.textContent), ['Load onto canvas', 'Delete'],
    'saved preset row has Load + Delete, no Apply to keyboard');
  await rowBtns[0].click();
  assert.match(app.$('perKeyStatus').textContent, /on canvas/);

  await connect(app);
  assert.strictEqual(app.$('applyPerKey').disabled, false, 'main Apply enabled after connect');
  await app.$('applyPerKey').click();
  await tick();
  assert.match(app.$('perKeyStatus').textContent, /applied/i, 'first main apply succeeds\n' + app.$('probeOut').textContent);
  assert.strictEqual(app.$('gateBanner').classList.contains('hidden'), true, 'gate stays open');
  const litAfterFirst = kb.blocks[0x14].filter((v, i) => i % 4 !== 0 && v !== 0).length;
  assert.ok(litAfterFirst > 100, 'colour table written to keyboard');

  // Apply again (same design): must still work, gate must stay open.
  await app.$('applyPerKey').click();
  await tick();
  assert.match(app.$('perKeyStatus').textContent, /applied/i, 'second apply succeeds');
  assert.strictEqual(app.$('gateBanner').classList.contains('hidden'), true, 'gate still open after re-apply');
  assert.strictEqual(app.$('applyPerKey').disabled, false, 'main Apply still enabled');
});

test('design studio: effect-mode read-back normalisation does not brick Apply', async () => {
  const storage = makeStorage();
  const kb = makeKeyboard({ normalizeSpeedInPerKey: true });
  const app = boot(storage, kb);
  app.$('presetSel').value = 'heart';
  await app.$('applyPreset').click();
  await connect(app);
  await app.$('applyPerKey').click();
  await tick();
  // Colours verified; mode switch read-back differs (speed normalised in
  // per-key mode). That must surface, not close the write gate forever.
  assert.strictEqual(app.$('gateBanner').classList.contains('hidden'), true,
    'gate not bricked by mode-switch normalisation');
  assert.strictEqual(app.$('applyPerKey').disabled, false, 'can apply again');
  await app.$('applyPerKey').click();
  await tick();
  assert.strictEqual(app.$('gateBanner').classList.contains('hidden'), true, 'gate still open');
});

test('design studio: drag-paint paints only touched keys, no full re-render', async () => {
  const storage = makeStorage();
  const kb = makeKeyboard();
  const app = boot(storage, kb);
  const board = app.$('perKeyBoard');
  const keys = board.descendants().filter((el) => el._classes.has('key'));
  assert.ok(keys.length >= 80);
  app.$('paintColor').value = '#ff0000';
  const target = keys.find((el) => el.dataset.keyId === 'r2c5');
  await board.dispatch('pointerdown', { target, buttons: 1 });
  assert.strictEqual(target.style.background, '#ff0000');
  const other = keys.find((el) => el.dataset.keyId === 'r2c6');
  await board.dispatch('pointerover', { target: other, buttons: 1 });
  assert.strictEqual(other.style.background, '#ff0000');
  // A key painted earlier keeps its colour (no full-board wipe).
  assert.strictEqual(target.style.background, '#ff0000');
});

test('right-side slot probe: scan -> write F-keys -> arrivals -> restore exact original', async () => {
  const storage = makeStorage();
  storage.setItem('ak820.verifiedAnchors', JSON.stringify(
    { 'Caps (r3c0)': 48, 'Esc (r0c0)': 0, 'Space (r5c3)': 83, 'A (r3c1)': 49 }));
  const kb = makeKeyboard();
  const observed = [[13, 0x4c], [29, 0x53], [30, 0x54], [45, 0x5f], [46, 0x60],
    [60, 0x31], [61, 0x5c], [76, 0x28], [77, 0x59], [88, 0x50]];
  for (const [slot, usage] of observed) kb.blocks[0x12].set([0x02, 0, usage, 0], slot * 4);
  const original = Uint8Array.from(kb.blocks[0x12]);
  const app = boot(storage, kb);
  assert.match(app.$('wizardHint').textContent, /4 anchors verified/,
    'wizard text reflects verified state, not hypothesis/locked');
  assert.strictEqual(app.$('slotGate').innerHTML, '', 'no remap-ready banner in normal mode');
  assert.strictEqual(app.$('slotGate').classList.contains('hidden'), true);
  await connect(app);

  await app.$('probeScan').click();
  await tick();
  assert.match(app.$('probeStatus').textContent, /slot 60: \\ \| \(0x31\) -> F13/);
  assert.match(app.$('probeStatus').textContent, /slot 13: Delete.*protected/);
  assert.strictEqual(app.$('probeWrite').disabled, false);
  assert.deepStrictEqual(kb.blocks[0x12], original, 'scan is read-only');

  await app.$('probeWrite').click();
  await tick(); await tick();
  assert.strictEqual(kb.blocks[0x12][60 * 4 + 2], 0x68, 'slot 60 now F13');
  assert.strictEqual(kb.blocks[0x12][76 * 4 + 2], 0x69, 'slot 76 now F14');
  assert.strictEqual(kb.blocks[0x12][13 * 4 + 2], 0x4c, 'protected Del slot untouched');
  assert.strictEqual(app.$('probeBanner').classList.contains('hidden'), false, 'active banner shown');
  assert.strictEqual(app.$('probeGlobalBanner').classList.contains('hidden'), false,
    'global banner warns even outside Keys tab');
  assert.strictEqual(app.$('probeRestore').disabled, false);

  await app.$('keyTest').dispatch('keydown', { key: 'F14', code: 'F14' });
  await app.$('keyTest').dispatch('keydown', { key: 'Enter', code: 'Enter' });
  assert.match(app.$('probeResults').textContent, /F14 \(F14\) = slot 76/);
  assert.match(app.$('probeResults').textContent, /Enter \(Enter\) — normal key/);
  const persisted = JSON.parse(storage.getItem('ak820.slotProbe'));
  assert.strictEqual(persisted.active, true);
  assert.strictEqual(persisted.arrivals.length, 2, 'arrivals persisted in localStorage');

  await app.$('probeRestore').click();
  await tick(); await tick();
  assert.deepStrictEqual(kb.blocks[0x12], original, 'original keymap restored exactly');
  assert.strictEqual(app.$('probeBanner').classList.contains('hidden'), true);
  assert.strictEqual(app.$('probeGlobalBanner').classList.contains('hidden'), true);
  assert.match(app.$('probeStatus').textContent, /restored and verified — keys are back/);
  assert.strictEqual(JSON.parse(storage.getItem('ak820.slotProbe')).restored, true);
});

test('developer mode: default off hides dev UI, toggle persists, log still records', async () => {
  const storage = makeStorage();
  const kb = makeKeyboard();
  let app = boot(storage, kb);
  // Default OFF: no body class, checkbox unchecked, dev nodes present but dev-only.
  assert.strictEqual(app.document.body.classList.contains('developer-mode'), false);
  assert.strictEqual(app.$('developerMode').checked, false);
  assert.strictEqual(app.$('tabbtn-device').classList.contains('dev-only'), true, 'log tab dev-only');
  assert.strictEqual(app.$('tab-device').classList.contains('dev-only'), true, 'log panel dev-only');
  assert.strictEqual(app.$('deviceMeta').classList.contains('dev-only'), true);
  assert.ok(app.$('probeOut'), 'log node stays in DOM while hidden');
  assert.ok(app.$('wizardTest') && app.$('probeScan'), 'wizard/probe nodes stay in DOM');
  assert.match(app.$('probeOut').textContent, /v3.4.1 ready/, 'log records in normal mode');
  assert.ok(app.$('slotGate').innerHTML === '' || /locked for this keyboard/.test(app.$('slotGate').innerHTML), 'no remap-ready line in normal mode');

  // Toggle ON: body class + persistence.
  app.$('developerMode').checked = true;
  await app.$('developerMode').dispatch('change');
  assert.strictEqual(app.document.body.classList.contains('developer-mode'), true);
  assert.strictEqual(JSON.parse(storage.getItem('ak820.developerMode')), true);

  // Restart: still on.
  app = boot(storage, kb);
  assert.strictEqual(app.document.body.classList.contains('developer-mode'), true, 'persisted on');
  assert.strictEqual(app.$('developerMode').checked, true);

  // Go to Device & log, then toggle OFF: must land back on Keys.
  await app.$('tabbtn-device').click();
  assert.strictEqual(app.$('tab-device').classList.contains('hidden'), false);
  app.$('developerMode').checked = false;
  await app.$('developerMode').dispatch('change');
  assert.strictEqual(app.document.body.classList.contains('developer-mode'), false);
  assert.strictEqual(app.$('tab-device').classList.contains('hidden'), true, 'log panel hidden again');
  assert.strictEqual(app.$('tab-keys').classList.contains('hidden'), false, 'switched to Keys');
  assert.strictEqual(app.$('tabbtn-keys').classList.contains('active'), true);
  assert.strictEqual(JSON.parse(storage.getItem('ak820.developerMode')), false);
});

function assignIndex(app, name) {
  const idx = app.$('assignSel').children.flatMap((g) => g.children)
    .findIndex((o) => o.textContent === name);
  assert.ok(idx >= 0, 'assignment option ' + name);
  return String(idx);
}
function boardKey(app, id) {
  return app.$('keyboard').descendants()
    .find((el) => el._classes.has('key') && el.dataset.keyId === id);
}

function pickerOption(app, name) {
  return app.$('pickerGroups').descendants()
    .find((el) => el._classes.has('picker-opt') && el.textContent === name);
}

test('normal mode: click key -> picker options -> Apply, no dropdown/stage/confirm', async () => {
  const storage = makeStorage();
  const kb = makeKeyboard();
  kb.blocks[0x12].set([0x02, 0, 0x04, 0], 49 * 4); // A slot currently sends A
  const app = boot(storage, kb);
  assert.strictEqual(app.document.body.classList.contains('developer-mode'), false);
  // Dropdown + staged-flow controls are developer-only in normal mode.
  for (const id of ['loadKeymap', 'applyKeymap', 'stagedList'])
    assert.strictEqual(app.$(id).classList.contains('dev-only'), true, id + ' dev-only');
  assert.strictEqual(app.$('assignPicker').classList.contains('hidden'), true, 'picker closed initially');
  await connect(app);
  await tick(); // keymap auto-loads on connect, no Load click
  assert.strictEqual(app.$('slotGate').innerHTML, '', 'no remap-ready banner in normal mode');
  assert.strictEqual(app.$('slotGate').classList.contains('hidden'), true);
  await boardKey(app, 'r3c1').click(); // A, slot 49 -> picker opens
  assert.strictEqual(app.$('assignPicker').classList.contains('hidden'), false, 'picker opens on key click');
  assert.match(app.$('pickerTitle').textContent, /A — choose/);
  assert.match(app.$('pickerCurrent').textContent, /Currently: A/);
  const groups = app.$('pickerGroups').descendants()
    .filter((el) => el._classes.has('picker-group'))
    .map((g) => g.children[0].textContent);
  for (const g of ['Letters', 'Numbers', 'F-keys', 'Navigation & editing', 'Media', 'Macros'])
    assert.ok(groups.includes(g), 'picker group ' + g + ' in ' + groups.join(','));
  assert.strictEqual(pickerOption(app, 'A').classList.contains('selected'), true,
    'current assignment highlighted');
  // Search narrows options.
  app.$('pickerSearch').value = 'volume';
  await app.$('pickerSearch').dispatch('input');
  assert.ok(pickerOption(app, 'Volume Up'), 'search finds Volume Up');
  assert.strictEqual(pickerOption(app, 'Z'), undefined, 'search hides non-matches');
  app.$('pickerSearch').value = '';
  await app.$('pickerSearch').dispatch('input');
  // Select Z, then Apply.
  await pickerOption(app, 'Z').click();
  assert.strictEqual(pickerOption(app, 'Z').classList.contains('selected'), true, 'choice highlighted');
  assert.strictEqual(pickerOption(app, 'A').classList.contains('selected'), false);
  assert.match(app.$('pickerChoice').textContent, /A → Z/);
  assert.strictEqual(app.$('pickerApply').disabled, false);
  const confirmsBefore = app.sandbox._confirms || 0;
  await app.$('pickerApply').click();
  await tick(); await tick();
  assert.strictEqual(kb.blocks[0x12][49 * 4 + 2], 0x1d, 'A slot now sends Z (usage 0x1d)');
  assert.strictEqual(app.sandbox._confirms || 0, confirmsBefore, 'no confirm dialog');
  assert.match(app.$('remapStatus').textContent, /A → Z applied/);
  assert.strictEqual(app.$('assignPicker').classList.contains('hidden'), true, 'picker closes when done');
  assert.strictEqual(boardKey(app, 'r3c1').querySelector('.ksub').textContent, 'Z',
    'key label updated');
  assert.strictEqual(app.$('gateBanner').classList.contains('hidden'), true, 'gate stays open');
  assert.strictEqual(app.$('restoreKeymap').disabled, false, 'Restore original available');
  // Restore is also one click in normal mode (no confirm).
  await app.$('restoreKeymap').click();
  await tick(); await tick();
  assert.strictEqual(kb.blocks[0x12][49 * 4 + 2], 0x04, 'A restored');
  assert.strictEqual(app.sandbox._confirms || 0, confirmsBefore, 'restore: no confirm either');
  assert.match(app.$('remapStatus').textContent, /restored/);
  // Cancel closes without writing.
  await boardKey(app, 'r3c1').click();
  assert.strictEqual(app.$('assignPicker').classList.contains('hidden'), false);
  await app.$('pickerCancel').click();
  assert.strictEqual(app.$('assignPicker').classList.contains('hidden'), true, 'Cancel closes picker');
});

test('normal mode: protected Fn key opens no picker and cannot be remapped', async () => {
  const storage = makeStorage();
  const kb = makeKeyboard();
  const app = boot(storage, kb);
  await connect(app);
  await boardKey(app, 'r5c5').click(); // Fn, protected
  assert.strictEqual(app.$('assignPicker').classList.contains('hidden'), true, 'no picker for Fn');
  assert.match(app.$('selectedKey').textContent, /can't be changed/);
  assert.strictEqual(kb.dev.writes.filter((w) => w.cmd === 0x22).length, 0, 'no keymap write sent');
});

test('normal mode: failed picker Apply shows plain error, picker stays, label reverts', async () => {
  const storage = makeStorage();
  const kb = makeKeyboard({ failKeymapWrite: true });
  kb.blocks[0x12].set([0x02, 0, 0x04, 0], 49 * 4);
  const app = boot(storage, kb);
  await connect(app);
  await tick();
  await boardKey(app, 'r3c1').click();
  await pickerOption(app, 'Z').click();
  await app.$('pickerApply').click();
  await tick(); await tick();
  assert.match(app.$('remapStatus').textContent, /didn't apply/);
  assert.strictEqual(app.$('assignPicker').classList.contains('hidden'), false, 'picker stays open');
  assert.strictEqual(pickerOption(app, 'Z').classList.contains('selected'), true,
    'chosen option still highlighted');
  assert.strictEqual(boardKey(app, 'r3c1').querySelector('.ksub').textContent, 'A',
    'label reverted to what the keyboard holds');
});

test('developer mode: staged remap flow still works exactly as before', async () => {
  const storage = makeStorage();
  storage.setItem('ak820.developerMode', 'true');
  const kb = makeKeyboard();
  const app = boot(storage, kb);
  assert.strictEqual(app.document.body.classList.contains('developer-mode'), true);
  await connect(app);
  await boardKey(app, 'r3c1').click(); // A, slot 49
  assert.strictEqual(app.$('assignPicker').classList.contains('hidden'), true,
    'picker does not open in developer mode');
  app.$('assignSel').value = assignIndex(app, 'B');
  await app.$('assignSel').dispatch('change'); // dropdown only; nothing written until stage+apply
  await tick();
  assert.strictEqual(kb.dev.writes.filter((w) => w.cmd === 0x22).length, 0,
    'picking alone writes nothing in developer mode');
  await app.$('stageAssign').click();
  assert.match(app.$('stagedList').textContent, /A \(slot 49\) → B/);
  assert.strictEqual(app.$('applyKeymap').disabled, false, 'Apply enabled after staging');
  const confirmsBefore = app.sandbox._confirms || 0;
  await app.$('applyKeymap').click();
  await tick(); await tick();
  assert.strictEqual(kb.blocks[0x12][49 * 4 + 2], 0x05, 'A slot now sends B (usage 0x05)');
  assert.strictEqual(app.sandbox._confirms || 0, confirmsBefore, 'dev staged apply: no confirm, same as Aula (v3.3.3)');
  assert.strictEqual(app.$('gateBanner').classList.contains('hidden'), true, 'gate stays open');
});

test('v2.4 custom presets: save as preset -> My presets -> load -> delete, persists', async () => {
  const storage = makeStorage();
  const kb = makeKeyboard();
  let app = boot(storage, kb);
  // Empty name is refused with a status prompt, nothing stored.
  app.$('presetSel').value = 'heart';
  await app.$('applyPreset').click();
  app.$('designName').value = '   ';
  await app.$('saveDesign').click();
  assert.match(app.$('perKeyStatus').textContent, /name/i);
  assert.strictEqual(storage.getItem('ak820.designs'), null);
  // Save with a name: appears under My presets and gets selected.
  app.$('designName').value = 'My heart';
  await app.$('saveDesign').click();
  assert.match(app.$('perKeyStatus').textContent, /Preset "My heart" saved/);
  const groups = app.$('presetSel').children;
  assert.strictEqual(groups.length, 2, 'built-in + My presets optgroups');
  assert.strictEqual(groups[1].label, 'My presets');
  assert.strictEqual(groups[1].children.length, 1);
  assert.strictEqual(app.$('presetSel').value, 'custom:My%20heart');
  assert.strictEqual(app.$('deletePreset').disabled, false, 'delete enabled for custom preset');
  // Duplicate name asks to overwrite (confirm stub accepts).
  await app.$('saveDesign').click();
  assert.match(app.$('perKeyStatus').textContent, /replaced previous/);
  assert.strictEqual(JSON.parse(storage.getItem('ak820.designs')).length, 1);
  // Restart: preset persists; loading it paints the canvas.
  app = boot(storage, kb);
  assert.strictEqual(app.$('presetSel').children.length, 2, 'My presets survive restart');
  app.$('presetSel').value = 'custom:My%20heart';
  await app.$('presetSel').dispatch('change');
  assert.strictEqual(app.$('deletePreset').disabled, false);
  await app.$('applyPreset').click();
  assert.match(app.$('perKeyStatus').textContent, /My preset "My heart" on canvas/);
  const painted = app.document.querySelectorAll('#perKeyBoard .key')
    .filter((b) => b._classes.has('painted'));
  assert.ok(painted.length >= 25, 'heart keys painted from custom preset: ' + painted.length);
  // Built-ins unchanged and delete disabled for them.
  app.$('presetSel').value = 'bangladesh-flag';
  await app.$('presetSel').dispatch('change');
  assert.strictEqual(app.$('deletePreset').disabled, true);
  // Delete the custom preset.
  app.$('presetSel').value = 'custom:My%20heart';
  await app.$('deletePreset').click();
  assert.match(app.$('perKeyStatus').textContent, /deleted/);
  assert.strictEqual(JSON.parse(storage.getItem('ak820.designs')).length, 0);
  assert.strictEqual(app.$('presetSel').children.length, 1, 'My presets group gone after delete');
});

test('macros 3-step: record (focus in name field) -> Save to keyboard -> list -> bind -> delete', async () => {
  const storage = makeStorage(); const kb = makeKeyboard();
  const app = boot(storage, kb);
  // Always-visible list + empty states before connecting.
  assert.match(app.$('macroList').innerHTML, /No macros yet/);
  assert.match(app.$('macroRecordList').innerHTML, /No keys recorded yet/);
  await connect(app); await tick(); await tick();
  // Auto-read on connect: empty list state, plain status.
  assert.match(app.$('macroStatus').textContent, /No macros on the keyboard yet/);
  assert.match(app.$('macroList').innerHTML, /No macros yet/);
  // Focus in the name field must not swallow recording.
  app.$('macroRecordName').focus();
  assert.strictEqual(app.document.activeElement, app.$('macroRecordName'));
  await app.$('macroRecord').click();
  assert.strictEqual(app.document.activeElement, null, 'Record blurs inputs');
  assert.match(app.$('macroRecordStatus').textContent, /Recording… press keys, then Stop/);
  for (const [type, code] of [
    ['keydown', 'ControlLeft'], ['keydown', 'KeyC'], ['keyup', 'KeyC'],
    ['keyup', 'ControlLeft'], ['keydown', 'F5'], ['keyup', 'F5'],
    ['keydown', 'ArrowLeft'], ['keyup', 'ArrowLeft'],
  ]) await app.document.dispatchKey(type, code, app.$('macroRecordName'));
  await app.$('macroRecordStop').click();
  assert.match(app.$('macroRecordStatus').textContent, /8 events recorded/);
  assert.strictEqual(app.$('macroRecordList').children.length, 8);
  // Step 2: ONE button saves AND writes, no confirm in normal mode.
  app.$('macroRecordSlot').value = '2';
  app.$('macroRecordName').value = 'Copy refresh';
  const confirmsBefore = app.sandbox._confirms || 0;
  await app.$('macroRecordSave').click(); await tick(); await tick();
  assert.strictEqual(app.sandbox._confirms || 0, confirmsBefore, 'no confirm dialog in normal mode');
  assert.match(app.$('macroStatus').textContent, /✅ Macro 2 saved to keyboard/);
  assert.match(app.$('macroList').children[0].children[0].textContent, /Copy refresh \(Macro 2\)/);
  assert.match(app.$('macroList').children[0].children[1].textContent, /8 events · Left Ctrl C F5 Left Arrow/);
  const p = require('../src/protocol.js');
  let parsed = p.parseMacroImage(kb.blocks[0x15]);
  assert.strictEqual(parsed.macros.length, 1, 'written to keyboard in one action');
  assert.strictEqual(parsed.macros[0].slot, 2);
  assert.deepStrictEqual(parsed.macros[0].events.map((e) => [e.code, e.flag]),
    [[0xe0, 0xb0], [0x06, 0xb0], [0x06, 0x30], [0xe0, 0x30],
     [0x3e, 0xb0], [0x3e, 0x30], [0x50, 0xb0], [0x50, 0x30]]);
  // Step 3: Bind jumps to Keys tab.
  await app.$('macroBind').click();
  assert.strictEqual(app.$('tab-keys').classList.contains('hidden'), false, 'bind jumps to Keys');
  assert.strictEqual(app.$('tabbtn-keys').classList.contains('active'), true);
  // Text macro: same one-action Save to keyboard.
  app.$('macroSlot').value = '3'; app.$('macroText').value = 'Hi';
  await app.$('macroAdd').click(); await tick(); await tick();
  assert.match(app.$('macroStatus').textContent, /✅ Macro 3 saved to keyboard/);
  parsed = p.parseMacroImage(kb.blocks[0x15]);
  assert.deepStrictEqual(parsed.macros.map((m) => m.slot), [2, 3]);
  assert.strictEqual(app.$('macroList').children.length, 2, 'list shows both macros');
  // Delete writes the removal to the keyboard.
  const delBtn = app.$('macroList').children[0].descendants()
    .find((el) => el.tagName === 'BUTTON' && el.textContent === 'Delete');
  await delBtn.click(); await tick(); await tick();
  assert.match(app.$('macroStatus').textContent, /✅ Macro 2 deleted from keyboard/);
  parsed = p.parseMacroImage(kb.blocks[0x15]);
  assert.deepStrictEqual(parsed.macros.map((m) => m.slot), [3], 'deletion written');
  assert.strictEqual(app.$('macroList').children.length, 1);
});

test('v2.6 theme: Dark/Light toggle persists and applies body class', async () => {
  const storage = makeStorage();
  const kb = makeKeyboard();
  let app = boot(storage, kb);
  assert.strictEqual(app.document.body.classList.contains('light-theme'), false, 'dark by default');
  assert.strictEqual(app.$('themeDark').classList.contains('active'), true);
  await app.$('themeLight').click();
  assert.strictEqual(app.document.body.classList.contains('light-theme'), true, 'light applies immediately');
  assert.strictEqual(app.$('themeLight').classList.contains('active'), true);
  assert.strictEqual(JSON.parse(storage.getItem('ak820.theme')), 'light', 'persisted');
  app = boot(storage, kb); // restart
  assert.strictEqual(app.document.body.classList.contains('light-theme'), true, 'light remembered');
  await app.$('themeDark').click();
  assert.strictEqual(app.document.body.classList.contains('light-theme'), false);
  assert.strictEqual(JSON.parse(storage.getItem('ak820.theme')), 'dark');
});

test('v2.6 system: normal Apply writes return rate + response + locks, other bytes preserved', async () => {
  const storage = makeStorage();
  const kb = makeKeyboard();
  // Distinctive values in every other field/byte.
  kb.blocks[0x11].set([0xaa, 0x05, 0x11, 0x22, 2, 6, 1, 0x33, 0x44, 0x55, 0x66, 0x77], 0);
  kb.blocks[0x11][15] = 1; kb.blocks[0x11][16] = 2; kb.blocks[0x11][17] = 1;
  kb.blocks[0x11][40] = 0x99;
  const before = Uint8Array.from(kb.blocks[0x11]);
  const app = boot(storage, kb);
  await connect(app);
  // Opening System auto-reads current settings (no Read click in normal mode).
  await app.$('tabbtn-system').click();
  await tick(); await tick();
  assert.strictEqual(app.$('sysReportRate').value, '6');
  assert.strictEqual(app.$('sysKeyDelay').value, 2);
  assert.match(app.$('systemStatus').textContent, /Return rate 8000 Hz · Key response 2/);
  assert.strictEqual(app.$('systemApply').disabled, false);
  // Even with stale/different hidden dev-field values, normal Apply
  // must not touch them.
  app.$('sysSystemMode').value = '3';
  // Locks are shared normal controls now (v3.3.2); leave as loaded.
  app.$('sysNkro').checked = false;
  app.$('sysReportRate').value = '3';
  app.$('sysKeyDelay').value = '5';
  const confirmsBefore = app.sandbox._confirms || 0;
  await app.$('systemApply').click();
  await tick(); await tick();
  assert.strictEqual(app.sandbox._confirms || 0, confirmsBefore, 'no confirm dialog in normal mode');
  assert.match(app.$('systemStatus').textContent, /✅ Saved/);
  const after = kb.blocks[0x11];
  assert.strictEqual(after[5], 3, 'return rate written (1000 Hz)');
  assert.strictEqual(after[4], 5, 'key response written');
  for (let i = 0; i < 56; i++) {
    if (i === 4 || i === 5) continue;
    assert.strictEqual(after[i], before[i], 'byte ' + i + ' preserved exactly');
  }
  assert.strictEqual(app.$('gateBanner').classList.contains('hidden'), true, 'gate stays open');
});

test('v2.7.1 preset set: selecting previews, Set preset on keyboard applies built-in + custom', async () => {
  const storage = makeStorage(); const kb = makeKeyboard();
  const app = boot(storage, kb);
  await connect(app);
  const confirmsBefore = app.sandbox._confirms || 0;
  // Selecting a built-in preset alone previews it on the canvas.
  app.$('presetSel').value = 'heart';
  await app.$('presetSel').dispatch('change');
  assert.match(app.$('perKeyStatus').textContent, /Heart.*on canvas/);
  let painted = app.document.querySelectorAll('#perKeyBoard .key')
    .filter((b) => b._classes.has('painted'));
  assert.ok(painted.length >= 25, 'heart preview painted: ' + painted.length);
  // One click sets it on the keyboard (no confirm in normal mode).
  await app.$('applyPreset').click(); await tick();
  assert.match(app.$('perKeyStatus').textContent, /Preset "Heart" set on keyboard/);
  assert.strictEqual(app.sandbox._confirms || 0, confirmsBefore, 'no confirm dialog in normal mode');
  assert.strictEqual(app.$('gateBanner').classList.contains('hidden'), true, 'gate stays open');
  // Save as custom preset, switch away, then set the custom one.
  app.$('designName').value = 'My heart set';
  await app.$('saveDesign').click();
  app.$('presetSel').value = 'bangladesh-flag';
  await app.$('presetSel').dispatch('change');
  app.$('presetSel').value = 'custom:My%20heart%20set';
  await app.$('presetSel').dispatch('change');
  assert.match(app.$('perKeyStatus').textContent, /My heart set.*on canvas/);
  await app.$('applyPreset').click(); await tick();
  assert.match(app.$('perKeyStatus').textContent, /Preset "My heart set" set on keyboard/);
  const lit = kb.blocks[0x14].filter((v, i) => i % 4 !== 0 && v !== 0).length;
  assert.ok(lit > 50, 'custom preset colour table written: ' + lit);
});
