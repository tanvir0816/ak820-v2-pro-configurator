# Official-driver feature parity audit (2026-12-23)

Research only. No app code was changed and nothing was sent to a keyboard.

Scope: AK820 Configurator v1.4.2 vs the official DriveAll driver
(ajazz.driveall.cn; tabs seen on the test unit: Main Panel Lighting
Effects | Light box light effect | Musical Rhythm) and the feature set
documented for this board class (Sonix AA/55, FF68 command pipe / FF67
screen pipe). Author's unit: AK820 V2 Pro, wired `0C45:80B1`, dongle
`0C45:FEFC` FF80 config proven.

## How to read this audit

Status per feature:

- **Have** — implemented in v1.4.2 (hardware-verified or behind the
  existing gates: auto-backup → fresh read → confirm → echo → read-back
  → restore).
- **Missing–documented** — not in the app, but an exact command + layout
  is documented in a credible source (cited). "Documented" means
  documented for the AA/55 platform / official bundle, **not**
  hardware-verified on this unit; each still needs the gated first-write
  test on the test unit.
- **Missing–undocumented** — feature exists (official UI / manual /
  sibling boards) but no exact, trustworthy wire layout for this unit,
  or sources conflict. **Do not implement by guessing.**
- **N/A** — not applicable to this unit (different hardware/protocol
  family, or deliberately never implemented).

Evidence strength, strongest first: (1) measured on the test unit
(repo docs); (2) Keymotion AA reference (firmware-code-derived, AA
family); (3) bundle-derived protocol docs that agree with each other
(OpenKey sonix-aa55, wsclx/ak820pro-modder, Briclyaz/AJAZZy,
fraustiz/freejazz, kidush/omarchy-aula-f108pro — all reimplemented from
the official DriveAll bundle, none hardware-verified on an 80B1 V2 Pro);
(4) manuals / retail listings for the V2 Pro; (5) legacy FF13-family
(AK820 Pro `8009`) manuals/tools — **different protocol, never evidence
for wire bytes here**.

Identity caveat that colours everything below: `0C45:80B1` is catalogued
by OpenKey/DriveAll as "AK820 MAX HE" (magnetic), and the bundle's
device table contains an AK820MAX config at PID 32945 = `0x80B1` with
`musicConfig`. The test unit is a V2 Pro (TFT, product string
"AJAZZ KEYBOARD") sharing that PID. So the official driver may load a
config whose tabs/fields do not all match his firmware — the
disconnecting Light box tab (docs/light-bar.md) is consistent with
that. Every "documented" item below is therefore gated on a read-back
or read-only probe on his unit first.

Current app allowlists (src/protocol.js): reads
`10/11/12/13/14/15/16/1C/33`; writes `22/23/24/26/32` (live frame) /
`34` (clock) / `50` (screen, FF67, experimental).

## Parity table

