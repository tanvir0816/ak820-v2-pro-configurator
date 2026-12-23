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

## Light bar (2026-12-23)
- Front/side light bar is a separate subsystem from key lighting:
  Fn+Enter cycles only the bar effect (one mode fully off; manual
  says 6 slide modes, count unconfirmed); Fn+Left, Fn+minus and
  Fn+Down affect only the key light (colour/speed/brightness).
- No documented app command for the bar; v1.3.0 ships a read-only
  calibration diff tool (system-options 0x11 + lighting-effect 0x13
  before/after Fn+Enter) instead of guessing a write. See
  docs/light-bar.md. Per-key Design Studio (presets incl. Bangladesh
  flag, drag-paint, saved designs) is canvas-only until the existing
  gated cmd 0x24 Apply; not yet hardware-tested.

## Screen GIF + lighting rainbow (2026-12-23, v1.2.0, wired)
- Uploaded a GIF that itself has 1 frame, twice, at 128x128: log
  `Screen upload complete: 1 frames 128x128` both times (~1.3 s);
  all 9 packets acked `55 41` (loop throws otherwise). GIF page
  black; clock/menu pages OK via knob. Author recovered the screen
  (method unrecorded). File identity/dimensions unknown — not
  assumed to be a prepared test GIF.
- Lighting write same session: all chunk echoes MATCH, read-back
  MISMATCH `rainbow written=0 read=1`, write gate closed. Byte 8
  (colorMode) is normalised by this firmware at least in that mode.
- v1.3.1 response: duplicate single stills to 2 frames, calibration
  still first, decode/ack logging, rainbow-only note. NOT yet
  hardware-tested. Full analysis: docs/screen-upload.md.

## Per-key apply + mode normalisation (2026-12-23, v1.3.2, wired)
- First per-key Design Studio hardware test: colour table write
  (cmd 0x24) echo MATCH + read-back VERIFIED. Then the effect switch
  to per-key mode: Lighting echoes MATCH, read-back MISMATCH
  `mode written=128 read=20`, write gate closed, Apply disabled
  thereafter. Status: "Colours stored and verified, but effect mode
  switch was not verified".
- Conclusion: this firmware normalises per-key mode 128 (0x80) to
  mode 20 (Per-key table A) — it does NOT read back 0 as Keymotion's
  generic quirk note suggested. 20/21/128 all show the per-key table.
- v1.3.3 response: compare accepts written 20/21/128 reading back
  20/21/128/0 with a logged note (off/built-in modes strict);
  mode-switch read-back differences no longer close the gate;
  duplicate 128 dropdown entry removed. NOT yet hardware-tested —
  retest: apply a design, then apply again without reconnecting.

## Light-bar calibration round 1 (2026-12-23, v1.4.0, wired)
- 7 wizard captures, Fn+Enter between each: system-options (0x11,
  56 B) and lighting-effect (0x13, 16 B) identical every step —
  "no bytes changed" 7/7. Effect block throughout:
  `14 FF FF FF 00 00 00 00 01 03 04 00 00 00 00 00` (mode 20 per-key).
- Conclusion: bar state is not in 0x11/0x13 (presses assumed
  registered; bar was seen cycling incl. off in the earlier test).
- v1.4.1 response: round-2 wizard captures ALL documented read
  blocks each step (0x10/0x11/0x13/0x12/0x16/0x1C/0x14/0x33/0x15),
  diffs all, missing-block tolerant, compact copy format, UI asks to
  confirm the bar visibly changes per press. NOT yet hardware-tested.

## Light-bar calibration round 2 + official driver (2026-12-23, v1.4.1, wired)
- 7 wizard captures, Fn+Enter between each, bar visibly cycling
  (author-confirmed): ALL 9 documented read blocks (0x10/0x11/0x13/
  0x12/0x16/0x1C/0x14/0x33/0x15) byte-identical every step.
  Bar state is not exposed via documented AA reads.
