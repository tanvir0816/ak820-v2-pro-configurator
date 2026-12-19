# Changelog

## 1.2.0 — 2026-12-19

- Dongle config PROVEN on hardware: over the 2.4GHz dongle
  (0C45:FEFC, FF80, 32-byte payload / 24-byte data chunks), config
  reads matched wired (lighting effect mode 11 / brightness 6,
  base + Fn keymaps 98/128) and a lighting brightness write 6->5
  (cmd 23) echoed MATCH with read-back VERIFIED. The official web
  driver cannot configure over the dongle.
- Full dongle config unlocked with the same safety gates as wired
  (auto-backup, fresh read, confirmation with before/after,
  whole-table write, per-chunk echo, read-back verification,
  Restore original, gate-close on mismatch): lighting effects
  (cmd 23), key remapping base + Fn (cmd 22/26, still wizard-locked
  until 4 slot anchors are verified — transport-independent),
  per-key RGB (cmd 24), clock sync (cmd 34, incl. auto-sync on
  dongle connect), profiles/backup/restore, full read dump.
- Screen image/GIF upload stays wired-only: it needs the FF67
  channel, which the dongle does not expose; refused in protocol
  gating, UI and upload handler with an explanation. Live preview
  (cmd 32) also stays wired-only for now. FF70 never probed; no
  firmware/reset/bootloader commands.
- Transport-generalised protocol layer (planTransportBlockRead/Write,
  assertTransportWriteAllowed); experimental dongle write-test button
  and reads-before-write restriction removed. 38 unit tests.

## 1.1.0 — 2026-12-19

- Dongle probe v2 SUCCEEDED on hardware: documented 32-byte AA 10 over
  FF80 returned battery 37%, link byte 2 — AA device-info forwarding
  over the 2.4GHz dongle is proven (IDs/firmware read 0000 truncated).
- Dongle config transport (experimental): FF80 32-byte payload /
  24-byte data chunks vs wired 64/56; per-transport capability gating.
- Dongle config reads button (effect + base/Fn keymaps, strict
  validation, raw logging); success unlocks the write test.
- Experimental dongle lighting write: single-step brightness test via
  cmd 23, same gated flow as wired (backup, confirm, echo, read-back,
  restore, gate-close). Other dongle writes refused in code.
- Connection status shows dongle config mode + battery from probe.

## 1.0.2 — 2026-12-19

- Fix main-process crash "One-time callback was called more than once":
  the default session was wired twice (startup + web-contents-created),
  registering two select-hid-device listeners that both invoked
  Electron's one-time callback. Session wiring is now once-per-session
  (WeakSet) with a strictly-once callback guard; regression tests added.

## 1.0.1 — 2026-12-19

- Fix dongle probe interface selection: v1.0 sent the FF80 probe on the
  FF70 interface (first FEFC device), which answered `0F 01 FE 0E...`.
  Probe v2 targets FF80:0001 specifically and tries documented AA 10
  framings sequentially (32/64-byte, truncated/wired header), read-only.

## 1.0.0 — 2026-12-19
Complete standalone application release.
- Key remapping (base + Fn) with slot-map verification wizard gate
- Lighting effects with names, live RAM preview
- Per-key RGB painting (stored table + per-key mode switch)
- Clock sync; experimental screen image/GIF upload (FF67)
- Profiles: save/load/export/import JSON; auto-backup before every write
- Device status (battery/firmware/link), auto-reconnect, dark UI, app icon
- 2.4GHz dongle (0C45:FEFC) discovery + passive listen; dongle writes
  disabled pending read-probe proof
- Windows packaging: electron-builder NSIS installer + portable exe
- 25 unit tests incl. write-allowlist and keymap-safety guards

## 0.4.0 — 2026-12-19
- First enabled write: lighting effect (cmd 23), gated + read-back verified
  on hardware (brightness 6→5, restore verified)

## 0.3.0 — 2026-12-19
- Read-only full config dump; clipboard fix

## 0.2.0 — 2026-12-19
- FF68 connect, passive listen, AA 10 device-info probe (proven on unit)

## 0.1.0 — 2026-12-19
- Device discovery scaffold; writes disabled