| # | Official / board-class feature | Status | Evidence / exact layout |
| --- | --- | --- | --- |
| 1 | Main-panel effects: 20 modes (0 Off, 1 Static, 2 Single-on, 3 Single-off, 4 Starlight/Glittering, 5 Fluttering/Falling, 6 Colorful, 7 Breathing, 8 Spectrum, 9 Outward, 10 Scrolling, 11 Rolling/Wave, 12 Rotating, 13 Explosion, 14 Launch, 15 Ripples, 16 Flow, 17 Pulse, 18 Slanted rain, 19 Shuttle) + custom per-key (128) | **Have** | Manual: 20 modes, Fn+\| cycles. App: `EFFECT_NAMES` 0–19 + per-key A/B (20/21), cmd `13`/`23`. Names are community reconstructions; count/order agree across sources. |
| 2 | Effect colour, rainbow, brightness, speed, direction | **Have** (direction unlabelled 0–3) | 16 B block: `mode R G B FF R2 G2 B2 colorMode bright speed dir type 00 AA 55`. Unit brightness reaches 6 (official UI elsewhere 1–5); app 0–6 correct for this unit. |
| 3 | Second colour (bytes 5–7) | **Missing–documented** | `secondaryRGB` "for dual-colour effects" (wsclx PROTOCOL.md; OpenKey codecs `r2/g2/b2`). App preserves bytes 5–7 from fresh read but has no picker. Which standard modes use it is not documented; Briclyaz ties it to mode 254 (Heartbeat, other models). Safe to expose behind the existing `23` gate; may be inert on standard modes. |
| 4 | `colorMode` byte 8 beyond boolean | **Have** as rainbow on/off; values >1 **missing–undocumented** | Sources: 0 = mono/single RGB, 1 = rainbow/RGB cycle; wsclx: ">0 = palette variants per mode, exact semantics still being mapped". Unit firmware normalises it on read-back (observed 2026-12-23). Do not offer >1. |
| 5 | `effectModeType` byte 12 | **Missing–undocumented** (app preserves it) | Named in every bundle-derived layout; only documented meaning is sub-mode `0..3` for mode 254 Heartbeat (Briclyaz, other models). No documented effect on modes 0–19/128. Keep preserving, never expose. |
| 6 | Direction value meanings | **Missing–documented, conflicting** | Bundle-derived (fraustiz, hardware-tested AK980 MAX; Briclyaz): 0=Right, 1=Left, 2=Up, 3=Down; per-effect offered pairs: left/right effects `[1,0]`, up/down `[2,3]`. OpenKey/wsclx instead encode 0=Left, 1=Down, 2=Up, 3=Right (marked INFERRED). Keymotion measured on FF13 family: only codes 0/1 differ per effect (10: down/up, 11: right/left, 12: CCW/CW, 16: fwd/back, 18: up-right/down-left). App's unlabelled 0–3 is safe; labelling needs a visual check on the test unit. |
| 7 | Extended effect modes 23–33, 254 Heartbeat, 255 GIF/live-sync | **Missing–undocumented / likely N/A** | Listed for other AA models (Briclyaz). No evidence this firmware implements them. Do not expose. |
| 8 | Per-key / custom lighting (paint, presets, stored table) | **Have** | Cmd `14`/`24`, 512 B, 128×`[slot,R,G,B]`, then effect mode 128→reads back 20 on this unit (verified 2026-12-23). |
| 9 | Light box tab (7 effects + brightness/speed) | **Not implemented by this firmware (verified 2026-12-24)** | Round-4 reads: 0x1B all-zero, unchanged on Fn+Enter. Experimental 0x2B writes (mode 1/5) rejected — echo mismatch, bar unchanged. Official tab disconnects the keyboard. v2.0 removed the write path; Fn+Enter only. See docs/light-bar.md. |
| 10 | Side-light / light bar (Fn+Enter) | **Fn+Enter only (verified 2026-12-24)** | 0x1D all-zero/unchanged; 0x2D mode-5 write left the bar lit. No host control exists on this firmware. |
| 11 | Musical Rhythm / music sync | **Missing–documented** (host-streamed; see §Musical Rhythm) | Official tab exists on test unit. Wire path is host live frames, cmd `0x32` wired — already allowlisted in the app. No stored "music mode" on the keyboard. |
| 12 | Key remap, base layer | **Have** (wizard-gated) | Cmd `12`/`22`, 128×4 B `[page,p1,p2,p3]`; pages 1 mouse, 2 keyboard (+modifier mask), 3 consumer. |
| 13 | Key remap, Fn layer | **Have** (wizard-gated) | Cmd `16`/`26`; factory Fn read `1C`. |
| 14 | Factory-default restore (keymaps) | **Have** | Zero entries → firmware substitutes defaults; app also stages defaults. Official "Factory default" button reads default matrix `1F` (base) / `1C` (Fn) — app reads `1C` only; `1F` read is **missing–documented**, read-only, trivially safe. |
| 15 | Knob remap (rotate/press) | **N/A** | Official bundle has wheel-key UI but no device populates `wheelKeys`; AK820 Pro knob is firmware-fixed Volume±/Mute (wsclx HANDOFF §6.9i, confirmed; OpenKey: "wheelKeys is empty"). App correctly protects knob slots 13–15. Manual's "customized via software" is not borne out. |
| 16 | Knob function mode (volume / keyboard brightness / screen brightness) | **Missing–documented** | Game-mode byte 16 `pushButtonMode` 0/1/2 (fraustiz; OpenKey codec). Part of the `11`/`21` block below; whether this model's official config shows it is unknown. |
| 17 | Macros: record/edit/bind | **Missing–documented** (exact layout in §Macros) | Cmd `15` read (app: pointer table only) / `25` write (not allowlisted); bind via keymap page 6. Manual: software macro creation. Unit macro memory 4608 B, currently empty. |
| 18 | Advanced keys: DKS / MT / TGL / SOCD / RS / MPT / CB combo | **N/A for this unit** (documented for HE models) | Keymap pages 7–15 exist in the bundle enum; DKS needs table `18`/`28` (64×16 B); MT/TGL/SOCD/RS/MPT are Hall-effect travel features. Author's unit is not HE. CB (page 7, combo) is the only one that could apply to a mechanical board, but app deliberately refuses to introduce page-7 entries and no source verifies it on this firmware. Do not implement. |
| 19 | Screen clock sync | **Have** | Cmd `34`, `5A 01 5A` + binary local time + weekday. Note: official payload is 10 B; app sends 24 B zero-padded (Keymotion AA form). Echo-only, no read-back — app says so. |
| 20 | Screen image/GIF upload | **Have** (experimental-gated, wired-only) | Cmd `50` on FF67, 4104 B packets, 256 B header + RGB565-LE. Geometry 128×128 hardware-verified 2026-12-24: calibration still + GIF display (docs/screen-upload.md). |
| 21 | Screen built-in animation index / material | **Missing–undocumented** | `SET_TFT_BUILT_IN_INDEX 0x51` and `SET_TFT_MATERIAL 0x4D` exist in the bundle enum; payload/count unknown (OpenKey: "built-in count unknown"). Fn+Delete toggles clock/user page on sibling boards (firmware, no app needed). Do not send `51`/`4D`. |
| 22 | Screen system info (CPU/GPU/weather/humidity) | **Missing–documented** | Manual claims it (wired + driver). Cmd `34`, 24 B: `[6]=0x5A, [12] CPU%, [13] CPU°C s8, [14] GPU%, [15] GPU°C, [16–18] cur/max/min temp s8, [19] weather 0–23, [20] humidity`, rest 0; echo `55 34`; official pushes every 8 s, no retries (wsclx RESEARCH_NOTES/tft-page; hardware-echoed on a sibling board 2026-12-22). Host data sources are the real cost (temps/weather need OS APIs/network — conflicts with offline design). |
| 23 | System settings block as a whole | **Missing–documented** (exact layout in §System settings) | `GET_GAME_MODE 0x11` (app reads raw, shows nothing) / `SET_GAME_MODE 0x21` 56 B (not allowlisted). Manual: "global settings". |
| 24 | Sleep timer | **Missing–documented layout, conflicting encoding** | Byte 3 `sleepTime`. Bundle-derived for newer models: minutes, 0=never, slider 1–30 (fraustiz, Briclyaz; AK820 MAX HE backup has 10). Older AK820 Pro config: preset index 0–5 = never/1/5/10/15/30 min (wsclx SLEEP_PRESETS, confirmed vs official export). Author's unit reads byte3 = **5** — either 5 min or index 5 = 30 min. **Ambiguous: do not label or write sleep until resolved** (e.g. compare with the value the official UI shows for his unit, read-only). |
| 25 | Debounce / key response (`keyDelay`) | **Missing–documented** | Byte 4, index 1–5 when shown (fraustiz/Briclyaz). Unit reads 2. Legacy-family ms figures (≈2–18 ms) are FF13 evidence, not AA. |
| 26 | Polling rate | **Missing–documented** | Byte 5 `reportRate`: 3=1000, 4=2000, 5=4000, 6=8000 Hz (OpenKey, fraustiz, Briclyaz agree). Unit reads 6 = 8000 Hz, matching the V2 Pro spec. Official UI warns changing it re-enumerates USB. Wireless rate is separate: bytes 18–19 `wirelessReportRate` u16 raw Hz. |
| 27 | Win/Mac system mode | **Missing–documented** | Byte 6 `systemMode`: 0=Windows, 1=macOS, 2=iOS, 3=Android (Briclyaz). Unit reads 0. (Sibling boards also have a physical Win/Mac switch; V2 manual does not document one.) |
| 28 | NKRO toggle | **Missing–documented** | Byte 17 `nkroSwitch` 0/1 (OpenKey codec, Briclyaz). Unit reads 0 (rest of block zero) yet spec claims full-key anti-ghosting — meaning of 0 on this firmware unverified. Read/display first. |
| 29 | Win / Alt+Tab / Alt+F4 locks ("game mode") | **Missing–documented** | Byte 1 `gameMode` is a lock bitmask: bit0 disable Win, bit1 disable Alt+Tab, bit2 disable Alt+F4 (Briclyaz). Unit reads 0. Tanvir reported 2026-12-25 host lock does not lock Win on AK820 either; controls removed v3.3.7, byte preserved. Fn+Win locks Win in firmware (manual). |
| 30 | Fn switch mode, TFT 12/24 h, single-key wakeup, power/office modes | **TFT format verified non-functional; rest missing–documented** | Bytes 2 `fnSwitch`, 7 `tftDisplayTime` (bundle-documented 0=12 h, 1=24 h), 15 `singleKeyWakeup`, 20 `powerMode`, 23 `officeMode` (0 custom/1 work/2 novice/3 game), 24 `lightPositionControl`. Hardware test 2026-12-24: byte 7 at both 0 and 1 read back but the display stayed 24-hour style (00:45) after clock sync + knob refresh — firmware ignores it. The app's 12/24h option was removed in v2.0.1; byte 7 is preserved on writes and reported raw. Which of the other bytes the official config exposes for this model is unknown. AK820 Fn disable/switch (byte 2) therefore unverified/not exposed (answered v3.3.7); byte preserved. |
| 31 | LED sleep / light-off timer separate from sleep | **Missing–undocumented** | No separate field found; sleep byte 3 is the only timer in the block. Legacy manuals describe backlight-off at 5 min / deep sleep 30 min as firmware behaviour. Nothing to implement separately. |
| 32 | Hall-effect actuation / Rapid Trigger / dead zones / calibration | **N/A** | Cmd `17`/`27` (128×8 B), bytes 8/9/11/14 of game-mode, calibration `64`–`6A`. Magnetic-switch models only; test unit is not HE. Never send calibration commands. |
| 33 | Onboard profiles (switch slot on keyboard) | **Missing–documented, conditional** | Device-info byte 19 `currentProfile`, byte 33 `maxProfile`; `SET_PROFILE 0x90` sends custom header `AA 90 n` (n 1-based), success iff `reply[2]==n`; official UI enables it only when `maxProfile > 1` (fraustiz, Briclyaz, wsclx board-scan). App's host-side JSON profiles are a different thing (**Have**). Whether this unit has >1 slot is unknown until byte 33 is parsed — app does not currently surface bytes 19/33. |
| 34 | Host-side profiles / backup / restore | **Have** | JSON profiles + auto-backup before every write. Gaps: profile restore does not write system-options or macros (blocks are stored but skipped) — both become restorable if #17/#23 land. |
| 35 | Game lighting presets Fn+1/2/3 (FPS/LOL/Office) + Fn+~ record | **Missing–undocumented / likely N/A** | Documented in legacy AK820 Pro / MK87 manuals (3 recordable game-lighting sets, 8 colours), **absent from the V2 Pro manual**. No AA wire command known; if the firmware has it, it is keyboard-only. App equivalent (per-key presets via cmd `24`) is safe and partly present (WASD+arrows preset). |
| 36 | Battery / charge / firmware / link status | **Have** | Cmd `10` bytes 17/18/8–9/16. Missing–documented extras in the same block, read-only: byte 19 currentProfile, 22–23 tftMaxFrames (have), 24–25 gifMaxFrames, 26–27 ledMaxFrames, 30 frameVersion, 31 lightingVersion, 32 firmwareStatus, 33 maxProfile, 35 tftColorByteOrder. |
| 37 | Live colour mirror (what LEDs show now) | **Have** (read `33` in dump/calibration; no live UI mirror) | Cmd `33`, 512 B. Official "light sync" preview polls it where `isEnableLightSync`. A mirror UI is host-side only, read-only. |
| 38 | Firmware update (OTA) | **N/A — never implement** | Platform commands `80`–`88` documented (Briclyaz); app policy and task both forbid. Official driver remains the recovery/update path. |
| 39 | Factory reset | **N/A — never implement** | Cmd `0F` (type byte: 1 keys/2 lighting/4 macros/5 calibration/255 all). Keyboard combo Fn+Space (manual) remains available to the user; app must not send `0F`. |
| 40 | Dongle (2.4 GHz) configuration | **Have — exceeds official** | Official driver does not configure over the dongle; app does (FF80, proven). Official music-over-dongle uses different commands (`35`/`3C`); see §Musical Rhythm — not to be copied blindly. |
| 41 | Bluetooth configuration | **N/A** | No config interface over BT on this class; stored settings still apply. |

