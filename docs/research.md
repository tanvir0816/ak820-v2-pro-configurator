# Research notes — Ajazz AK820 V2 Pro (2026-12-19)

## Verified / sourced
- AK820 V2 Pro is a distinct model from AK820 Pro: 75%, 81 keys + knob, 0.9" TFT screen,
  tri-mode (USB-C / 2.4GHz / Bluetooth), 8000Hz polling wired + 2.4GHz, 10,000mAh battery,
  20 RGB modes, hot-swappable. Retail/manual listings in BD/EG (Star Tech, GearyBD, TechlandBD, noon).
- Official configuration is a web driver. Ajazz's DriveAll portal is https://ajazz.driveall.cn/
  (Chrome/Edge, WebHID). AK820 V2 product pages say configuration runs through a web-based
  driver and custom screen images/animations upload through it.
- Community WebHID tools exist for AK820 Pro / MAX, NOT verified for V2 Pro:
  - igordev96/AJAZZ-AK820-Pro-Driver — tested on AK820 Pro VID 0C45 PID 8009; also lists 800A/FDFD.
    Remap, Fn overrides, screen clock/GIF (128x128), 20 lighting effects, per-key colour.
  - BakulBd/OpenKey — AK820 MAX/MAX PLUS 0C45:8009 verified; "other AK820 variants: community
    or research status". Its AJAZZ Web-Driver/Hub AA/55 family covers 72 models (AK680 MAX/V2,
    AK820 MAX HE, AK980...) with sonix-aa55/hub-aa55 adapters — V2 Pro not named as verified.
  - MemerGamer/AjazzAk820ProUnofficialWebdriver — AK820 Pro, 64-byte unnumbered HID feature
    reports, vendor collection usagePage 0xFF13 interface 3.
- Bluetooth does not expose the config interface on AK820 Pro community tools; use USB-C or dongle.

## NOT verified (do not assume)
- AK820 V2 Pro VID/PID (wired and 2.4GHz receiver may differ).
- Whether V2 Pro uses the AK820 Pro protocol, the AA/55 hub protocol, or something else.
- Screen resolution/protocol for GIF upload on V2 Pro (0.9" TFT; AK820 Pro tools used 128x128).
- Whether community tools recognise/support the V2 Pro at all.

## Next verification steps
1. Get VID/PID + HID collections from the author's actual board (this app's discovery screen,
   or Windows Device Manager).
2. Compare against 0C45:8009/800A/FDFD and AA/55-family IDs.
3. Only then, with official driver ready for recovery, test ONE harmless write (clock sync)
   behind a confirmation dialog. Never firmware-flash or factory-reset from this app.

## Update 2026-12-19 — the author's board enumerated (USB wired)
Real data from the discovery build: productName "AJAZZ KEYBOARD", VID 0C45,
PID **80B1**, collections FF68:0061 (input+output report 0, no feature),
FF67:0061 (input+output+feature report 0), plus standard keyboard/mouse/
system/consumer collections.

