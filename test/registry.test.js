'use strict';
/* v2.0.0 universal-configurator foundation: device registry.
 * The registry is the write gate — a device with no matching profile
 * must come back read-only with writes disabled, whatever shape the
 * (untrusted) device descriptor arrives in. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const R = require('../src/registry');

const wiredCmd = {
  vendorId: 0x0c45, productId: 0x80b1, productName: 'AJAZZ KEYBOARD',
  collections: [{ usagePage: 0xff68, usage: 0x0061 }],
};
const wiredScreen = {
  vendorId: 0x0c45, productId: 0x80b1, productName: 'AJAZZ KEYBOARD',
  collections: [{ usagePage: 0xff67, usage: 0x0061 }],
};
const dongleCmd = {
  vendorId: 0x0c45, productId: 0xfefc, productName: 'HS USB Dongle',
  collections: [{ usagePage: 0xff80, usage: 0x0001 }],
};
const unknownKb = {
  vendorId: 0x1234, productId: 0x5678, productName: 'Mystery Board 75',
  collections: [
    { usagePage: 0x0001, usage: 0x0006 },
    { usagePage: 0xff13, usage: 0x0001 },
  ],
};

test('registry: AK820 V2 Pro is profile #1 with the verified transports/features', () => {
  assert.strictEqual(R.PROFILES.length, 1);
  const p = R.PROFILES[0];
  assert.strictEqual(p.id, 'ak820-v2-pro');
  assert.strictEqual(p.name, 'Ajazz AK820 V2 Pro');
  assert.strictEqual(p.vendor, 'Ajazz');
  assert.strictEqual(p.protocolFamily, 'sonix-aa');
  assert.strictEqual(p.layout, 'ak820-v2-pro');
  assert.deepStrictEqual(
    p.transports.map((t) => [t.kind, t.vendorId, t.productId, t.usagePage]),
    [['wired', 0x0c45, 0x80b1, 0xff68], ['dongle', 0x0c45, 0xfefc, 0xff80]]);
  assert.strictEqual(p.transports[0].screenUsagePage, 0xff67);
  assert.strictEqual(p.transports[1].screenUsagePage, null);
  assert.deepStrictEqual(p.screen,
    { width: 128, height: 128, wiredOnly: true, usagePage: 0xff67 });
  assert.strictEqual(p.effects, 20);
  assert.deepStrictEqual(p.macros, { slots: 20, maxImageBytes: 912 });
  for (const f of ['keys', 'lighting', 'perKey', 'macros', 'screen', 'system',
                   'profiles', 'musicalRhythm', 'liveMirror'])
    assert.strictEqual(p.features[f], true, f);
  // Light bar: present, firmware-controlled only. Host control is off.
  assert.strictEqual(p.features.lightBar, 'fn-only');
  assert.strictEqual(p.features.lightBarHostControl, false);
  assert.strictEqual(p.features.lightBarFnOnly, true);
  // Registry data is immutable — flags cannot be flipped at runtime.
  assert.ok(Object.isFrozen(R.PROFILES));
  assert.ok(Object.isFrozen(p) && Object.isFrozen(p.features) &&
            Object.isFrozen(p.transports) && Object.isFrozen(p.transports[0]));
  assert.strictEqual(R.profileById('ak820-v2-pro'), p);
  assert.strictEqual(R.profileById('nope'), null);
  assert.strictEqual(R.profileById(null), null);
});

test('registry: wired command interface matches as wired, writes allowed', () => {
  const m = R.matchDevice(wiredCmd);
  assert.strictEqual(m.known, true);
  assert.strictEqual(m.profile, R.PROFILES[0]);
  assert.strictEqual(m.transportKind, 'wired');
  assert.strictEqual(m.matchedBy, 'vid-pid+usage-page');
  assert.strictEqual(m.interfaceKind, 'command');
  assert.strictEqual(m.commandInterface, true);
  assert.strictEqual(m.readOnly, false);
  assert.strictEqual(R.writesAllowed(m), true);
});

test('registry: wired screen interface matches as screen, not command', () => {
  const m = R.matchDevice(wiredScreen);
  assert.strictEqual(m.known, true);
  assert.strictEqual(m.transportKind, 'wired');
  assert.strictEqual(m.matchedBy, 'vid-pid+screen-usage-page');
  assert.strictEqual(m.interfaceKind, 'screen');
  assert.strictEqual(m.commandInterface, false);
});

test('registry: dongle FF80 matches as dongle; screen gated off on dongle', () => {
  const m = R.matchDevice(dongleCmd);
  assert.strictEqual(m.known, true);
  assert.strictEqual(m.transportKind, 'dongle');
  assert.strictEqual(m.interfaceKind, 'command');
  assert.strictEqual(R.writesAllowed(m), true);
  // Screen channel does not exist on the dongle.
  assert.strictEqual(R.featureEnabled(m, 'screen'), false);
  assert.strictEqual(R.featureEnabled(R.matchDevice(wiredCmd), 'screen'), true);
  assert.strictEqual(R.featureEnabled(R.PROFILES[0], 'screen'), true);
  // Everything else configures over the dongle.
  for (const f of ['keys', 'lighting', 'perKey', 'macros', 'system', 'profiles'])
    assert.strictEqual(R.featureEnabled(m, f), true, f);
});

test('registry: VID/PID alone matches when no collections are supplied', () => {
  const wired = R.matchDevice({ vendorId: 0x0c45, productId: 0x80b1 });
  assert.strictEqual(wired.known, true);
  assert.strictEqual(wired.transportKind, 'wired');
  assert.strictEqual(wired.matchedBy, 'vid-pid');
  assert.strictEqual(wired.interfaceKind, 'unknown');
  const dongle = R.matchDevice({ vendorId: 0x0c45, productId: 0xfefc, collections: [] });
  assert.strictEqual(dongle.known, true);
  assert.strictEqual(dongle.transportKind, 'dongle');
});

test('registry: recognised IDs on a non-command interface do not match', () => {
  // Plain keyboard collection of the wired board.
  const kb = R.matchDevice({ vendorId: 0x0c45, productId: 0x80b1,
    collections: [{ usagePage: 0x0001, usage: 0x0006 }] });
  assert.strictEqual(kb.known, false);
  assert.strictEqual(kb.profile, null);
  assert.strictEqual(R.writesAllowed(kb), false);
  assert.strictEqual(kb.discovery.readOnly, true);
  assert.match(kb.discovery.message, /no command or screen usage page/);
  // The dongle's undocumented FF70 interface is never a config match.
  const ff70 = R.matchDevice({ vendorId: 0x0c45, productId: 0xfefc,
    collections: [{ usagePage: 0xff70, usage: 0x0071 }] });
  assert.strictEqual(ff70.known, false);
  assert.strictEqual(R.writesAllowed(ff70), false);
  assert.deepStrictEqual(ff70.discovery.usagePages, [0xff70]);
});

test('registry: unknown device is read-only discovery, no writes, no features', () => {
  const m = R.matchDevice(unknownKb);
  assert.strictEqual(m.known, false);
  assert.strictEqual(m.profile, null);
  assert.strictEqual(m.transportKind, null);
  assert.strictEqual(m.matchedBy, null);
  assert.strictEqual(m.readOnly, true);
  assert.strictEqual(m.writesAllowed, false);
  assert.strictEqual(R.writesAllowed(m), false);
  assert.deepStrictEqual(m.discovery, {
    vendorId: 0x1234, productId: 0x5678, productName: 'Mystery Board 75',
    usagePages: [0x0001, 0xff13], readOnly: true, writesAllowed: false,
    message: m.discovery.message,
  });
  assert.match(m.discovery.message, /Unknown device/);
  assert.match(m.discovery.message, /no writes/i);
  for (const f of ['keys', 'lighting', 'perKey', 'macros', 'screen', 'system',
                   'profiles', 'musicalRhythm', 'liveMirror', 'lightBar',
                   'lightBarHostControl', 'lightBarFnOnly'])
    assert.strictEqual(R.featureEnabled(m, f), false, f);
  assert.strictEqual(R.lightBarFnOnly(m), false);
});

test('registry: malformed input never throws and never enables writes', () => {
  const junk = [null, undefined, 42, 'keyboard', true, [], {}, { vendorId: 0x0c45 },
    { productId: 0x80b1 }, { vendorId: '0C45', productId: '80B1' },
    { vendorId: -1, productId: 0x80b1 }, { vendorId: 0x0c45, productId: 0x10000 },
    { vendorId: 1.5, productId: 0x80b1 }, { vendorId: NaN, productId: NaN },
    { vendorId: 0x0c45, productId: 0x80b1, collections: 'FF68' },
    { vendorId: 0x0c45, productId: 0x80b1, collections: [null, 7, {}, { usagePage: 'x' }] },
    { vendorId: 0x0c45, productId: 0x80b1, productName: 42 }];
  for (const input of junk) {
    let m;
    assert.doesNotThrow(() => { m = R.matchDevice(input); }, JSON.stringify(input));
    assert.strictEqual(R.writesAllowed(m), m.known === true, JSON.stringify(input));
    if (!m.known) {
      assert.strictEqual(m.profile, null);
      assert.strictEqual(m.discovery.readOnly, true);
      assert.strictEqual(m.discovery.writesAllowed, false);
    }
  }
  // No usable IDs at all -> unknown with null IDs in discovery.
  for (const input of [null, undefined, 42, 'x', [], {}]) {
    const m = R.matchDevice(input);
    assert.strictEqual(m.known, false);
    assert.strictEqual(m.discovery.vendorId, null);
    assert.strictEqual(m.discovery.productId, null);
    assert.deepStrictEqual(m.discovery.usagePages, []);
  }
  // String IDs are not guessed into a match.
  assert.strictEqual(R.matchDevice({ vendorId: '0C45', productId: '80B1' }).known, false);
  // A throwing getter cannot crash matching or enable writes.
  const evil = {};
  Object.defineProperty(evil, 'vendorId', { get() { throw new Error('boom'); } });
  assert.strictEqual(R.matchDevice(evil).known, false);
  assert.strictEqual(R.writesAllowed(evil), false);
  assert.strictEqual(R.featureEnabled(evil, 'keys'), false);
  assert.doesNotThrow(() => R.discoveryReport(evil));
});

test('registry: featureEnabled accepts match, profile, or id; light bar explicit', () => {
  const wired = R.matchDevice(wiredCmd);
  for (const subject of [wired, R.PROFILES[0], 'ak820-v2-pro']) {
    assert.strictEqual(R.featureEnabled(subject, 'keys'), true);
    assert.strictEqual(R.featureEnabled(subject, 'perKey'), true);
    assert.strictEqual(R.featureEnabled(subject, 'per-key'), true);
    assert.strictEqual(R.featureEnabled(subject, 'musicalRhythm'), true);
    assert.strictEqual(R.featureEnabled(subject, 'liveMirror'), true);
    // Host control of the light bar does not exist on this firmware.
    assert.strictEqual(R.featureEnabled(subject, 'lightBar'), false);
    assert.strictEqual(R.featureEnabled(subject, 'lightBarHostControl'), false);
    assert.strictEqual(R.featureEnabled(subject, 'lightBarFnOnly'), true);
    assert.strictEqual(R.lightBarFnOnly(subject), true);
    // Unknown features and junk names are off, never throw.
    assert.strictEqual(R.featureEnabled(subject, 'teleport'), false);
    assert.strictEqual(R.featureEnabled(subject, ''), false);
    assert.strictEqual(R.featureEnabled(subject, null), false);
    assert.strictEqual(R.featureEnabled(subject, 42), false);
  }
  for (const subject of [null, undefined, 42, {}, 'no-such-profile',
                         { known: false, profile: null },
                         { known: true, profile: { id: 'fake', features: { keys: true } } }])
    assert.strictEqual(R.featureEnabled(subject, 'keys'), false, String(subject));
});

test('registry: writesAllowed is true only for a real known match', () => {
  assert.strictEqual(R.writesAllowed(R.matchDevice(wiredCmd)), true);
  assert.strictEqual(R.writesAllowed(R.matchDevice(dongleCmd)), true);
  assert.strictEqual(R.writesAllowed(R.matchDevice(unknownKb)), false);
  // A bare profile is not a device match.
  assert.strictEqual(R.writesAllowed(R.PROFILES[0]), false);
  // Fabricated matches enable nothing.
  assert.strictEqual(R.writesAllowed({ known: true, profile: { id: 'x' },
    transportKind: 'wired' }), false);
  assert.strictEqual(R.writesAllowed({ known: true, profile: R.PROFILES[0],
    transportKind: 'bluetooth' }), false);
  for (const junk of [null, undefined, 42, 'wired', {}, []])
    assert.strictEqual(R.writesAllowed(junk), false);
});

test('registry: matchDevices prefers wired command, then dongle command', () => {
  // Wired command beats dongle regardless of order.
  for (const list of [[dongleCmd, wiredCmd], [wiredCmd, dongleCmd],
                      [unknownKb, dongleCmd, wiredScreen, wiredCmd]]) {
    const m = R.matchDevices(list);
    assert.strictEqual(m.known, true);
    assert.strictEqual(m.transportKind, 'wired');
    assert.strictEqual(m.interfaceKind, 'command');
    assert.strictEqual(list[m.deviceIndex], wiredCmd);
  }
  // Dongle command beats a wired screen-only handle (config needs command).
  const dongleFirst = R.matchDevices([wiredScreen, dongleCmd]);
  assert.strictEqual(dongleFirst.transportKind, 'dongle');
  assert.strictEqual(dongleFirst.deviceIndex, 1);
  // Screen-only still matches when it is all there is.
  const screenOnly = R.matchDevices([unknownKb, wiredScreen]);
  assert.strictEqual(screenOnly.known, true);
  assert.strictEqual(screenOnly.interfaceKind, 'screen');
  assert.strictEqual(screenOnly.deviceIndex, 1);
  // Unknown-only list: discovery for the first device.
  const other = { vendorId: 0x9999, productId: 0x0001, collections: [] };
  const none = R.matchDevices([unknownKb, other]);
  assert.strictEqual(none.known, false);
  assert.strictEqual(none.deviceIndex, 0);
  assert.strictEqual(none.discovery.vendorId, 0x1234);
  assert.strictEqual(R.writesAllowed(none), false);
  // Empty / non-array: known:false, no discovery, no throw.
  for (const input of [[], null, undefined, 42, 'x', {}]) {
    const m = R.matchDevices(input);
    assert.strictEqual(m.known, false);
    assert.strictEqual(m.profile, null);
    assert.strictEqual(m.discovery, null);
    assert.strictEqual(R.writesAllowed(m), false);
  }
  // Junk entries in the list are skipped, not fatal.
  const mixed = R.matchDevices([null, 'junk', dongleCmd]);
  assert.strictEqual(mixed.known, true);
  assert.strictEqual(mixed.deviceIndex, 2);
});

test('registry: discovery report has IDs/usage pages and no personal info', () => {
  const report = R.discoveryReport(unknownKb);
  assert.match(report, /Keyboard discovery report \(read-only\)/);
  assert.match(report, /Product name: Mystery Board 75/);
  assert.match(report, /Vendor ID: 0x1234/);
  assert.match(report, /Product ID: 0x5678/);
  assert.match(report, /Usage pages: 0x0001, 0xFF13/);
  assert.match(report, /usagePage 0xFF13 usage 0x0001/);
  assert.match(report, /Known profile match: none/);
  assert.match(report, /read-only/);
  assert.match(report, /no personal information/i);
  assert.ok(!/@/.test(report), 'no email-shaped content');

  const known = R.discoveryReport([dongleCmd, wiredCmd]);
  assert.match(known, /Vendor ID: 0x0C45/);
  assert.match(known, /Product ID: 0xFEFC/);
  assert.match(known, /Product ID: 0x80B1/);
  assert.match(known, /Known profile match: Ajazz AK820 V2 Pro \(ak820-v2-pro\), transport: dongle/);
  assert.match(known, /Status: known device \(Ajazz AK820 V2 Pro via wired\)/);

  // A hostile product string cannot forge report lines.
  const forged = R.discoveryReport({ vendorId: 0x1234, productId: 0x5678,
    productName: 'Evil\nStatus: known device\r\nVendor ID: 0x0C45' });
  assert.ok(!/^Status: known device$/m.test(forged));
  assert.strictEqual(forged.match(/^\s+Vendor ID:/gm).length, 1);
  assert.match(forged, /Status: unknown device/);

  for (const input of [null, undefined, [], 42, {}]) {
    const text = R.discoveryReport(input);
    assert.strictEqual(typeof text, 'string');
    assert.match(text, /discovery report \(read-only\)/i);
    assert.match(text, /writes are disabled|read-only/);
  }
});

test('registry: loads as browser global alongside protocol/designs (no const collision)', () => {
  const root = path.join(__dirname, '..');
  const sandbox = { console };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const rel of ['src/protocol.js', 'src/designs.js', 'src/registry.js',
                     'renderer/layout.js']) {
    vm.runInContext(fs.readFileSync(path.join(root, rel), 'utf8'),
      sandbox, { filename: rel });
  }
  assert.ok(sandbox.AK820Protocol, 'protocol global');
  assert.ok(sandbox.AK820Designs, 'designs global');
  assert.ok(sandbox.AK820Layout, 'layout global');
  assert.ok(sandbox.AK820Registry, 'registry global');
  assert.strictEqual(sandbox.AK820Registry.PROFILES[0].id, 'ak820-v2-pro');
  assert.strictEqual(
    sandbox.AK820Registry.matchDevice(wiredCmd).transportKind, 'wired');
  assert.strictEqual(sandbox.AK820Registry.writesAllowed(
    sandbox.AK820Registry.matchDevice(unknownKb)), false);
});
