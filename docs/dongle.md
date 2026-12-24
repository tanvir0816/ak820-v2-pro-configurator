# 2.4GHz dongle support — findings & plan

The official web driver does not configure over the 2.4GHz dongle. Making
this app work over the dongle is a differentiator, researched 2026-12-19.

## Enumerated on the test unit
- Product: **"HS USB Dongle"**, VID `0C45`, PID **`FEFC`**
- Vendor collections: `FF70:0071` (input+output report 0) and
  `FF80:0001` (input+output report 0), plus standard
  keyboard/mouse/consumer/system. **No `FF68`/`FF67`** — the wired AA/55
  transport does not reappear on the dongle.

## What the evidence says
- **`FF80:0001` is a documented AA forwarding pipe on this exact PID.**
  BatteryHub/HaloBattery (recovered from AULA HUB, confirmed on F87 Pro
  V2C; MK87PRO + HS USB Dongle verified in JKWTCN/BatteryMonitor):
  32-byte payload, request `AA 10 00…`, reply `55 10 …`, battery % at
  byte 25. That offset matches wired AA device-info exactly (8-byte
  header + data byte 17), with VID/PID echo at bytes 12–15 and link byte
  at 24 (2 = receiver). So FF80 forwards at least the device-info read,
  truncated to 32 bytes.
- **`FF70:0071` is undocumented** on FEFC and everywhere else it appears
  (secondary collection on FEF9/MCHOSE/AULA receivers, 32- or 64-byte
  payload depending on receiver). Possibly pairing/update/status.
  **This app never sends anything on FF70.**
- No credible source documents full config (keymap/lighting/macro writes)
  over FEFC. The receiver may whitelist command `0x10`. AA writes are
  flash operations with poor bounds checking, so write forwarding must
  not be assumed.
- Older Sonix dongles (`FEFE`/`FDFD`, `FF60` 32-byte record protocol:
  identity/battery/clock/effect) are a different generation; their frames
  are never sent to FEFC. Newer `FEF9`-class receivers relay AA over
  64-byte `FF60` (AULA F87S precedent) — not this dongle.
- Screen upload over dongle has no precedent anywhere; not promised.

## Implemented in v1.0
- Dongle discovery (`0C45:FEFC` + candidates) with collection dump.
- Passive listen on the dongle (sends nothing).
- **Confirmation-gated read-only probe**: one 32-byte `AA 10` request on
  FF80, one retry, strict `55 10` + battery validation, full raw logging.
- All config writes over dongle **disabled** until (a) the read probe
  succeeds on the test unit and (b) write forwarding/chunking is
  proven by a vendor capture or a reversible gated test.

## What to run / send back
1. Dongle plugged in, keyboard switched to 2.4G and awake (press a key),
   official driver closed, cable unplugged from keyboard.
2. App → **Connect keyboard** (or Device & log → Scan dongle candidates)
   → pick HS USB Dongle. Send the discovery JSON if collections differ.
3. Device & log → **Dongle read-only probe (FF80 AA 10)…** → confirm.
4. Copy log → send the whole log (probe request, raw reply, parsed
   battery/IDs/link). Also note the battery % shown on the keyboard
   screen at that moment for cross-check.
5. Negative control if possible: repeat with keyboard off — reply should
   stop (the keyboard, not the receiver, answers).

## v1.0 probe result (2026-12-19) — wrong interface, fixed in v1.0.1
Two probe runs, keyboard awake in 2.4G, each attempt:
- Sent 32-byte `AA 10 00...`
- Immediate 64-byte reply `0F 01 FE 0E 00...` (rest zeros), no `55 10`

Root cause: **app bug, not protocol failure.** FEFC exposes each HID
interface as a separate WebHID device; `adoptDevices` picked the first
FEFC device, which was the **FF70:0071** interface (64-byte reports),
and sent the probe there despite the UI claiming FF80. The documented
FF80 channel (BatteryHub `ajazz_aula_receivers.cpp`: filter
FF80:0001, 33-byte reports incl. report ID 0, send `00 AA 10` hidapi
buffer, accept `55 10` battery byte 25) was never addressed.

`0F 01 FE 0E...` is therefore an **FF70 status/error/ack frame**
(undocumented; `FE` plausibly echoes the FEFC receiver family, `0E`
unknown). It proves FF70 answers output reports with a fixed status
frame; its semantics are unknown and FF70 remains unprobed by design.

### Probe v2 (v1.0.1)
Targets FF80:0001 specifically (granted-device search, then a
usage-filtered picker), logs every FEFC interface + report item sizes,
then tries read-only AA 10 variants sequentially, stopping on a valid
`55 10` (32- or 64-byte, battery byte 25 validated):
1. 32B `AA 10 00...` — documented FEFC framing (strongest evidence)
2. 32B `AA 10 30 00 00 00 01 00...` — wired AA header (Keymotion)
3. 64B `AA 10 00...`
4. 64B wired AA header
Send errors (descriptor size mismatch) are logged and skipped.

