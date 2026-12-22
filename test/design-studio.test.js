'use strict';
/* Design Studio flow regression harness (v1.3.3).
 * Loads protocol/designs/layout/app into one vm context with a DOM stub
 * built from renderer/index.html ids and a fake wired HID keyboard that
 * answers AA reads/writes from in-memory blocks (effect read-back
 * normalised like the author's firmware: byte4/tail 00, per-key mode
 * 0x80 reads as 0, rainbow byte forced to 1).
 * Simulates: preset -> save -> restart -> saved-design Apply -> Apply
 * again. This is the flow the owner reported broken on 2026-12-23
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
  focus() {}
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
  for (const m of html.matchAll(/data-tab="([^"]+)"/g)) {
    const b = new El('button', doc);
    b.className = 'tab'; b.dataset.tab = m[1];
    byId.set('tabbtn-' + m[1], b);
  }
  return doc;
}

function makeKeyboard(opts = {}) {
  const blocks = {
    0x10: new Uint8Array(48), 0x11: new Uint8Array(56),
    0x13: Uint8Array.from([11, 255, 255, 255, 0, 0, 0, 0, 1, 6, 3, 0, 0, 0, 0, 0]),
    0x12: new Uint8Array(512), 0x16: new Uint8Array(512),
    0x14: new Uint8Array(512), 0x15: new Uint8Array(400),
    0x1c: new Uint8Array(512), 0x33: new Uint8Array(512),
  };
  blocks[0x10][17] = 79; // battery
  const writeToRead = { 0x22: 0x12, 0x26: 0x16, 0x23: 0x13, 0x24: 0x14 };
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
        reply.set(data, 8); // echo verbatim
        const stored = Uint8Array.from(data);
        if (cmd === 0x23) { // firmware normalisation observed on the unit
          if (stored[0] === 0x80) stored[0] = 20; // 2026-12-23 hardware: 128 -> 20
          stored[4] = 0; stored[14] = 0; stored[15] = 0;
          stored[8] = 1; // rainbow/colorMode forced on
          if (opts.normalizeSpeedInPerKey && data[0] === 0x80) stored[10] = 0;
        }
        blocks[writeToRead[cmd]].set(stored, addr);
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
    console, document, localStorage: storage, Date: FakeDate, btoa, atob,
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
  for (const rel of ['src/protocol.js', 'src/designs.js', 'renderer/layout.js', 'renderer/app.js'])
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

test('design studio: preset -> save -> restart -> saved Apply -> apply again', async () => {
  const storage = makeStorage();
  const kb = makeKeyboard();

  // Session 1: load preset offline, save it.
  let app = boot(storage, kb);
  assert.strictEqual(app.$('presetSel').children.length, 9, 'presets populated');
  app.$('presetSel').value = 'bangladesh-flag';
  await app.$('applyPreset').click();
  app.$('designName').value = 'My flag';
  await app.$('saveDesign').click();
  assert.match(app.$('perKeyStatus').textContent, /saved/);
  assert.strictEqual(JSON.parse(storage.getItem('ak820.designs')).length, 1);

  // Session 2 (restart): saved design row must offer one-click Apply,
  // disabled with a reason while disconnected, enabled once connected.
  app = boot(storage, kb);
  const rows = app.$('designList').children;
  assert.strictEqual(rows.length, 1, 'saved design listed after restart');
  const applyBtn = rows[0].descendants().find((el) => /apply/i.test(el.textContent) && el.tagName === 'BUTTON');
  assert.ok(applyBtn, 'saved design row has an Apply button');
  assert.strictEqual(applyBtn.disabled, true, 'row Apply disabled while disconnected');
  assert.match(applyBtn.title, /connect/i, 'disabled reason is explained');

  await connect(app);
  assert.strictEqual(applyBtn.disabled, false, 'row Apply enabled after connect');
  await applyBtn.click();
  await tick();
  assert.match(app.$('perKeyStatus').textContent, /applied/i, 'first saved-design apply succeeds\n' + app.$('probeOut').textContent);
  assert.strictEqual(app.$('gateBanner').classList.contains('hidden'), true, 'gate stays open');
  const litAfterFirst = kb.blocks[0x14].filter((v, i) => i % 4 !== 0 && v !== 0).length;
  assert.ok(litAfterFirst > 100, 'colour table written to keyboard');

  // Apply again (same design): must still work, gate must stay open.
  await applyBtn.click();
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

test('light-bar wizard round 4: captures all documented blocks, diffs them', async () => {
  const storage = makeStorage();
  const kb = makeKeyboard();
  const app = boot(storage, kb);
  await connect(app);
  assert.strictEqual(app.$('lightBarBaseline').disabled, false);
  await app.$('lightBarBaseline').click();
  await tick();
  assert.match(app.$('lightBarStatus').textContent, /Baseline captured \(12\/12 blocks\)/);
  assert.strictEqual(app.$('lightBarDiff').disabled, false);
  // Simulate Fn+Enter moving a byte outside the round-1 blocks.
  kb.blocks[0x33][7] = 5;
  await app.$('lightBarDiff').click();
  await tick();
  const captures = JSON.parse(storage.getItem('ak820.lightBarCalibration.v3'));
  assert.strictEqual(captures.length, 1);
  assert.strictEqual(captures[0].blockMeta.length, 12);
  assert.deepStrictEqual(captures[0].diffs,
    [{ block: 'live-colors', offset: 7, before: 0, after: 5 }]);
  assert.deepStrictEqual(captures[0].missing, { baseline: [], after: [] });
  assert.match(app.$('lightBarCount').textContent, /1 \/ 7 captures/);
  assert.match(app.$('lightBarVerdict').textContent, /live-colors byte 7/);
  assert.match(app.$('lightBarPrompt').textContent, /CONFIRM the light bar visibly changes/);
  // Copy text is compact: unchanged blocks are hash lines.
  assert.match(app.$('lightBarStatus').textContent, /Unchanged: device-info \(48B, #[0-9A-F]{8}\)/);
  assert.ok(!app.$('lightBarStatus').textContent.includes('base-keymap before:'));
});
