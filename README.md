# AK820 Configurator

An **offline desktop configurator** for the **Ajazz AK820 V2 Pro** mechanical
keyboard, built with Electron + WebHID. The official configuration tool is a
web-based driver; this is a complete local application — no network, no
account, no browser tab. Plug in the USB-C cable — or use the 2.4GHz
dongle, which the official driver cannot configure over — and configure.

> ⚠️ **Unofficial project.** Not affiliated with or endorsed by Ajazz. No
> Ajazz logos or assets are used. Use at your own risk, and keep the official
> web driver (https://ajazz.driveall.cn/) bookmarked as your recovery path.

<!-- Screenshot placeholder: add docs/screenshot.png and uncomment
![AK820 Configurator](docs/screenshot.png)
-->

## Features (v1.5)

- **Key remapping** — visual 81-key layout, base + Fn layers, keyboard /
  media / consumer / mouse assignments with modifiers, factory-default
  restore. Writes stay locked until the in-app **slot-map verification
  wizard** confirms 4 anchor keys on your unit.
- **Lighting effects** — 20 named effects + per-key mode, colour, rainbow,
  brightness, speed, direction; live RAM preview frame.
- **Per-key Design Studio** — design a picture across the keys:
  drag-to-paint, eraser, eyedropper, preset designs computed from the
  layout geometry (Bangladesh flag, heart, gradient, rainbow rows,
  checkerboard, WASD+arrows), save/load your own named designs.
  Designing works offline; Apply is the gated stored-table write +
  automatic switch to per-key mode.
- **Macros** — read stored macros, create text macros, write via cmd
  0x25 (912 B vendor cap, page-aligned chunking), bind keys to Macro
  0–19 in the Keys tab. Profile restore writes macros too.
- **System settings** — polling rate, key response, Win/Mac mode,
  knob mode, Win/Alt locks, screen clock format, NKRO (game-mode
  block 0x11/0x21, unknown/sleep/HE bytes preserved; sleep itself is
  display-only until its encoding is resolved).
- **Musical Rhythm** — microphone/demo spectrum streamed as live
  frames (RAM only, wired), plus a live colour mirror (cmd 0x33).
- **Light bar calibration wizard** — the front/side light bar is
  separate from key lighting (Fn+Enter cycles it, incl. off; verified
  2026-12-23). No credible AA-family app command for the bar exists in
  community sources (the legacy FF13 family's side-light modes are a
  different protocol), so the app ships a guided, read-only 7-capture
  wizard that auto-detects the bar's state byte and gives a
  plain-language verdict. Rounds 1–2 (2026-12-23) proved the bar
  state is in no documented read block; the official driver shows a
  light-bar option but it disconnects the author's keyboard, and its
  command bytes are undocumented — so v1.4.2 adds a read-only
  passive-listen check instead of guessing a write. v1.5 found
  documented light-box (0x1B/0x2B) and side-light (0x1D/0x2D) blocks
  for this platform: round-4 calibration reads them across Fn+Enter,
  and an experimental wired-only write control is opt-in only. See
  `docs/light-bar.md` and `docs/light-bar-deep-search.md`.
- **Screen** — clock sync; experimental image/GIF upload over FF67
  (geometry unverified on this model, explicitly gated) with
  drag-and-drop, animated preview of exactly what will be encoded,
  frame/delay/black-frame warnings, a built-in calibration still to
  test first, and single stills duplicated to 2 frames (a 1-frame
  upload rendered black on the author's unit 2026-12-23 despite all
  packets acking — see `docs/screen-upload.md`).
- **Profiles & backup** — save/load/export/import full config as JSON;
  automatic backup before every write, one-click restore.
- **Device status** — battery, charge state, firmware, link (cable/dongle),
  auto-reconnect, read-only config dump, passive listener.
- **Full 2.4GHz dongle config** — the official web driver doesn't
  configure over the dongle; this app does. Over the `0C45:FEFC`
  "HS USB Dongle" FF80 channel, config reads (lighting effect, base/Fn
  keymaps) matched wired and a lighting write (brightness 6→5) echoed
  MATCH with read-back VERIFIED on the author's unit (2026-12-19).
  Lighting, key remapping, per-key RGB and clock sync all work over
  the dongle with the same safety gates as wired, chunked at 24 data
  bytes (32-byte payload) vs 56 wired. Screen image/GIF stays
  wired-only: it needs the FF67 channel, which the dongle does not
  expose. See `docs/dongle.md`.

## Safety model

1. **Allowlist only.** Only documented AA/55 commands can be built
   (reads 10/11/12/13/14/15/16/1C/33; writes 22/23/24/26/32/34, screen 50
   experimental). Firmware flashing, factory reset and bootloader commands
   do not exist in this app — unit-tested.
2. **Every write is gated:** automatic backup → fresh read → confirmation
   showing before/after → whole-table write (flash pages demand it) →
   per-chunk echo check → read-back verification → Restore original.
3. **Fail closed.** Any mismatch/timeout closes the write gate.
4. **Protected slots.** Knob, Fn and tail keymap slots are never
   reassigned; firmware-function entries are never introduced or moved.
5. **Honest limits.** Clock sync has no read-back (echo only) and says so;
   screen upload is experimental-gated; remap is wizard-gated.

Hardware-verified so far (2026-12-19): wired (`0C45:80B1`) full read
dump and lighting write brightness 6→5 echo MATCH + read-back VERIFIED
+ restore; dongle (`0C45:FEFC`, FF80) config reads matching wired
(effect mode 11 / brightness 6, keymaps 98/128) and lighting write
6→5 echo MATCH + read-back VERIFIED. Other writes (remap, per-key,
clock) are documented for the Sonix AA/55 family (Keymotion/OpenKey)
and implemented behind the same gates on both transports, pending
per-feature hardware tests. See `docs/hardware-verification.md`.

## Install

### From Releases (Windows)
Download the installer (`AK820-Configurator-1.5.0-x64.exe`) or the portable
exe from the GitHub Releases page, run it, plug in the keyboard via USB-C
(or the 2.4GHz dongle), close the official web driver, and click
**Connect keyboard**.

### From source
Prerequisites: [Node.js](https://nodejs.org/).
```powershell
git clone https://github.com/tanvir0816/ak820-v2-pro-configurator.git
cd ak820-v2-pro-configurator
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
3. Lighting: Read current → adjust → Apply → expect VERIFIED.
4. Keys: run the slot-map wizard (4 anchors) to unlock remapping.
5. Per-key RGB: load a preset or paint a design (works offline) → connect → Apply.
6. Lighting → Light bar: run the read-only calibration once and send the copied result.

## Supported hardware
| Device | USB ID | Status |
| --- | --- | --- |
| Ajazz AK820 V2 Pro (USB wired) | `0C45:80B1` | ✅ Verified (reads + lighting write) |
| 2.4GHz dongle "HS USB Dongle" | `0C45:FEFC` | ✅ Full config proven (reads + lighting write); screen upload wired-only |
| Bluetooth | — | ❌ Config interface not exposed |
| AK820 Pro / MAX (older) | `0C45:8009` etc. | ❌ Different protocol family |

Protocol: Sonix AA/55 — wired `FF68` 64-byte command channel + `FF67`
screen; dongle `FF80` 32-byte AA forwarding (24-byte data chunks), no
`FF67`/`FF68`. `FF70` on the dongle is never probed.

## Tests
```powershell
npm run check   # syntax + 63 unit tests incl. write-safety guards
```

## Project layout
- `src/protocol.js` — AA/55 framing, parsers, assignments, profiles, guards
- `src/designs.js` — per-key presets, saved-design format, calibration byte diffs
- `src/main.js` / `src/preload.js` — Electron window, WebHID, clipboard
- `renderer/` — UI (keys, lighting, per-key, screen, profiles, device)
- `test/` — unit tests
- `docs/` — research, slot-map hypothesis, hardware verification, dongle

## Credits
Protocol knowledge stands on community reverse-engineering:
[OpenKey](https://github.com/BakulBd/OpenKey) (sonix-aa55) and the
Keymotion AA-family protocol reference.

## License
[MIT](LICENSE)