- Author reports the OFFICIAL driver has a light-bar option, but
  using it disconnects the keyboard. A vendor command likely exists;
  its bytes are undocumented in community sources (round-3 research,
  docs/light-bar.md). No guessed write implemented.
- v1.4.2 response: round-3 passive-listen wizard (6s windows,
  records input reports during Fn+Enter, read-only) + honest UI
  copy. NOT yet hardware-tested.

## v1.5.0 hardware tests — run 2026-12-24 (results below)
- Light-bar round 4: 12-block calibration incl. light-box 0x1B /
  side-light 0x1D across Fn+Enter (read-only) — identifies block +
  mode values if exposed. Experimental 0x2B/0x2D write only after.
- Macros: write a harmless text macro (cmd 0x25), read-back verify,
  bind + play. System settings: one field at a time (polling change
  re-enumerates USB). Musical Rhythm live frames wired. Second
  colour, game presets, live mirror, onboard profile (only if
  maxProfile > 1 reported).


## v1.5.0 hardware verification (2026-12-24, wired, test unit)
- **Design Studio Apply:** works, including repeat Apply without
  reconnecting (the v1.3.3 normalisation fix holds on hardware).
- **Screen:** calibration still displays; GIF upload displays.
  128×128 geometry and the 2-frame duplication fix are confirmed.
- **Macros:** text macro write read-back VERIFIED, then restored to
  0 macros. (Binding a key to a macro still needs wizard anchors.)
- **System:** read polling=8000Hz, keyDelay=2, system=Windows,
  knob=volume, nkro=0, sleepRaw=5. Polling rate was not changed
  (re-enumerates USB).
- **Clock format: verified NON-functional (2026-12-24).** The
  format byte (system-options byte 7, `tftDisplayTime`) written as
  both 0 and 1 read back correctly, but the display kept showing
  24-hour style (00:45) in both cases, even after clock sync
  (cmd 34, echo MATCH) and a knob page refresh. The firmware
  ignores the flag / always displays 24h. The 12/24-hour option was
  removed in v2.0.1; byte 7 is preserved exactly on system writes
  and reported raw as `clockFmtRaw`. Clock sync itself works.
- **Musical Rhythm:** demo live frames ran, keys visibly moved,
  Stop returned to the saved effect.
- **Light bar round 4:** 12 blocks read across 7 Fn+Enter steps
  (incl. light-box 0x1B and side-light 0x1D, both all-zero,
  identical hashes); nothing changed except the battery byte.
- **Light bar experimental writes (explicitly approved, one at a
  time):** light-box 0x2B mode 1 then mode 5 (brightness 3) →
  echo mismatch at addr 0, write gate closed, bar unchanged, no
  disconnect. After app reconnect, side-light 0x2D mode 5 → bar
  still lit. **Conclusion: this firmware does not implement host
  light-bar control; Fn+Enter only. Do not retry these writes.**
  v2.0 removes the wizards and the write paths entirely.
- Still pending: Bangladesh-flag disc slot confirmation, saved-design
  Apply after app restart, dongle per-key spot-check, macro binding,
  brightness restore after dongle test.

## Slot map verification (2026-12-24, wired, test unit)
- Wizard anchors: Esc=0, Caps=48, A=49, Space=83 (F13 arrived each).
  Enter at predicted slot 60 failed (slot 60 is the physical \ key);
  an early Bksp anchor at slot 29 was wrong.
- Batch F-key test + right-side probe arrivals pinned the true slots:
  Bksp=92, Del=106, PgUp=105, End=107, \=60, Enter=76, Right Shift=75,
  Up=90, Left=88, Down=89, Right=91. PgDn arrived unchanged while its
  usage slot 108 was skipped by the probe cap, so **PgDn=108 is
  inferred**, not directly probed.
- Home is Fn+Del; there is no physical Home key (slot 104 stores the
  Home usage). Physical right column: Del, PgUp, PgDn, End, Right.
- Baked into v2.1.0 layout/profile defaults; Del is remappable,
  protected slots remain 13–15, 85, 126, 127.