## Macros (cmd 0x15 read / 0x25 write) — exact documented layout

Agreed by Keymotion AA, OpenKey codecs, wsclx PROTOCOL.md, Briclyaz §3.7:

- Storage is one region of `macroSpaceSize` bytes (device-info bytes
  2–3; test unit 4608, read in full OK; macros currently empty).
  Note: bundle logic uses 512 unless a flag/config says to read the
  real size — cap writes conservatively (below).
- Bytes 0–399: directory, 100 × u32 LE offsets, 0 = empty slot,
  non-zero ≥ 400.
- Each macro block at its offset: 4-byte header
  `[count×2 lo, count×2 hi, 0, 0]` where count = number of actions,
  then count × 4-byte actions `[delay lo, delay hi, code, flags]`:
  delay = pause **after** the action, ms u16 (Keymotion: 5–65535,
  shorter raised to 5 except after last); code = HID keyboard usage
  or mouse button/wheel value; flags: keyboard press `0xB0` / release
  `0x30`, mouse press `0x90` / release `0x10` (bit7 = press, bits 6–4
  = type: 3 keyboard, 1 mouse button, 2 wheel). The inverted-looking
  flags are a known foot-gun (wsclx §6.8).
- Write sequence (official): `SET_MACRO` directory at addr 0 with
  last-packet flag **clear**, then concatenated blocks at addr 400
  with last-packet flag **set** on the final chunk. Clearing all
  macros = directory only.