### Protocol identification: Sonix AA/55 family (strong evidence)
- OpenKey catalogs `0C45:80B1` under its **sonix-aa55** adapter ("AJAZZ online-driver
  protocol (AA/55 output reports)": FF68 64-byte command pipe, FF67 TFT pipe) and lists
  it as AK820 MAX HE. Caveat: OpenKey says that adapter is simulator-tested only,
  never run on hardware by them; status "community".
- Keymotion's AA-family protocol reference: FF68 = 64-byte output-report commands,
  each answered by a 64-byte input report starting `55`; FF67 = 4104-byte screen
  packets. Request framing `[AA, cmd, LEN, ADDR lo/hi, 0, LAST, 0, data…]`.
  Command `10` read (48 bytes) = device information, "always the first request".
  Their AA measurements are from a related 769-firmware board, not an 80B1.
- HallJoy issue #9: AK820 MAX **80B1** tester log includes a GET_DEVICE_INFO (0x10)
  reply `55 10 30 00 …` echoing VID/PID; AK680 V2 HE (80BC) shares the Sonix
  firmware/interface layout (MI_02 FF68:0061, MI_03 FF67:0061).
- igordev96's driver targets the older AK820 Pro (8009, FF13 feature reports) —
  NOT tthe author's board's family. Do not port its writes.

### Verified vs inferred
- Verified: the author's wired identity 0C45:80B1 + FF67/FF68 collection shape.
- Strongly inferred: AA/55 framing and `AA 10` device-info read apply to the author's board
  (same PID + shape as documented AA-family boards).
- NOT verified: any config write (keymap 22/26, effect 23, per-key 24, clock 34,
  screen 50 on FF67), key-index layout for the V2 Pro, screen geometry/frame limit,
  2.4GHz receiver IDs. Field layout of the device-info reply varies by firmware,
  so the app logs raw hex.

### App change
Discovery defaults to PID 80B1. New probe section: connect FF68 only, passive
input-report listener (sends nothing), and a confirmation-gated `AA 10` read.
All config writes remain disabled.

## Update 2026-12-19 — AA/55 PROVEN on the author's unit (device-info read)
The author ran v0.2 wired. Passive listen: no vendor-channel input reports from
key presses (expected — FF68 only answers requests). `AA 10` query answered
immediately: `55 10 30 00 00 00 01 00 | 00 00 00 12 45 0C B1 80 38 01 00 00
01 00 29 00 00 22 01 00 00 00 FF 00 00 02 00 02 00 …`
Decoded with Keymotion's AA device-info layout (data block offsets):
macro memory 0x1200 = 4608 bytes, VID/PID echo 0C45:80B1 (confirmed),
firmware bcdDevice 0x0138, model code 0x0029, link 0 (cable),
battery 0x22 = 34%, charge state 1, max screen frames 0x00FF = 255
(guess: may be "not reported"/cap; Keymotion 769 reported 146),
screen orientation 0. Battery/charge/frames are as-documented fields,
not independently confirmed on this firmware.
Copy-log failed in v0.2 (clipboard writeText, document not focused) —
fixed in v0.3 via Electron clipboard IPC + fallbacks.

### v0.3 read-only config dump (documented reads, Keymotion AA reference)
Framing `[AA cmd LEN ADDRlo ADDRhi 0 LAST 0]`, LEN<=56, 56-byte chunks,
reply `55 cmd LEN ADDR…` matched per chunk, 3 tries, 700ms timeout.
Implemented reads: 10 device-info (48), 11 system options (56, raw),
13 lighting effect (16), 12 base keymap (512), 16 Fn keymap (512),
1C factory Fn keymap (512), 14 per-key colors (512), 33 live colors
(512), 15 macros (full reported macro memory, 4608 if sane, else 400).
Parsers: effect fields, keymap non-zero slots + page histogram
(slot→physical key map for V2 Pro still unverified), color-table valid
tags/lit entries, macro pointer table. All writes remain disabled;
buildRead refuses non-read commands by construction (unit-tested).

### Still unverified
Any config write; slot→key index layout; effect mode/color read-back
quirks on this firmware (Keymotion: modes 0/20/21/128 read as 0, custom
color reads FFFFFF); screen geometry/packets on FF67; dongle IDs;
system-options (11) field layout.

## Update 2026-12-19 — full dump OK; lighting layout reconciled; v0.4 first write
Dump succeeded fully (see dump-2026-12-19-summary.md). Lighting effect read:
`0B FF FF FF 00 00 00 00 01 06 03 00 00 00 00 00`.
Reconciliation vs docs:
- Keymotion AA + OpenKey sonix-aa55 encoders agree on WRITE form:
  `MODE R G B FF R2 G2 B2 RAINBOW BRIGHT SPEED DIR TYPE 00 AA 55`
  (OpenKey codecs.ts encodeLedEffect: byte4 driverSetting always 0xFF,
  tail AA 55; Keymotion AA effects section same layout).
- the author's READ has byte4=00 and tail 00 00: the 13 read returns the RAM
  effect, normalised — write-side markers are not stored/reported. So a
  write must SEND FF/AA55, and read-back must NOT expect them.
- Brightness read 6 exceeds Keymotion AA 1-5 and OpenKey 0-5 (other
  boards). This firmware's scale reaches >=6, likely 0-6 (7 steps, as on
  some sibling Sonix boards). v0.4 allows 0-6, refuses 7+. Speed 3 and
  direction 0 fit documented 0-5 / 0-3; those ranges are documented-only.
