# Universal configurator — architecture & device registry

v2.0.0 turns this app from a single-keyboard configurator into a
**universal-configurator foundation**: keyboards are described by
*profiles* (data), matched through a *registry*, and talked to through
*protocol families*. The Ajazz AK820 V2 Pro is profile #1 and, today,
the only profile. Everything in this document is written so that a
second keyboard can be added without weakening the safety rules that
the first one was built under.

The load-bearing rule, unchanged from v1:

> **An unrecognised device is read-only discovery. No profile, no
> writes — and write frames are never guessed.**

## Layers

```
renderer UI ── asks ──▶ src/registry.js   (which keyboard is this?
                                            what may the UI offer?)
        │                       │
        │                       ▼
        │                 PROFILES (data)  transports, layout id,
        │                                  feature flags, limits
        ▼
protocol family module ──▶ WebHID device  (frames, allowlists,
   e.g. src/protocol.js                    read-back verification)
   ('sonix-aa')
```

- **Registry** (`src/registry.js`, browser global `AK820Registry`,
  Node `require` for tests). Pure data plus pure matching functions:
  no DOM, no HID, no writes. It answers three questions — *is this
  device known, over which transport, and which features may be
  offered for it?* — and produces the shareable discovery report for
  unknown devices.
- **Profiles as data.** A profile is a plain object in the `PROFILES`
  array (see below). It declares identity and capabilities; it
  contains no code and no frames. Registry data is deep-frozen at
  runtime so UI code can read flags but never flip them on a live
  profile.
- **Protocol families.** How to talk to a class of devices: framing,
  command allowlists, chunking, echo/read-back checks. A profile
  names its family (`protocolFamily`); the family module does the
  talking. Family code must refuse commands outside its allowlist
  regardless of what the UI asks for.
- **Layouts.** A profile names a layout (`layout: 'ak820-v2-pro'`);
  the renderer resolves that id to key geometry and slot mapping.
  Today there is one layout, the AK820 V2 Pro's 75%-ish board.
- **UI feature gating.** The UI asks the registry
  (`featureEnabled(match, 'screen')`, `writesAllowed(match)`, …) and
  enables only what the matched profile allows on the matched
  transport. Gating is wired in the UI as of v2.0.0; it is a
  usability layer, not the safety boundary — the protocol family's
  allowlists are.

## Registry API

```js
const {
  PROFILES,          // frozen array of profile objects
  matchDevice,       // (device) => match
  matchDevices,      // (devices[]) => best match
  featureEnabled,    // (matchOrProfile, featureName) => boolean
  lightBarFnOnly,    // (matchOrProfile) => boolean
  writesAllowed,     // (match) => boolean
  discoveryReport,   // (deviceOrDevices) => plain-text string
  profileById,       // (id) => profile | null
  formatHexId,       // (value) => '0x0C45'
} = window.AK820Registry; // or require('../src/registry') in Node
```

A *device* is a WebHID-like descriptor:
`{ vendorId, productId, productName?, collections?: [{ usagePage, usage }] }`.

`matchDevice` returns either a known match —

```js
{ known: true, profile, transportKind: 'wired' | 'dongle', transport,
  matchedBy, interfaceKind: 'command' | 'screen' | 'unknown',
  commandInterface, readOnly: false, writesAllowed: true,
  device: { vendorId, productId, productName, usagePages },
  discovery: null }
```

— or read-only discovery:

```js
{ known: false, profile: null, transportKind: null, matchedBy: null,
  interfaceKind: null, commandInterface: false,
  readOnly: true, writesAllowed: false, device: { … },
  discovery: { vendorId, productId, productName, usagePages,
               readOnly: true, writesAllowed: false, message } }
```

Matching rules, in order of importance:

1. **VID/PID must match a profile transport exactly.** Family
   resemblance ("same vendor, similar PID") matches nothing.
