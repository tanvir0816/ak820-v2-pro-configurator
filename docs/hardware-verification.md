# Hardware verification log

Verified on a real Ajazz AK820 V2 Pro (USB wired, `0C45:80B1`), 2026-12-19.

## Enumeration
- Vendor HID collections: `FF68:0061` (input+output report 0, command
  channel) and `FF67:0061` (input+output+feature report 0, screen channel),
  plus standard keyboard/mouse/consumer collections.
- Passive listen on `FF68`: no input reports from key presses or knob
  turns — the vendor channel only answers requests.

## Reads (all proven)
- `AA 10` device info: reply `55 10 30 …` echoing VID/PID; decoded
  macro memory 4608 bytes, firmware bcdDevice `0x0138`, model `0x0029`,
  battery percentage + charge state, max screen frames 255.
- Full read-only dump: system options, lighting effect, base keymap
  (98/128 non-zero slots), Fn keymap (identical to factory Fn keymap),
  per-key colors (80 lit entries), live colors, macros (empty, full
  4608 bytes read OK).

## Lighting effect layout (confirmed offsets)
- Read form: `0B FF FF FF 00 00 00 00 01 06 03 00 00 00 00 00`
  → mode 11, color `FFFFFF`, rainbow on, brightness 6, speed 3, direction 0.
- Brightness reaches at least 6 on this firmware (docs for sibling boards
  say 1–5 / 0–5); the app allows 0–6 and refuses 7+.
- Write form canonicalises byte 4 to `FF` and tail to `AA 55`; both read
  back as `00` (write-side markers, not stored).

## First write test
- Brightness 6 → 5 via `AA 23`: echo matched byte-for-byte, read-back
  verified brightness 5.
- Restore original: brightness written back to 6, verified again.
- No other write commands are enabled.

## Dongle enumeration (2026-12-19)
- "HS USB Dongle" 0C45:FEFC; FF70:0071 + FF80:0001 vendor collections;
  no FF68/FF67. FF80 probe v1.0 hit FF70 by mistake (0F 01 FE 0E reply); v1.0.1 probe v2 targets FF80 with ranked AA 10 variants, awaiting run.

## v1.0 status
- Implemented behind gates, awaiting hardware tests: keymap 22/26
  (wizard-gated), per-key 24 + mode 0x80, live 32, clock 34,
  screen 50 experimental (128x128 default, 140-frame cap),
  profiles/backup/restore, dongle probe.

## Dongle config proof (2026-12-19, v1.1 test → v1.2)
- FF80 config reads matched wired: effect mode 11 / brightness 6 /
  speed 3, base keymap 98/128, Fn keymap 98/128; battery 36-37%,
  link byte 2.
- FF80 lighting write brightness 6->5 (cmd 23): echo MATCH,
  read-back VERIFIED. Full dongle config (lighting, remap, per-key,
  clock) unlocked in v1.2 behind the same gates; screen upload
  wired-only (FF67 absent on dongle).