- Flash-page hazard (Keymotion): a chunk starting at a 1 KB page
  boundary erases that page; 56-byte chunks never land on 1024/2048
  by themselves, so an image >1 KB needs a chunk starting exactly at
  each page boundary, and the image must be written once, addr 0
  upwards (a second addr-0 chunk would erase the blocks just
  written). A cut-short write leaves directory pointers to unwritten
  blocks. Keymotion's own app caps macro blocks at 512 B (image
  ≤912 B, one page, ≤99 macros) — the safe first-version cap here too,
  well inside this unit's 4608 B.
- Binding: keymap entry `[06, macroId 0–99, mode, count]`; official UI
  modes: 0 play once, 1 repeat `count` times (1–255), 2 toggle until
  pressed again. Keymotion additionally documents firmware modes 3
  (repeat while held) and 4 (step-by-step) — not offered by the
  official UI; do not offer until verified. Macro names are host-side
  only, never stored on the keyboard.
- App today: reads the macro region (pointer table parsed), stores it
  in profiles, but cannot write `25`, cannot bind page 6 in the UI
  (`assertKeymapWriteSafe` would allow page 6 — it only blocks
  05/07/0D/≥80 — so binding needs UI + slot-gate, not a guard change),
  and profile restore skips macros.

## System settings (cmd 0x11 read / 0x21 write, 56 bytes) — exact layout