2. **When collections are supplied, the command usage page must be
   among them** (or the wired screen usage page, reported as
   `interfaceKind: 'screen'`). A recognised VID/PID on some other
   interface — the plain keyboard collection, the dongle's
   undocumented `FF70` — is *not* a match, because that handle must
   not receive config writes. It returns discovery with a message
   saying so.
3. **With no collection info at all**, VID/PID alone matches
   (`matchedBy: 'vid-pid'`, `interfaceKind: 'unknown'`) for callers
   that only have IDs.
4. **Malformed input never throws** and never enables writes: nulls,
   strings where numbers belong, out-of-range IDs, junk collections
   all degrade to discovery with null fields. String IDs are not
   parsed into a match.

`matchDevices(devices)` picks the best match across all granted
handles — wired command interface first, then dongle command, then a
wired screen-only handle, then bare VID/PID matches — and reports
`deviceIndex` so the caller can pick the actual handle. If nothing is
known it returns the discovery result for the first device; for an
empty list, a `known: false` result with `discovery: null`.

`featureEnabled(matchOrProfile, name)` accepts a match, a profile, or
a profile id. Unknown devices, unknown feature names, and fabricated
match objects are all `false`. Transport matters where the profile
says so: `screen` is `false` on a dongle match because the screen
channel is wired-only. `writesAllowed(match)` is `true` only for a
known match against a registered profile on one of its transports —
a bare profile is not a device match. It is the device-level gate;
per-command allowlists and read-back checks in the protocol family
still apply, and a screen-only interface must never be sent
command-channel frames.

### The light bar, explicitly

The AK820 V2 Pro's light bar exists but its firmware does not
implement host control — verified on the test unit on 2026-12-24,
when host writes were rejected; `Fn+Enter` on the keyboard is the
only control. The profile says so in three places so no layer has to
guess:

```js
features: { …, lightBar: 'fn-only',
            lightBarHostControl: false, lightBarFnOnly: true }
```

`featureEnabled(match, 'lightBar')` answers the host-control question
and is `false`; `lightBarFnOnly(match)` is `true`. The UI should
explain the `Fn+Enter` control, not offer a dead slider.

## Profile #1: Ajazz AK820 V2 Pro

| | Wired | 2.4GHz dongle |
| --- | --- | --- |
| VID:PID | `0C45:80B1` | `0C45:FEFC` |
| Command usage page | `FF68` (usage `0061`) | `FF80` (usage `0001`) |
| Screen usage page | `FF67` | — (absent; screen is wired-only) |
| Protocol family | `sonix-aa` | `sonix-aa` (forwarded, smaller payload) |