## Probe v2 result (2026-12-19) — AA forwarding PROVEN
`Dongle probe OK (ff80-32-documented): battery 37% · link byte 2.`
The documented 32-byte `AA 10 00...` request on FF80:0001 returned a
valid `55 10` reply on the test unit. Wired IDs/firmware read
`0000` in the truncated reply, so identity fields over dongle are not
trusted; battery (byte 25) and link (byte 24, 2 = receiver) match the
wired layout. This proves the receiver forwards at least AA command
0x10 to the keyboard and returns its reply, truncated to 32 bytes.

## Does FF80 forward other AA commands? Evidence vs inference (v1.1 research)
- **Documented/proven:** only `AA 10` device-info (BatteryHub/HaloBattery
  source + test unit). No credible source documents reads
  13/12/16/14 or any write over FEFC/FF80. OpenKey has no FEFC adapter
  (its sonix-dongle is the older FDFD/FF60 generation, different
  framing + checksum; never sent here). Keymotion AA docs describe the
  wired FF68 transport only.
- **Inference:** FF80 is a truncated AA pipe: 32-byte payload, 8-byte
  AA header (`AA cmd LEN ADDRlo ADDRhi 0 LAST 0`), leaving **24 data
  bytes per chunk** vs 56 wired. If forwarding is generic, reads chunk
  at 24 bytes (512-byte keymap = 22 chunks) and the 16-byte lighting
  effect fits a single chunk for both read (13) and write (23).
- **Risk if inference is wrong:** receiver may whitelist 0x10, drop or
  misroute other commands, or reply with status frames. Reads are safe
  to test (no state change; strict cmd/addr/len validation, raw
  logging). A write could be dropped (detected by echo/read-back) or,
  worst case, misinterpreted — hence exactly one experimental write
  (lighting brightness, single step, restorable) behind successful
  reads, confirmation, echo + read-back, gate-close on mismatch.
  Keymap/per-key/clock/live/screen writes over dongle remain refused
  in code until forwarding is proven per command.

## Implemented in v1.1 (dongle config, experimental)
- Transport abstraction: wired FF68 (64B/56B data) vs dongle FF80
  (32B/24B data); per-transport capability gating in UI.
- Dongle status on connect via proven AA 10 (battery/link).
- **Dongle config reads** button: effect (13) + base/Fn keymaps
  (12/16) in 24-byte chunks, strict validation, raw request/reply
  logging. Success this session unlocks the write test.
- **Experimental dongle brightness write test**: single-step brightness
  change via cmd 23 in one 32-byte frame, same gated flow as wired
  (effect auto-backup, fresh read, confirmation, echo, read-back,
  Restore original, gate-close on mismatch). Normal Lighting Apply
  also works over dongle once reads succeed.
- Claim boundary: device-info forwarding is **proven**; config
  read/write forwarding is **pending the author's v1.1 test**.

## Config reads + write result (2026-12-19) — dongle config PROVEN
The v1.1 test on the test unit succeeded end to end:
- **Config reads over FF80 matched wired exactly:** lighting effect
  mode 11, rainbow on, brightness 6, speed 3; base keymap 98/128
  non-zero slots; Fn keymap 98/128. Battery 36-37%, link byte 2.
- **Lighting write over FF80 verified:** brightness 6->5 via cmd 23 in
  one 32-byte frame; echo MATCH byte-for-byte; read-back brightness 5,
  `read-back VERIFIED`; auto-backup saved first; Restore available.

So FF80 forwarding is generic AA, not a 0x10 whitelist: the receiver
forwards AA frames truncated to a 32-byte payload (8-byte header +
24 data bytes/chunk). The official web driver cannot configure over
the dongle; this app can.

## Implemented in v1.2 (full dongle config)
- Lighting effects (cmd 23), key remapping base + Fn (cmd 22/26,
  still wizard-locked until 4 slot anchors verified), per-key RGB
  (cmd 24) and clock sync (cmd 34) over FF80, whole-table at 24-byte
  chunks, with the identical gates as wired: auto-backup, fresh read,
  confirmation with before/after, per-chunk echo, read-back
  verification, Restore original, gate-close on mismatch. Dongle
  writes send each chunk once (no blind retry over RF).
- Profiles/backup/restore and the full read dump work over dongle.
- **Screen image/GIF stays wired-only** — it needs the FF67 channel,
  absent on FEFC; refused in protocol gating, UI and handler.
  Live preview (cmd 32) also stays wired-only for now.
- Claim boundary: reads + lighting write are hardware-proven over
  dongle; remap/per-key/clock over dongle use the same proven
  transport and gates but await their first per-feature hardware
  test, exactly as on wired.


## Per-key Apply speed (v1.0.0)

AK820 per-key Apply used to feel late vs Aula F75 Max dongle
(Tanvir, 2026-12-25). Not chunk size: FF80 carries 24B data/frame
(32B payload - 8B AA header, documented limit) vs Aula receiver
28B/frame — comparable. The old AK820 path sent 199 dongle frames
(92 wired): fresh read, full auto-backup re-read of every block
including macros, pre-write re-read, write, read-back, effect
mode switch, plus 2x300ms sleeps; visible change only at the end.
Aula dongle sends wake + mode + 21 chunks and nothing else.
v1.0.0 scopes the gated-write backup to the block being written
(from the fresh read; per-key adds the 16B effect block, reused
for the mode switch), drops the re-read and sleeps, and keeps
per-chunk echo-check + full read-back: 69 dongle frames (33 wired).
