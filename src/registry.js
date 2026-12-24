'use strict';
/**
 * Device registry for the universal-configurator foundation (v2.0.0).
 *
 * Pure data + pure matching: no DOM, no HID, no writes. A keyboard is
 * supported only when a profile below matches it; anything else is
 * read-only discovery and writes stay disabled. Profiles describe what
 * a device *is* (transports, layout, feature flags); protocol families
 * (src/protocol.js for 'sonix-aa') describe how to talk to it. Adding a
 * keyboard means adding profile data plus hardware evidence — never
 * guessing write frames for an unrecognised device.
 *
 * Loaded in the renderer as window.AK820Registry and in Node via
 * require('../src/registry') for test/registry.test.js.
 *
 * NOTE: the export const is __registryExports, not __exports —
 * protocol.js already declares __exports in the shared browser global
 * scope, and a duplicate top-level const kills the whole script
 * (that collision once left a UI dropdown empty while Node tests
 * stayed green). Everything else lives inside the IIFE so no other
 * top-level name can collide either.
 */
const __registryExports = (() => {

  // ---------- profiles (data, not code) ----------
  // Feature flags default to off for a new profile: flip one on only
  // after that feature is verified on hardware for that exact model.
  // `lightBar: 'fn-only'` means the bar exists but the firmware does
  // not implement host control (verified on the test unit 2026-12-24:
  // host writes are rejected), so lightBarHostControl stays false and
  // lightBarFnOnly is true. featureEnabled(match, 'lightBar') answers
  // the host-control question and is therefore false.
  const PROFILES = [
    {
      id: 'ak820-v2-pro',
      name: 'Ajazz AK820 V2 Pro',
      vendor: 'Ajazz',
      protocolFamily: 'sonix-aa',
      transports: [
        {
          kind: 'wired',
          vendorId: 0x0c45,
          productId: 0x80b1,
          usagePage: 0xff68,       // command channel (64-byte AA frames)
          usage: 0x0061,
          screenUsagePage: 0xff67, // screen channel, wired only
          screenUsage: 0x0061,
        },
        {
          kind: 'dongle',
          vendorId: 0x0c45,
          productId: 0xfefc,
          usagePage: 0xff80,       // AA forwarding channel (32-byte payload)
          usage: 0x0001,
          screenUsagePage: null,   // no FF67 on the dongle: screen is wired-only
          screenUsage: null,
        },
      ],
      features: {
        keys: true,
        lighting: true,
        perKey: true,
        macros: true,
        screen: true,
        system: true,
        profiles: true,
        backup: true,
        dongle: true,
        musicalRhythm: true,
        liveMirror: true,
        lightBar: 'fn-only',
        lightBarHostControl: false,
        lightBarFnOnly: true,
      },
      screen: { width: 128, height: 128, wiredOnly: true, usagePage: 0xff67 },
      effects: 20,
      macros: { slots: 20, maxImageBytes: 912 },
      layout: 'ak820-v2-pro',
      // Slot map hardware-verified 2026-12-24 (probe arrivals; PgDn
      // slot inferred). A fresh install may remap this profile without
      // re-running the anchor wizard; profiles without this flag (and
      // unknown devices) still require wizard verification.
      slotMapVerified: true,
    },
    {
      // Profile #2 (v3.1.0): auto-detected, READ-ONLY until the FF13
      // probe ACKs on Tanvir's unit (discovery 2026-12-24: "AULA
      // F75Max" 0C45:800A, FF68 screen collection seen; AK820 AA
      // reads got no reply because the command channel is FF13
      // feature reports, not FF68). Every write feature stays off
      // and writesVerified false until hardware-verified per feature.
      id: 'aula-f75-max',
      name: 'Aula F75 Max',
      vendor: 'Aula',
      protocolFamily: 'sonix-ff13',
      readOnly: false,
      writesVerified: true, // verified per feature below (2026-12-24/25)
      experimentalFeatures: [],
      verifiedFeatures: ['lighting','perKey','keys','macros','screen','system'], // hardware-verified 2026-12-24/25; system = sleep/response/Fn (Win/Alt host locks do not take — Fn+Win only, see docs/aula-f75-max.md)
      transports: [
        {
          kind: 'dongle',
          vendorId: 0x05ac,
          productId: 0x024f,
          usagePage: 0xff60,       // 32-byte status reports (20 01 battery)
          usage: 0x0061,
          screenUsagePage: null,
          screenUsage: null,
          // Dongle hardware-verified on Tanvir unit 2026-12-25:
          // lighting variant A ff60-32-commit-led (RED first, then
          // effect change worked); per-key WASD-red probe and remap
          // Caps->Ctrl probe both confirmed (v3.7.0 probes, made
          // permanent v3.8.0 — Apply needs no probe). Macros
          // receiver frame (0x09 chunks, VitalyArt) documented but
          // not yet verified: experimental, Developer-mode probe-
          // gated in the UI. Screen/system/clock stay USB-C only.
          verifiedFeatures: ['lighting', 'perKey', 'keys'],
          experimentalFeatures: ['macros'],
        },
        {
          kind: 'wired',
          vendorId: 0x0c45,
          productId: 0x800a,
          usagePage: 0xff13,       // command channel (64-byte feature reports)
          usage: null,             // usage not yet observed on Tanvir's unit
          screenUsagePage: 0xff68, // screen channel (4096-byte output reports)
          screenUsage: 0x0061,     // observed in his discovery report
        },
      ],
      features: {
        keys: true, // hardware-verified on Tanvir unit
        lighting: true, // hardware-verified on Tanvir unit
        perKey: true, // hardware-verified on Tanvir unit
        macros: true, // hardware-verified on Tanvir unit
        screen: true, // hardware-verified on Tanvir unit
        system: true, // verified sleep/response/Fn; locks Fn+Win only
        profiles: false,
        backup: false,
        dongle: true, // auto-detected; lighting/per-key/remap verified over dongle, macros experimental, screen/system/clock USB-C
        musicalRhythm: false,
        liveMirror: false,
        lightBar: false,
        lightBarHostControl: false,
        lightBarFnOnly: false,
      },
      screen: { width: 128, height: 128, wiredOnly: true, usagePage: 0xff68 },
      effects: 20, // documented; not enabled until verified
      macros: { slots: 100, maxImageBytes: 0 }, // documented count only
      layout: 'aula-f75-max', // LED-number slots, community-documented
      slotMapVerified: false,
    },
  ];

  // Registry data is the write gate, so it is immutable at runtime:
  // UI code reads flags, it never flips them on a live profile.
  (function deepFreeze(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      Object.freeze(value);
      for (const key of Object.keys(value)) deepFreeze(value[key]);
    }
  })(PROFILES);

  // ---------- input normalisation (never throws) ----------
  const isId = (v) => Number.isInteger(v) && v >= 0 && v <= 0xffff;

  function cleanProductName(value) {
    if (typeof value !== 'string') return null;
    // Strip control characters/newlines so a product string can never
    // forge extra lines in a discovery report, and cap the length.
    const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 128);
    return cleaned || null;
  }

  /** Normalise an untrusted device descriptor; invalid fields become
   * null / empty rather than throwing. `collectionsKnown` separates
   * "caller gave no collection info" (match on VID/PID alone) from
   * "caller gave collections and none is a command interface" (the
   * handle in hand cannot take config writes, so it is not a match). */
  function normalizeDevice(device) {
    const out = {
      vendorId: null, productId: null, productName: null,
      collections: [], usagePages: [], collectionsKnown: false,
    };
    if (!device || typeof device !== 'object' || Array.isArray(device)) return out;
    if (isId(device.vendorId)) out.vendorId = device.vendorId;
    if (isId(device.productId)) out.productId = device.productId;
    out.productName = cleanProductName(device.productName);
    if (Array.isArray(device.collections)) {
      for (const c of device.collections) {
        if (!c || typeof c !== 'object' || !isId(c.usagePage)) continue;
        out.collections.push({
          usagePage: c.usagePage,
          usage: isId(c.usage) ? c.usage : null,
        });
        if (!out.usagePages.includes(c.usagePage)) out.usagePages.push(c.usagePage);
      }
      out.collectionsKnown = out.collections.length > 0;
    }
    return out;
  }

  const formatHexId = (v) => isId(v)
    ? '0x' + v.toString(16).toUpperCase().padStart(4, '0') : '(unknown)';

  function unknownMatch(norm, message) {
    return {
      known: false,
      profile: null,
      transportKind: null,
      transport: null,
      matchedBy: null,
      interfaceKind: null,
      commandInterface: false,
      readOnly: true,
      writesAllowed: false,
      device: {
        vendorId: norm.vendorId, productId: norm.productId,
        productName: norm.productName, usagePages: norm.usagePages.slice(),
      },
      discovery: {
        vendorId: norm.vendorId,
        productId: norm.productId,
        productName: norm.productName,
        usagePages: norm.usagePages.slice(),
        readOnly: true,
        writesAllowed: false,
        message,
      },
    };
  }

  // ---------- matching ----------
  /**
   * matchDevice(device) — device is a WebHID-like descriptor
   * { vendorId, productId, productName?, collections?: [{usagePage, usage}] }.
   *
   * Known match requires the transport's VID/PID and, when collections
   * are supplied, its command usage page (or the wired screen usage
   * page, reported as interfaceKind 'screen'). A recognised VID/PID on
   * some other interface (plain keyboard collection, the dongle's
   * undocumented FF70, …) is NOT a match: that handle must not receive
   * config writes. With no collection info at all, VID/PID alone
   * matches (matchedBy 'vid-pid') for callers that only have IDs.
   * Anything else returns read-only discovery. Never throws.
   */
  function matchDevice(device) {
    try {
      const norm = normalizeDevice(device);
      if (norm.vendorId === null || norm.productId === null) {
        return unknownMatch(norm,
          'No usable vendor/product ID — read-only discovery; writes are disabled.');
      }
      let recognisedIds = false;
      for (const profile of PROFILES) {
        for (const transport of profile.transports) {
          if (transport.vendorId !== norm.vendorId ||
              transport.productId !== norm.productId) continue;
          recognisedIds = true;
          let interfaceKind = null;
          let matchedBy = null;
          if (!norm.collectionsKnown) {
            interfaceKind = 'unknown';
            matchedBy = 'vid-pid';
          } else if (norm.usagePages.includes(transport.usagePage)) {
            interfaceKind = 'command';
            matchedBy = 'vid-pid+usage-page';
          } else if (transport.screenUsagePage !== null &&
                     transport.screenUsagePage !== undefined &&
                     norm.usagePages.includes(transport.screenUsagePage)) {
            interfaceKind = 'screen';
            matchedBy = 'vid-pid+screen-usage-page';
          }
          if (!matchedBy) continue; // right IDs, wrong interface: keep looking
          return {
            known: true,
            profile,
            transportKind: transport.kind,
            transport,
            matchedBy,
            interfaceKind,
            commandInterface: interfaceKind === 'command',
            // A recognised but not-yet-verified profile (F75 Max)
            // matches for identification yet stays read-only.
            readOnly: profile.readOnly === true,
            writesAllowed: profile.readOnly !== true &&
              (profile.writesVerified !== false ||
               (profile.experimentalFeatures || []).length > 0),
            device: {
              vendorId: norm.vendorId, productId: norm.productId,
              productName: norm.productName, usagePages: norm.usagePages.slice(),
            },
            discovery: null,
          };
        }
      }
      return unknownMatch(norm, recognisedIds
        ? 'Recognised vendor/product ID, but this interface exposes no ' +
          'command or screen usage page for a known profile — read-only ' +
          'discovery; writes are disabled. Connect via the command ' +
          'interface (or share a discovery report to request a profile).'
        : 'Unknown device — no profile matches ' +
          formatHexId(norm.vendorId) + ':' + formatHexId(norm.productId) +
          '. Read-only discovery only; no writes will be attempted. ' +
          'Share a discovery report to request a profile for this keyboard.');
    } catch {
      return unknownMatch(normalizeDevice(null),
        'Unreadable device descriptor — read-only discovery; writes are disabled.');
    }
  }

  // Preference when several granted handles are present: a wired
  // command interface first, then the dongle command interface, then
  // a wired screen-only handle, then bare VID/PID matches.
  function matchRank(match) {
    if (!match.known) return 0;
    if (match.interfaceKind === 'command')
      return match.transportKind === 'wired' ? 50 : 40;
    if (match.interfaceKind === 'screen') return 30;
    return match.transportKind === 'wired' ? 20 : 10;
  }

  /**
   * matchDevices(devices) — best match across an array of device
   * descriptors (see matchDevice), preferring the wired command
   * interface over the dongle. The result carries `deviceIndex`, the
   * index of the descriptor that matched. If nothing is known, the
   * result is the read-only discovery for the first device; for an
   * empty/non-array input it is a known:false result with
   * discovery null. Never throws.
   */
  function matchDevices(devices) {
    try {
      if (!Array.isArray(devices) || devices.length === 0) {
        const empty = unknownMatch(normalizeDevice(null),
          'No device supplied — read-only discovery; writes are disabled.');
        empty.discovery = null;
        empty.deviceIndex = null;
        return empty;
      }
      let best = null;
      let bestIndex = null;
      devices.forEach((device, index) => {
        const match = matchDevice(device);
        if (match.known && (best === null || matchRank(match) > matchRank(best))) {
          best = match;
          bestIndex = index;
        }
      });
      if (best) {
        best.deviceIndex = bestIndex;
        return best;
      }
      const first = matchDevice(devices[0]);
      first.deviceIndex = 0;
      return first;
    } catch {
      const fallback = unknownMatch(normalizeDevice(null),
        'Unreadable device list — read-only discovery; writes are disabled.');
      fallback.discovery = null;
      fallback.deviceIndex = null;
      return fallback;
    }
  }

  // ---------- feature gating ----------
  function profileById(id) {
    if (typeof id !== 'string') return null;
    return PROFILES.find((p) => p.id === id) || null;
  }

  /** Resolve a match object, a profile object, or a profile id to
   * { profile, transportKind } — or null when there is no known
   * profile behind the argument (unknown match, junk, …). */
  function resolveProfile(matchOrProfile) {
    try {
      if (typeof matchOrProfile === 'string') {
        const profile = profileById(matchOrProfile);
        return profile ? { profile, transportKind: null } : null;
      }
      if (!matchOrProfile || typeof matchOrProfile !== 'object') return null;
      if ('known' in matchOrProfile) { // a match result
        if (matchOrProfile.known !== true) return null;
        const profile = matchOrProfile.profile;
        // Only registry profiles count — a fabricated match object
        // naming an unregistered profile enables nothing.
        if (!profile || !PROFILES.includes(profile)) return null;
        return { profile, transportKind: matchOrProfile.transportKind || null };
      }
      if (PROFILES.includes(matchOrProfile))
        return { profile: matchOrProfile, transportKind: null };
      return null;
    } catch {
      return null;
    }
  }

  const FEATURE_ALIASES = {
    'per-key': 'perKey', perkey: 'perKey',
    'light-bar': 'lightBar', lightbar: 'lightBar',
    'light-bar-host-control': 'lightBarHostControl',
    'light-bar-fn-only': 'lightBarFnOnly',
    'musical-rhythm': 'musicalRhythm',
    'live-mirror': 'liveMirror',
  };

  /**
   * featureEnabled(matchOrProfile, featureName) -> boolean.
   * Accepts a matchDevice/matchDevices result, a profile from
   * PROFILES, or a profile id. Unknown devices and unknown feature
   * names are false. 'lightBar' asks about host control and is false
   * for the AK820 V2 Pro (Fn+Enter only — see lightBarFnOnly).
   * Transport matters where the profile says so: 'screen' is false
   * on a dongle match because the screen channel is wired-only.
   */
  function featureEnabled(matchOrProfile, featureName) {
    try {
      if (typeof featureName !== 'string' || !featureName) return false;
      const resolved = resolveProfile(matchOrProfile);
      if (!resolved) return false;
      const { profile, transportKind } = resolved;
      const name = FEATURE_ALIASES[featureName] || featureName;
      if (name === 'lightBar') return profile.features.lightBarHostControl === true;
      if (name === 'screen' && profile.screen && profile.screen.wiredOnly &&
          transportKind !== null && transportKind !== 'wired') return false;
      return profile.features[name] === true;
    } catch {
      return false;
    }
  }

  /** True when the light bar exists but is firmware-controlled only
   * (Fn+Enter on the keyboard); the host cannot set it. */
  function lightBarFnOnly(matchOrProfile) {
    return featureEnabled(matchOrProfile, 'lightBarFnOnly');
  }

  /**
   * writesAllowed(match) -> boolean. True only for a known match
   * against a registered profile on one of that profile's transports.
   * A bare profile, an unknown/discovery result, or a fabricated
   * match object is false. Note this is the device-level gate; the
   * protocol layer's per-command allowlists and read-back checks
   * still apply, and a screen-only interface (interfaceKind
   * 'screen') must not be sent command-channel frames.
   */
  function writesAllowed(match, feature) {
    try {
      if (!match || typeof match !== 'object' || match.known !== true) return false;
      const profile = match.profile;
      if (!profile || !PROFILES.includes(profile)) return false;
      if (profile.readOnly === true) return false;
      // Per-feature gate: unverified profile may write only its
      // experimental features (F75 Max: lighting in v3.2.0).
      if (arguments.length > 1 && arguments[1]) {
        const tr = profile.transports.find((t) => t.kind === match.transportKind);
        if (tr && (Array.isArray(tr.experimentalFeatures) || Array.isArray(tr.verifiedFeatures)))
          return ((tr.experimentalFeatures || []).includes(arguments[1]) ||
            (tr.verifiedFeatures || []).includes(arguments[1])) && featureEnabled(match, arguments[1]);
        if (profile.writesVerified !== false) return featureEnabled(match, arguments[1]);
        return ((profile.experimentalFeatures || []).includes(arguments[1]) || (profile.verifiedFeatures || []).includes(arguments[1])) &&
          featureEnabled(match, arguments[1]);
      }
      if (profile.writesVerified === false &&
          !(profile.experimentalFeatures || []).length) return false;
      return profile.transports.some((t) => t.kind === match.transportKind);
    } catch {
      return false;
    }
  }

  // ---------- discovery report ----------
  /**
   * discoveryReport(deviceOrDevices) -> plain text a user can share
   * to request a profile. Contains only the product name, VID/PID,
   * and HID usage pages/usages — no personal information, no serials.
   * Accepts one device descriptor or an array of them. Never throws.
   */
  function discoveryReport(deviceOrDevices) {
    try {
      const devices = Array.isArray(deviceOrDevices)
        ? deviceOrDevices
        : (deviceOrDevices === null || deviceOrDevices === undefined
            ? [] : [deviceOrDevices]);
      const lines = [
        'Keyboard discovery report (read-only)',
        'Generated by the configurator device registry. Contains only ' +
          'the product name, vendor/product IDs, and HID usage pages — ' +
          'no personal information.',
      ];
      if (!devices.length) {
        lines.push('', 'No device was supplied.', '',
          'Status: unknown — writes are disabled for unrecognised devices.');
        return lines.join('\n');
      }
      devices.forEach((device, i) => {
        const norm = normalizeDevice(device);
        const match = matchDevice(device);
        lines.push(
          '',
          'Device ' + (i + 1) + ':',
          '  Product name: ' + (norm.productName || '(not reported)'),
          '  Vendor ID: ' + formatHexId(norm.vendorId),
          '  Product ID: ' + formatHexId(norm.productId),
          '  Usage pages: ' + (norm.usagePages.length
            ? norm.usagePages.map(formatHexId).join(', ') : '(none reported)'),
        );
        if (norm.collections.length) {
          lines.push('  Collections: ' + norm.collections.map((c) =>
            'usagePage ' + formatHexId(c.usagePage) +
            ' usage ' + formatHexId(c.usage)).join('; '));
        }
        lines.push(match.known
          ? '  Known profile match: ' + match.profile.name +
            ' (' + match.profile.id + '), transport: ' + match.transportKind +
            ', interface: ' + match.interfaceKind +
            ', matched by: ' + match.matchedBy
          : '  Known profile match: none — read-only discovery, writes disabled');
      });
      const best = matchDevices(devices);
      lines.push('',
        best.known
          ? 'Status: known device (' + best.profile.name + ' via ' +
            best.transportKind + ')' +
            (best.readOnly
              ? ' — recognised automatically, read-only until ' +
                'hardware verification enables writes.'
              : '.')
          : 'Status: unknown device — no profile matched, so the ' +
            'configurator stays read-only and attempts no writes.',
        'To request support for an unknown keyboard, share this report ' +
          'with the project. A new profile needs hardware verification ' +
          'before any write feature is enabled for it.');
      return lines.join('\n');
    } catch {
      return 'Keyboard discovery report (read-only)\n\n' +
        'The device descriptor could not be read.\n' +
        'Status: unknown — writes are disabled for unrecognised devices.';
    }
  }

  return {
    PROFILES,
    matchDevice,
    matchDevices,
    featureEnabled,
    lightBarFnOnly,
    writesAllowed,
    discoveryReport,
    profileById,
    formatHexId,
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = __registryExports;
if (typeof window !== 'undefined') window.AK820Registry = __registryExports;