`GET_GAME_MODE`/`SET_GAME_MODE`. Field offsets agreed by OpenKey
codecs (`wn`/`bd`), wsclx system.rs, fraustiz §6.2, Briclyaz §3.4.
Author's unit read (2026-12-19): `00 00 00 05 02 06 00` + zeros —
i.e. locks 0, fnSwitch 0, sleepTime 5, keyDelay 2, reportRate 6
(8000 Hz), systemMode 0 (Windows), everything else 0. That decode is
sane, which corroborates the offsets on this firmware.

| Byte | Field | Values |
| --- | --- | --- |
| 0 | reserved | write back as read (official writes 0) |
| 1 | `gameMode` lock bitmask | bit0 Win, bit1 Alt+Tab, bit2 Alt+F4 |
| 2 | `fnSwitch` | 0/1 (Fn mode; exact semantics per-model) |
| 3 | `sleepTime` | **conflicting**: minutes 0=never,1–30 (newer) vs preset index 0–5 (older) — see table #24 |
| 4 | `keyDelay` | debounce index 1–5 |
| 5 | `reportRate` | 3=1K, 4=2K, 5=4K, 6=8K Hz |
| 6 | `systemMode` | 0 Win, 1 macOS, 2 iOS, 3 Android |
| 7 | `tftDisplayTime` | bundle-documented 0=12 h, 1=24 h — **verified ignored by test-unit firmware (2026-12-24)**: both values display 24h style; preserve on writes, never offer as an option |
| 8/9 | top/bottom dead zone ×100 | HE only — preserve, never edit |
| 10, 12–13 | reserved | preserve |
| 11 | `stabilityMode` | HE-adjacent — preserve |
| 14 | `autoCalibration` | HE only — preserve, never edit |
| 15 | `singleKeyWakeup` | 0/1 |
| 16 | `pushButtonMode` (knob) | 0 volume, 1 keyboard brightness, 2 screen brightness |
| 17 | `nkroSwitch` | 0/1 |
| 18–19 | `wirelessReportRate` u16 LE | raw Hz (0 = unused) |
| 20 | `powerMode` | endurance models |
| 21/22 | `gamepadSwitch`/`gamepadType` | gamepad models |
| 23 | `officeMode` | 0 custom, 1 work, 2 novice, 3 game |
| 24 | `lightPositionControl` | 1 up, 2 down, 3 all, 4 off (dual-zone models) |
| 25–55 | reserved | preserve |

