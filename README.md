# KeyForge Configurator

An **offline, universal desktop configurator** for mechanical keyboards,
built with Electron + WebHID. **Ajazz AK820 V2 Pro** and **Aula F75 Max**
are recognised automatically by USB identity — no manual keyboard
selection — and use **one identical interface** (same tabs, presets and
flows); only the internal protocol/layout changes per model. No network,
no account, no browser tab. Plug in the USB-C cable — or, on the AK820,
use the 2.4GHz dongle, which the official driver cannot configure over —
and configure.

> ⚠️ **Unofficial project.** Not affiliated with or endorsed by Ajazz. No
> Ajazz logos or assets are used. Use at your own risk, and keep the official
> web driver (https://ajazz.driveall.cn/) bookmarked as your recovery path.

<!-- Screenshot placeholder: add docs/screenshot.png and uncomment
![KeyForge Configurator](docs/screenshot.png)
-->

## Features (v1.0.0 — first KeyForge release)

> **KeyForge Configurator 1.0.0** is the first release under the
> KeyForge name (formerly AK820 Configurator 3.x). Versioning restarts
> at 1.0.0 for the universal configurator.

- **Universal configurator** — keyboards are recognised automatically
  by USB identity (VID/PID/usage page) against a profile registry
  (`src/registry.js`): Ajazz AK820 V2 Pro (profile #1, Sonix AA) and
  Aula F75 Max (profile #2, FF13 feature reports). Whichever keyboard
  connects works in the exact same UI; presets are single definitions
  computed from each board's geometry, and saved presets apply on both.
  The UI shows only features the matched profile declares. An unknown
  keyboard gets read-only discovery (identity + usage pages + a
  shareable report) and **no writes** — never guessed commands.
  See `docs/universal.md`.
- **Aula F75 Max** — auto-detected (`0C45:800A`, FF13
  command + FF68 screen; 2.4GHz dongle `05AC:024F`, FF60),
  hardware-verified on the author's unit: lighting (20 effects,
  brightness 0 = Off), per-key RGB and remap (base/Fn) wired AND
  over the dongle, macros (100 slots, record/bind/playback) wired
  (dongle macros experimental, Developer-mode probe), screen GIF +
  clock sync and system sleep/response/Fn switch USB-C only. **Win lock is Fn+Win
  on the keyboard**: both documented host lock paths ACK but do not
  lock on the test unit, so no lock controls are shown for this model
  (firmware limitation, closed 2026-12-25). See `docs/aula-f75-max.md`.
- **Developer mode (new in v2.2)** — off by default for a clean
  everyday UI (Keys, Lighting, Per-key RGB, Macros, Screen, System,
  Profiles). Turn it on in the sidebar to reveal the Device & log tab,
  slot-map wizard/probe, live preview/mirror, calibration still,
  onboard-profile slots and protocol/diagnostic detail. The choice is
  remembered; hiding is display-only — the log keeps recording and
  every write gate/confirm works the same in both modes.
- **New sidebar UI (v2.0)** — section navigation, connection/profile
  status always visible, responsive down to small windows.
- **Key remapping** — click a key on the visual layout and an options
  picker opens (letters, numbers, punctuation, F-keys, navigation,
  modifiers, numpad, media, mouse, macros, factory default, with
  search): pick one, hit **Apply**, done — no dropdown, staging or
  confirm dialog in normal mode (the write still auto-backs-up,
  echo-checks and read-back-verifies; Restore original is one click,
  Factory defaults keeps its confirm). Base + Fn layers. Developer
  mode keeps the classic dropdown + modifier checkboxes +
  stage → Apply → confirm flow. The AK820 V2 Pro slot map is **hardware-verified and baked
  in** (2026-12-24 probe: Esc=0, Caps=48, A=49, Space=83, Bksp=92,
  Del=106, PgUp=105, PgDn=108 inferred, End=107, \=60, Enter=76,
  Right Shift=75, arrows=88–91; Home is Fn+Del — there is no Home key),
  so a fresh install can remap as soon as the keyboard is recognised.
  Other profiles still stay locked until the in-app **slot-map
  verification wizard** confirms 4 anchor keys, and the **right-side
  slot probe** remains for re-checking a unit or mapping a new profile.
  See `docs/slot-map-hypothesis.md`.
- **Lighting effects** — current effect auto-loads on connect/tab open
  (no Read button in normal mode); 20 named effects + per-key mode,
  colour, second colour, rainbow, brightness, speed, direction.
  Apply is one click in normal mode. Light bar: Fn+Enter only.
- **Per-key Design Studio** — design a picture across the keys:
  drag-to-paint, eraser, eyedropper, built-in preset designs plus your
  own: paint a design, name it in the paint toolbar, **Save as
  preset**, and it joins the Preset list under “My presets”
  (loadable/deletable, kept in the app). Built-in presets are
  computed from the layout geometry (Bangladesh flag, heart,
  checkerboard, WASD+arrows); selecting one
  previews it, and **Set preset on keyboard** applies it in one click.
  Designing works offline; Apply is the gated stored-table write +
  automatic switch to per-key mode.
- **Macros** — simple 3 steps: **Record** any keys/combos, **Save to
  keyboard** (one button writes via cmd 0x25, 912 B vendor cap), then
  **Bind to a key** (Macro 0–19 in the Keys picker). "Your macros" list
  is always visible and auto-loads on connect; Delete writes the
  removal. Text macros are a secondary option. Developer mode keeps
  the raw Read/Write/Restore buttons. Profile restore writes macros too.
- **System** — simple: **Appearance** (Dark / Light app theme,
  remembered), **return rate** (polling 1K–8K Hz) and **key response
  time**, with one Apply. Win/Mac mode, knob mode,
  NKRO and wakeup live in Developer mode (game-mode block
  0x11/0x21; a normal-mode Apply writes only the two visible fields,
  every other system byte is preserved exactly; sleep itself is
  display-only until its encoding is resolved).
- **Musical Rhythm** — like the official driver, it listens to the
  **system audio automatically** when the keyboard is wired (Electron
  display-media loopback, no microphone needed; Microphone and Demo
  pattern remain alternatives, and if system audio is unavailable it
  says so plainly instead of silently switching). Twelve effects —
  Dance to the Beat, Dual Heart Dance, Dust Glow Spiral, Dormant
  Volcano, Light Arrow Piercing, Light Cocoon Resonance, Tuning Fork
  Vibration, Firefly Trail, Curvature Legacy Track, Row Wave Rhythm,
  Curvature Frequency Steps and Screen light linkage (average screen
  colour sampled from the capture, audio-colour fallback on mic/demo)
  — streamed as live frames (RAM only, wired), plus a live colour
  mirror (cmd 0x33). In silence the keys fade to off (no idle
  animation; Sensitivity sets the noise-floor threshold) and light
  up again when audio returns — Demo pattern excepted.
  **Keep playing when the window is closed** (on by default): closing
  the window minimises the app to the system tray and the music keeps
  streaming; reopen or Quit from the tray icon. Fully quitting the
  app (or turning the PC off) stops it — the keyboard stores no
  Musical Rhythm state by itself.
- **Light bar** — separate from key lighting; **Fn+Enter only**.
  Verified on hardware (2026-12-24): no read block changes when the bar
  cycles, both documented platform blocks (light-box 0x1B, side-light
  0x1D) read all-zero, and their writes (0x2B/0x2D) are rejected with
  no effect on the bar. This firmware does not implement host light-bar
  control (the official driver's light-bar option disconnects the
  keyboard too), so v2.0 removed the calibration wizards and the
  experimental write entirely — no light-bar write can be sent.
  See `docs/light-bar.md`.
- **Screen** — clock sync; image/GIF upload over FF67
  (128×128 verified on hardware 2026-12-24: calibration still and GIF
  both display; fixed 128×128 geometry, no selector) with
  drag-and-drop with a Cancel-selection button, animated preview of exactly what will be encoded,
  frame/delay/black-frame warnings, a built-in calibration still to
  test first, and single stills duplicated to 2 frames (a 1-frame
  upload rendered black on the test unit 2026-12-23 despite all
  packets acking; the 2-frame duplication fix is now hardware-confirmed — see `docs/screen-upload.md`).
- **Profiles & backup** — save/load/export/import full config as JSON;
  automatic backup before every write, one-click restore.
- **Device status** — battery, charge state, firmware, link (cable/dongle),
  auto-reconnect, read-only config dump, passive listener.
- **Full 2.4GHz dongle config** — the official web driver doesn't
  configure over the dongle; this app does. Over the `0C45:FEFC`
  "HS USB Dongle" FF80 channel, config reads (lighting effect, base/Fn
  keymaps) matched wired and a lighting write (brightness 6→5) echoed
  MATCH with read-back VERIFIED on the test unit (2026-12-19).
  Lighting, key remapping, per-key RGB and clock sync all work over
  the dongle with the same safety gates as wired, chunked at 24 data
  bytes (32-byte payload) vs 56 wired. Screen image/GIF stays
  wired-only: it needs the FF67 channel, which the dongle does not
  expose. See `docs/dongle.md`.

## Safety model

1. **Allowlist only.** Only documented AA/55 commands can be built
   (reads 10/11/12/13/14/15/16/1C/1F/33; writes 21/22/23/24/25/26/32/34,
   screen 50 experimental). Light-box/side-light writes 2B/2D were
   removed in v2.0 after hardware proved the firmware rejects them.
   Firmware flashing, factory reset and bootloader commands do not
   exist in this app — unit-tested.
2. **Every write is gated:** automatic backup → fresh read → whole-table write
   (confirmation with before/after in Developer mode and for
   destructive actions) (flash pages demand it) →
   per-chunk echo check → read-back verification → Restore original.
3. **Fail closed.** Any mismatch/timeout closes the write gate.
4. **Protected slots.** Knob, Fn and tail keymap slots are never
   reassigned; firmware-function entries are never introduced or moved.
5. **Honest limits.** Clock sync has no read-back (echo only) and says so;
   screen upload is wired-only at fixed 128×128; remap is wizard-gated.

Hardware-verified on the test unit: wired (`0C45:80B1`) full read dump
and lighting write echo MATCH + read-back VERIFIED + restore
(2026-12-19); dongle (`0C45:FEFC`, FF80) config reads matching wired
and lighting write VERIFIED (2026-12-19); per-key Design Studio Apply
including repeat Apply without reconnecting, screen calibration still
+ GIF display at 128×128, macro text write read-back VERIFIED +
restore, system-settings read (polling 8000 Hz), and Musical Rhythm
demo live frames (all 2026-12-24). Light-bar host control is verified
**not** implemented by this firmware (Fn+Enter only), and the screen
clock format byte is likewise ignored: both values still displayed
24-hour style (00:45) after clock sync, so the 12/24-hour option was
removed in v2.0.1 (clock sync itself still works). Slot map fully
verified 2026-12-24 (wizard anchors + right-side probe arrivals; PgDn
slot inferred) and baked into v2.1.0. Dongle remap, lighting and per-key design were also verified
2026-12-24. Still pending: recorded-macro playback check. See
`docs/hardware-verification.md`.

## Install

### From Releases (Windows)
Download the installer (`KeyForge-Configurator-1.0.0-x64.exe`) or the portable
exe from the GitHub Releases page, run it, plug in the keyboard via USB-C
(or the 2.4GHz dongle), close the official web driver, and click
**Connect keyboard**.

### From source
Prerequisites: [Node.js](https://nodejs.org/).
```powershell
git clone https://github.com/tanvir0816/keyforge-configurator.git
cd keyforge-configurator
npm install
npm start
```
Build Windows installer + portable (on Windows):
```powershell
npm run dist
```

## First-run checklist
1. Connect via USB-C or the 2.4GHz dongle; wait ~5s after plugging in /
waking before writing. (Screen image/GIF needs USB-C.)
2. Profiles tab: save a profile of your current config.
3. Lighting: current effect loads automatically → adjust → Apply.
4. Keys: click a key, pick its new assignment in the picker, Apply. (Other/unverified keyboards: turn on Developer mode and run the slot-map wizard first.)
5. Per-key RGB: load a preset or paint a design (works offline) → connect → Apply.
6. Light bar: Fn+Enter on the keyboard (host control is not implemented by this firmware).

## Supported hardware
| Device | USB ID | Status |
| --- | --- | --- |
| Ajazz AK820 V2 Pro (USB wired) | `0C45:80B1` | ✅ Verified (lighting, per-key, screen/GIF, macros, system, Musical Rhythm) |
| 2.4GHz dongle "HS USB Dongle" | `0C45:FEFC` | ✅ Full config proven (reads + lighting write); screen upload wired-only |
| Bluetooth | — | ❌ Config interface not exposed |
| Aula F75 Max (USB wired) | `0C45:800A` | ✅ Verified (lighting, per-key, remap, macros, screen/GIF, clock, sleep/response/Fn; Win lock Fn+Win only) |
| Aula F75 Max (2.4GHz dongle) | `05AC:024F` | ✅ Lighting + battery + per-key + remap verified; macros experimental probe-gated; screen/system/clock USB-C only |
| AK820 Pro / MAX (older) | `0C45:8009` etc. | ❌ Different protocol family |
| Unknown keyboards | — | 🔍 Read-only discovery, no writes |

Protocol: Sonix AA/55 — wired `FF68` 64-byte command channel + `FF67`
screen; dongle `FF80` 32-byte AA forwarding (24-byte data chunks), no
`FF67`/`FF68`. `FF70` on the dongle is never probed.

## Tests
```powershell
npm run check   # syntax + unit tests incl. write-safety guards
```

## Project layout
- `src/protocol.js` — AA/55 framing, parsers, assignments, profiles, guards
- `src/designs.js` — per-key presets and saved-design format
- `src/registry.js` — device registry + per-model profiles (universal foundation)
- `src/main.js` / `src/preload.js` — Electron window, WebHID, clipboard
- `renderer/` — UI (keys, lighting, per-key, screen, profiles, device)
- `test/` — unit tests
- `docs/` — research, slot-map hypothesis, hardware verification, dongle

## Credits
Protocol knowledge stands on community reverse-engineering:
[OpenKey](https://github.com/BakulBd/OpenKey) (sonix-aa55) and the
Keymotion AA-family protocol reference.

## Development disclosure
KeyForge was built with AI-assisted development. The project direction,
protocol discovery, hardware testing, and verification on real Ajazz AK820
V2 Pro and Aula F75 Max units were done by the maintainer; AI tools helped
write and iterate on the code.

## License
[MIT](LICENSE)
