# AK820 V2 Pro Configurator

An **offline desktop configurator** for the **Ajazz AK820 V2 Pro** mechanical
keyboard, built with Electron + WebHID. The official configuration tool for
this keyboard is a web-based driver; this project replaces it with a local
app that needs no network, no account, and no browser tab — plug in the
USB-C cable and configure.

> ⚠️ **Unofficial project.** Not affiliated with or endorsed by Ajazz.
> Use at your own risk, and keep the official web driver
> (https://ajazz.driveall.cn/) bookmarked as your recovery path.

## The story

The AK820 V2 Pro only ships with an online web driver. That works, but it
means depending on a website to change your keyboard's lighting. This
project reverse-engineers the keyboard's configuration protocol from
community documentation, verifies it step by step on real hardware, and
builds a safe offline alternative — read-only first, writes only behind
verification gates.

## Supported hardware

| Device | USB ID | Status |
| --- | --- | --- |
| Ajazz AK820 V2 Pro (USB wired) | `0C45:80B1` | ✅ Verified on hardware |
| 2.4 GHz receiver | unknown | ❓ Not yet tested |
| Bluetooth | — | ❌ Config interface not exposed |
| AK820 Pro / MAX (older models) | `0C45:8009` etc. | ❌ Different protocol family, not supported |

The board speaks the **Sonix AA/55** protocol: HID usage page `FF68` is the
64-byte command channel, `FF67` is the screen channel.

## Features (v0.4)

- **Device discovery** — enumerate the keyboard and inspect its HID collections
- **Read-only config dump** — device info (firmware, battery, macro memory),
  lighting effect, base + Fn keymaps, per-key colors, macros, system options
- **RGB lighting control** — mode, color, rainbow, brightness, speed,
  direction, with a gated write path (below)
- **Passive listener** — observe vendor-channel input reports, sends nothing

### Safety model

Writes to a keyboard you can't easily unbrick deserve paranoia:

1. **Read-only first.** The app shipped with all writes disabled in code
   (unit-tested) until the protocol was proven on hardware.
2. **One write at a time.** Currently exactly one command is enabled:
   lighting effect (`AA 23`). Remap/screen/macro writes remain refused
   by construction.
3. **Every write is gated:** fresh read → confirmation dialog showing the
   exact before/after bytes → single write → echo must match byte-for-byte
   → read-back comparison → one-click **Restore original**.
4. **Fail closed.** Any mismatch or timeout closes the write gate instead
   of retrying blindly.
5. **No firmware flashing, factory reset, or bootloader code exists** in
   this app, by design.

The first hardware write test (2026-12-19): brightness 6 → 5, echo
`MATCH`, read-back `VERIFIED`, then restored to 6 and verified again.

## Install & run

Prerequisites: [Node.js](https://nodejs.org/) and the keyboard on a USB-C
cable (close the official web driver first so nothing else holds the device).

```powershell
git clone https://github.com/tanvir0816/ak820-v2-pro-configurator.git
cd ak820-v2-pro-configurator
npm install
npm start
```

Then in the app:

1. **Connect FF68 command channel** — pick the keyboard. Wait ~5 seconds
   after plugging in before writing (the power-on animation drops writes).
2. Optional: **Read ALL config (read-only dump)** for a backup of your
   current settings.
3. **RGB lighting → Read current effect**, adjust, **Apply lighting…**,
   verify the before/after bytes, confirm. The log should show echo
   `MATCH` and read-back `VERIFIED`.
4. **Restore original** undoes the last change through the same safe path.

## Tests

No keyboard needed:

```powershell
npm run check   # syntax checks + unit tests (write-safety guards included)
```

## Roadmap

- [x] Device discovery + protocol identification (Sonix AA/55)
- [x] Read-only config dump
- [x] Lighting control with verified write path
- [ ] Key remapping (slot→key map hypothesis in `docs/`, needs verification)
- [ ] Screen clock / GIF upload over the `FF67` channel
- [ ] Macros
- [ ] 2.4 GHz receiver support
- [ ] Packaged releases (installer) instead of `npm start`

## Project layout

- `src/main.js` — Electron window + WebHID permission/device-selection handlers
- `src/protocol.js` — AA/55 framing, parsers, write-safety guards
- `renderer/` — UI: discovery, config dump, lighting controls
- `test/` — unit tests, including write-refusal guards
- `docs/research.md` — sourced protocol findings vs. unverified assumptions
- `docs/slot-map-hypothesis.md` — keymap slot layout hypothesis
- `docs/hardware-verification.md` — what was verified on a real unit

## Why Electron?

Electron embeds Chromium, so `navigator.hid` (WebHID) works offline with
the same transport the official web driver uses. Community protocol
research for this keyboard family is TypeScript/WebHID, so it ports
directly. A Flutter desktop UI was considered, but desktop HID there needs
FFI/hidapi plumbing; Electron talks HID today.

## Credits

Protocol knowledge stands on community reverse-engineering work:

- [OpenKey](https://github.com/BakulBd/OpenKey) — sonix-aa55 adapter and
  device catalog
- Keymotion AA-family protocol reference — command table, framing, and
  lighting-effect layout

## License

[MIT](LICENSE)