Features: key remapping, 20 lighting effects, per-key RGB, macros
(20 slots, 912-byte editor image cap), 128×128 screen (wired-only,
still behind the protocol layer's experimental gating), system
settings, profiles/backup, musical rhythm, live mirror, and dongle
configuration. Light bar: `Fn+Enter` only, as above. Layout:
`ak820-v2-pro`.

## Protocol families

- **`sonix-aa` — implemented.** The Sonix AA/55 family used by the
  AK820 V2 Pro (`src/protocol.js`): AA-framed reads/writes over the
  wired `FF68` channel and forwarded over the dongle's `FF80`
  channel, with command allowlists, chunking per transport, and
  echo/read-back verification. Other Sonix-AA keyboards are the most
  plausible next profiles, but each still needs its own profile and
  hardware verification — sharing a family does not make a device
  known.
- **`ff13`-class — planned, not implemented.** A large family of
  boards exposes a vendor collection on usage page `FF13` with its
  own framing. No code speaks it yet; an `FF13` device today is
  unknown and gets discovery only.
- **VIA/QMK — planned, not implemented.** VIA-protocol keyboards
  (QMK firmware) would be another family module behind the same
  registry/profile shape. Not implemented; such a device today is
  unknown and gets discovery only.

A new family is a new module with its own allowlists and tests, plus
profiles that name it. The registry does not change shape.

## Unknown devices: discovery, not guessing

When no profile matches, the app stays read-only for that device: it
may show what was enumerated and offer a **discovery report**
(`discoveryReport`) the user can share to request a profile. The
report contains only the product name, VID/PID, and HID usage
pages/usages — no serial numbers, no personal information — and
product strings are sanitised so a device cannot forge report lines.

Discovery is also where support for a new keyboard starts. It is
deliberately *not* a "try the closest profile" mode: writing another
model's frames to an unknown board can corrupt stored settings, and
"probably the same firmware" is not evidence.

## Adding a keyboard profile

1. **Collect identity evidence.** VID/PID per transport (wired and
   each receiver), product name strings, and every HID collection
   (usage page + usage). A discovery report from a real unit is the
   starting point; listings and family resemblance are not.
2. **Identify the protocol family** from documentation or captured
   traffic of the vendor driver — read-only first. If it is a new
   family, that module (with allowlists and tests) comes before any
   profile that names it.
3. **Verify reads before writes.** Enumerate the command interface,
   confirm documented read commands return sane, stable data on the
   test unit, and only then consider writes — one feature at a time,
   each with read-back verification.
4. **Add the profile as data** in `PROFILES`, with every feature flag
   defaulting to off. Flip a flag on only for behaviour verified on
   hardware for that exact model and transport. Declare limits
   honestly (effect count, macro slots/caps, screen geometry and
   which transports expose it, firmware-only controls like the
   AK820's light bar).
5. **Add or reuse a layout.** Key geometry and slot mapping are
   per-model data; a borrowed layout with unverified slots is a
   wrong-keys bug waiting to happen, so slot anchors need the same
   verification discipline as writes.
6. **Add tests** next to `test/registry.test.js`: wired/dongle (or
   equivalent transport) matches, the non-command interfaces of the
   same VID/PID *not* matching, feature gating per transport, and
   the unknown-device path staying read-only.
7. **Document what was verified, on what, and what was not.** A
   profile entry should make it possible to tell proven behaviour
   from hope. Unverified features stay off and are listed as such.

## Community contributions

- **Requesting a keyboard:** share a discovery report plus the exact
  model name and how it connects (cable, receiver PID, Bluetooth).
  That is enough to identify the device; it is not enough to enable
  writes, which needs a unit on a desk.
- **Contributing a profile:** follow the steps above and include the
  evidence (enumeration dumps, read captures, verification notes)
  with the change. Expect review to ask "how do you know?" for every
  flag that is on.
- **Never contribute guessed writes.** Frames copied from a sibling
  model, a forum post, or a similar-looking board do not get merged
  as enabled features. They can be discussed as research notes with
  the device still in discovery.

## Safety summary

- No profile ⇒ no writes, at every layer: registry
  (`writesAllowed`), UI gating, and protocol-family allowlists.
- Exact VID/PID **and** command usage page; other interfaces of a
  known board do not inherit write access.
- Feature flags default off, are frozen at runtime, and are scoped
  per transport where hardware differs (screen wired-only; light
  bar firmware-only).
- Malformed or hostile descriptors degrade to read-only discovery;
  matching never throws.
- Protocol families keep their own command allowlists and
  read-back/echo verification; the registry granting a device does
  not widen what frames may be sent to it.

## Current status (honest)

- **One profile.** Only the Ajazz AK820 V2 Pro is supported, wired
  and via its `FEFC` dongle. There is no second keyboard yet.
- **Registry + UI gating are in** (v2.0.0 foundation); the protocol
  implementation and layout are still the AK820-specific ones, now
  reached through the profile/family naming rather than hard-coded
  assumptions in the UI.
- **`ff13`-class and VIA/QMK are plans, not code.** Devices from
  those families enumerate as unknown and get discovery reports.
- **Known limits carry over:** screen upload is wired-only and
  experimental-gated; the light bar is `Fn+Enter`-only because the
  firmware rejects host control (verified 2026-12-24); macro and
  effect limits are as declared in the profile.
- The next real step is a second Sonix-AA profile verified on
  hardware, which is what will prove the profile shape — until
  then, "universal" describes the architecture, not the catalogue.