- Mode 11 + rainbow + speed 3 matches the family factory effect shape
  (Keymotion example: mode 11 rainbow brightness 5 speed 3), supporting
  the field offsets. Color FFFFFF is the documented custom-color read-back.
Confirmed: offsets for mode/color/rainbow/brightness/speed/direction on
tthe author's unit (values sane + factory-shape match). Inferred: brightness max
exactly 6; speed/direction ranges; per-mode names (UI uses numbers).
v0.4 enables ONLY cmd 23 through: fresh read -> confirm dialog with exact
before/after bytes -> single write -> echo byte-match -> read-back compare
(quirks: modes 0/20/21/0x80 read 0, color FFFFFF, byte4/tail 00) ->
Restore original (same gate). Any mismatch/timeout closes the gate.
All other writes (22/24/25/26/32/34/50/0F) remain refused, unit-tested.
Slot->key hypothesis: docs/slot-map-hypothesis.md (16-wide matrix).

## Update 2026-12-19 — v1.0 write commands, screen, dongle
- Write map (Keymotion AA + OpenKey sonix-aa55, high confidence family-level):
  base keymap 22 / Fn 26 / effect 23 / per-key 24 / macros 25 / live 32 /
  clock 34 / screen 50 (FF67). Whole-table writes from addr 0, 56-byte
  chunks, echo + read-back; flash page-erase/AND quirk forbids patching.
  All-zero keymap entries read back as factory entries. Protected: knob
  13-15, Fn 85, tail 126-127 (AK980 numbers; AK820 hypothesis, wizard-gated).
- Effect names 0-19 reconstructed (Off, Static, Single on/off, Starlight,
  Fluttering, Colorful, Breathing, Spectrum, Outward, Scrolling, Rolling,
  Rotating, Explosion, Launch, Ripples, Flow, Pulse, Slanted rain,
  Shuttle); 20/21/128 show per-key table, read back as mode 0.
- Clock 34: 5A 01 5A + binary local time + weekday, LEN 24, echo only.
- Screen 50: 4104-byte packets AA 50 idxLE totLE 50 06 + 4096 blob bytes;
  blob = 256-byte header (count, delays in 2ms for all but last, 0, FF…)
  + RGB565-LE frames; ack 55 41 00 01 per packet (not proof). Geometry:
  OpenKey hardcodes 128x128 for FF67; V2 Pro 0.9" resolution undocumented,
  128x128 best-supported inference. Frames capped at 140 in-app despite
  maxFrames=255 (sibling-board menu-graphics overwrite precedent).
- System options write is 21 (not 25=macros); layout documented, sleep/
  keyDelay encodings unknown, Keymotion never writes it. Not implemented.
- Identity caveat: 80B1 also catalogued as AK820 MAX HE; Driveall has two
  80B1 configs by product string ("AK820MAX" no TFT, "AJAZZ KEYBOARD" +
  tft). Author's unit: "AJAZZ KEYBOARD" + TFT + maxFrames 255.
- Dongle: HS USB Dongle 0C45:FEFC, FF70:0071 + FF80:0001, no FF68/FF67.
  FF80 documented AA 10 truncated forwarding (battery byte 25); FF70
  undocumented, never probed. See docs/dongle.md.