Safety rules if implemented: write the **whole 56 B built from a fresh
read, changing only the target byte(s)** (OpenKey/freejazz preserve
unknown bytes; the official driver zeroes unread bytes and wsclx
zeroes unknowns — do **not** copy that). Echo + read-back compare of
the full block, auto-backup, restore-original — same gates as every
other write. Polling-rate changes re-enumerate USB (official warning),
so expect disconnect/reconnect and verify after re-enumeration.
Which fields the official config exposes for this exact model is
unknown (`settingsConfig` gating), so expose only fields whose unit
byte is already sane, one field per first-write test.

## Musical Rhythm — how it works

Host-streamed live frames; the keyboard stores no music mode and does
no audio analysis (igordev96: "the audio is analysed on the PC, so it
needs a resident program and permission to capture a microphone or a
window's audio").

- Wired (USB): cmd `0x32` (`GET_LED_DATA` in the bundle enum, used as
  a write), one frame = `[slot, R, G, B]` per key in layout order
  (official sends only populated keys, e.g. 101×4=404 B on AK980 MAX;
  Keymotion: partial/unordered frames work, omitted LEDs keep their
  last colour, ADDR ignored, byte 5 = amplitude byte for dot-matrix
  models else 0, byte 6 = last-chunk flag). Official cadence: a frame
  every 50 ms (20 fps), 50 ms timeout per chunk (2000 ms if
  frameVersion 1), drop stale frames. Measured on a sibling board:
  ~31 fps max, 20–25 recommended (fraustiz §6.12). Frames show over
  any saved effect, skip the brightness level, store nothing; after
  the stream stops the keyboard returns to its saved effect in ~5 s
  (Keymotion) — freejazz does not rely on that and re-sends the saved
  effect on exit.
- The app already allowlists `32` and sends single live-preview
  frames wired-only, so Musical Rhythm needs **no new command**: audio
  capture (mic / system audio — Electron permission UX), FFT/band
  analysis, band→per-key colour mapping, 20 fps streaming loop with
  stale-frame dropping, and restore-on-stop. RAM-only: no flash wear,
  no backup needed, fail-safe by stopping.
- Dongle/wireless variants are different commands and must not be
  guessed: `0x35` `SET_MUSIC_DATA` (V1: single packet
  `AA 35 00 mode p q` + 21 band levels + checksum at byte 31,
  firmware draws bars; V2 2.4 GHz: RGB565 stream), `0x3C`
  64-byte 2.4 GHz variant. None is verified on the FEFC/FF80 dongle.
  Ship wired-only first, like live preview today.

## Ranked missing-but-documented features, safe behind existing gates

1. **Read-only decoders + probes (no new writes at all).**
   Decode/display game-mode fields (#23–30) and device-info extras
   (#33/#36: currentProfile, maxProfile, frame/lighting versions);
   add reads `1B`/`1D` (24 B light-box/side-light) to the light-bar
   calibration diff across Fn+Enter; add read `1F` (factory base
   matrix). This resolves: sleep encoding (compare byte 3 = 5 with
   official UI), whether onboard profiles exist (maxProfile > 1),
   and which block (if any) is the light bar + its mode values.
2. **Musical Rhythm over existing cmd `0x32` (wired).** No new wire
   command, RAM-only, stops cleanly. Main work is audio capture +
   analysis + streaming loop. Restore saved effect on stop.
3. **Macros: write `0x25` + bind page 6 + record/edit UI.** Exact
   layout above; cap image ≤912 B (one flash page) for v1; whole-image
   write addr 0 upwards, echo + full read-back, auto-backup/restore
   (macro region is already backed up in profiles). Binding reuses the
   wizard-gated keymap write. Modes 0/1/2 only.
4. **System settings write `0x21`, one field at a time.** Whole-56 B
   preserve-unknown write with echo/read-back/restore. Order by value
   and reversibility: polling rate (byte 5, codes 3–6; warn about
   re-enumeration), keyDelay (byte 4, 1–5), locks (byte 1 bits),
   systemMode (byte 6), knob pushButtonMode (byte 16), nkroSwitch
   (byte 17, display-first), wirelessReportRate
   (bytes 18–19). **Exclude sleep (byte 3) until its encoding is
   resolved**, and never touch HE bytes 8/9/11/14.
5. **Second-colour picker (effect bytes 5–7) + per-effect direction
   labels.** Same `23` gate; include bytes 5–7 in read-back compare.
   Direction labels per fraustiz/Briclyaz (0=R,1=L,2=U,3=D) only after
   a visual check on the test unit, since OpenKey/wsclx encode
   the opposite mapping.
6. **Screen system-info push (cmd `0x34`, 24 B).** Wire format exact
   and echo-verified on a sibling; value limited by host data sources
   and the app's offline stance. Manual/manual only, opt-in.
7. **Onboard profile switch (`0x90`), only if maxProfile > 1.**
   `AA 90 n`, verify `reply[2]==n`, then full re-read. No way to back
   up other slots' contents from the host, so rank last and confirm
   loudly. If maxProfile ≤ 1, mark N/A and drop.
8. **Light-box/side-light write (`0x2B`/`0x2D`) — only after step 1
   identifies the block and mode values on the test unit.**
   Layout is documented (24 B, offsets above) but the official tab
   disconnects his keyboard, so today this is documented-for-platform,
   unsafe-for-unit. First write, if ever: single byte change from a
   fresh read of that block, full gates, restore ready.

## Explicitly risky / undocumented — do not implement

- Light-box/side-light **writes** before the read-only probe (#9/#10).
- Sleep-time write before encoding is resolved (#24).
- `colorMode` > 1, `effectModeType` exposure, effect modes 23–33 /
  254 / 255 (#4/#5/#7).
- TFT built-in index `51`, material `4D`, LED user animation `41`,
  GIF lighting `42`, dot-matrix `2A`/`3D` (#21).
- Music over dongle (`35`/`3C`) and any FF70 probing.
- Advanced HE keys (DKS/MT/TGL/SOCD/RS/MPT), actuation/RT `17`/`27`,
  calibration `64`–`6A`, trigger key `1E`/`2E` (#18/#32).
- Factory reset `0F`, OTA/firmware `80`–`88`, flash download `4F`,
  custom-function `30`/`31` (#38/#39).
- Fn+1/2/3 game-lighting recording as a wire feature (#35) — host
  per-key presets are the safe equivalent.

## Sources

Repo (test unit): README.md, docs/research.md, docs/light-bar.md,
docs/light-bar-vendor-research.md, docs/light-bar-deep-search.md,
docs/screen-upload.md, docs/hardware-verification.md,
docs/dump-2026-12-19-summary.md, src/protocol.js, renderer/index.html.

- AK820 V2 Pro manual (20 modes, 6 slide modes, macro/global-settings
  software, CPU/weather screen, 8K polling):
  https://manuals.plus/ae/1005009658684116
- Keymotion AA protocol reference (commands, macro layout, live
  frames, flash-page rules, direction measurement on FF13):
  https://cebersaban44-rgb.github.io/keymotion/developers/protocol/
- OpenKey sonix-aa55 (bundle-derived; command enum, game-mode codec,
  polling codes, effect codec, macro codec; 80B1 catalogued as AK820
  MAX HE): https://github.com/BakulBd/OpenKey
  (`docs/protocol/sonix-aa55.md`,
  `packages/protocols/src/families/sonix-aa55/{constants,codecs,driver}.ts`),
  https://openkey-alpha.vercel.app/protocols/sonix-aa55
- wsclx/ak820pro-modder (bundle-derived PROTOCOL.md/HANDOFF.md,
  sleep presets, knob firmware-fixed, screen-info, profile switch
  not decoded): https://github.com/wsclx/ak820pro-modder
- Briclyaz/AJAZZy AK820 MAX HE protocol (full command table incl.
  light-box/side-light/profile/music, game-mode fields, effect modes):
  https://github.com/Briclyaz/AJAZZy (`docs/ak820max-he-protocol.md`)
- fraustiz/freejazz (bundle-derived, hardware-tested AK980 MAX;
  game-mode, direction pairs, music streaming measurements, profile):
  https://github.com/fraustiz/freejazz (`docs/protocol.md`)
- kidush/omarchy-aula-f108pro (light-box/side-light layout + side-light
  effect list): https://github.com/kidush/omarchy-aula-f108pro
  (`docs/protocol-hfd-web.md`)
- igordev96/AJAZZ-AK820-Pro-Driver (legacy family; Music Rhythm is
  host-analysed; five vendor system settings):
  https://github.com/igordev96/AJAZZ-AK820-Pro-Driver
- MemerGamer unofficial webdriver (music mode streaming design,
  legacy + dongle transports):
  https://github.com/MemerGamer/AjazzAk820ProUnofficialWebdriver
- Legacy manuals for Fn+1/2/3 game lighting (AK820 Pro / MK87 — not
  V2 Pro evidence): https://manuals.plus/m/ccdbf7b3f931cf76f5a75588f7297eade2ce36f42e0b17b041da31904d399b5c
