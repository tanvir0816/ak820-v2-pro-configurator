## v1.0.0 — KeyForge Configurator (first KeyForge release)

- Versioning restarts at **1.0.0**: KeyForge Configurator 1.0.0 is
  formerly AK820 Configurator 3.x (latest 3.x build: v3.8.1, below).
  Same universal app — Ajazz AK820 V2 Pro + Aula F75 Max auto-detected,
  one identical interface, dongle lighting/per-key/remap verified,
  AK820 per-key Apply speed fix included. No functional change from
  v3.8.1; this is the first release under the KeyForge name.

## v3.8.1 — AK820 per-key Apply speed

- Tanvir 2026-12-25: Aula dongle per-key fast, Ajazz late. Profiled:
  chunk size was not the cause (wired 56B / dongle 24B data is the
  documented payload limit; Aula dongle is 28B/frame, wake + mode +
  21 chunks, no backup/fresh/read-back reads). AK820 Apply sent
  92 frames wired / 199 dongle: fresh read + FULL auto-backup
  re-read of every block (incl. macros) + pre-write re-read +
  write + read-back + effect mode switch, plus 2x300ms sleeps, and
  the visible change only lands at the final mode switch.
- Fix: gated-write backup is now block-scoped, built from the
  fresh read already done (per-key also captures the 16B effect
  block in 1 frame and reuses it for the mode switch); pre-write
  re-read and both 300ms sleeps removed. Echo-check per chunk and
  full read-back verification unchanged; full backups still happen
  before profile/screen/clock/onboard-profile switch.
- Result: 33 frames wired / 69 dongle, 0ms artificial delay
  (`perKeyApplyFramePlan` in src/protocol.js, counts in tests).

## v3.8.0 — F75 Max dongle per-key + remap verified (final)

- Hardware-verified on Tanvir unit 2026-12-25: both v3.7.0 dongle
  probes confirmed — per-key WASD turned red, remap Caps acted as
  Ctrl (auto-restored). Dongle per-key + remap are now verified
  features: Apply (incl. presets, picker, staged, restore) works
  over the 2.4GHz dongle immediately on connect, no probe needed.
  Developer-mode probes kept to re-check a unit.
- Dongle macros (receiver cmd 0x09, VitalyArt) remain experimental:
  new Developer-mode macro probe writes a Caps-tap test macro to
  the first empty slot, binds it to End, functional confirm (End
  toggles Caps Lock), then automatically restores saved macros +
  base layer. Only a Yes unlocks dongle macro writes this session.
  Remap-only dongle writes no longer carry the macro library.
- Screen/system/clock stay USB-C only on F75 Max.

## v3.7.0 — F75 Max dongle per-key + remap (experimental, probe-gated)

- Research: VitalyArt/Aula-F75-Max-Driver documents receiver table
  writes (AulaCore AulaWirelessReports/Keymap/KeyboardMacro, README
  receiver row, unit tests): 32B FF60 chunks [cmd,len,index,28B,
  sum8@31], per-key cmd 0x14 after LED mode-0x80 report, keymap
  base 0x10 / Fn 0x12 (same 576B tables as wired), macros 0x09;
  wake battery query, ACK = input echo of first 3 bytes, 4 retries,
  35 ms. Chrispsz protocol.ts has no receiver per-key/keymap frames
  (0F/05/07/20 only); shadowhunterx222 studio's USB-C-only claim is
  its own app limitation, contradicted by VitalyArt; w33ble wired
  only; donglover69 corroborates FF60 3-byte echo + 28B chunks.
- Developer-mode probes: per-key paints WASD red only (visual
  confirm); remap temporarily Caps->Ctrl on saved base layer
  (functional confirm, then automatic restore). Normal dongle
  per-key/remap Apply (incl. preset, picker, staged, restore,
  macros with remap) unlocks only after the matching probe confirms
  this session. Dongle lighting stays verified/permanent (v3.6.0).
  Screen/system/clock stay USB-C. Unverified on Tanvir unit until
  probes run.

## v3.6.0 — F75 Max dongle lighting verified (final)

- Hardware-verified on Tanvir unit 2026-12-25: variant A
  `ff60-32-commit-led` — keyboard turned RED first, then a normal
  effect change over the dongle worked.
- Dongle lighting is now a verified feature: Lighting Apply over
  the 2.4GHz dongle works immediately on connect, no probe needed.
  Developer-mode probes kept for re-checking a unit.
- Sidebar shows dongle battery % on connect (FF60 status query).
- Per-key/remap/macros/screen/system remain USB-C only on F75 Max.

## v3.5.2 — F75 Max dongle lighting variants

- v3.5.1 result on Tanvir unit: FF60 status probe OK (battery
  79%) but wired 04 13 lighting frames over FF59 changed nothing.
- Documented receiver lighting implemented: 32B commit 0F +
  LED 05 reports, sum8@31, AA55@17 (Chrispsz/f75-max-web-driver
  + VitalyArt/Aula-F75-Max-Driver, byte-identical).
- Developer mode dongle lighting probe: variants A FF60-32 RED,
  B FF59-64 padded GREEN, C FF59-32 BLUE, D FF60-32 x2 MAGENTA;
  visual confirm per variant, full frame/input logging.
- Normal dongle lighting Apply disabled until a variant is
  visually verified this session; then uses that exact variant.

## v3.5.1 — F75 Max dongle probe v2

- Probe now tries documented variants sequentially: FF60 32B status
  x3 (first request can go unanswered while 2.4G link wakes —
  sonix.cpp), then FF59 64B padded status (checksum@31, @63).
  2.5s per variant, all input reports on both channels logged with
  reportId/full hex, collection report sizes logged. No feature-
  report variant (none exposed/documented for this query).

## v3.5.0 — Aula F75 Max dongle (experimental)

- F75 Max 2.4G dongle (05AC:024F, FF60) auto-detected; Developer
  mode read-only FF60 status/battery probe (20 01 + checksum).
- Lighting over dongle FF59 experimental, gated behind probe OK;
  per-key/remap/macros/screen/system remain USB-C only.

## v3.4.1 — per-key preset cleanup

- Removed Gradient, Rainbow rows and the three Game presets
  (FPS/LOL/Office) from the per-key preset list on both keyboards
  (Tanvir, 2026-12-25). Remaining built-in presets: Bangladesh
  flag, Heart, Checkerboard, WASD + arrows, plus saved/My presets.

## v3.4.0 — final universal build

- Removed the AK820 screen geometry selector (128×128 / 240×135 /
  160×80 test options). 128×128 is hardware-verified on both the
  AK820 V2 Pro and Aula F75 Max, so geometry is now fixed in code;
  no selector in normal or Developer mode. The Developer-mode
  calibration still remains.
- Audit of leftover test options: slot wizard/probe and dongle/F75
  probes stay Developer-mode-only diagnostics for re-checking a unit
  or mapping a new profile; stale "Step 1" / experimental screen
  copy cleaned up.
- Universal configurator: Ajazz AK820 V2 Pro + Aula F75 Max
  auto-detected by USB identity, one identical interface, presets
  and flows; only the internal protocol/layout changes per profile.
  Unknown keyboards stay read-only discovery with no writes.
  Ready for GitHub push on approval.

## v3.3.7 — AK820 Win lock also Fn+Win only

- Tanvir reported 2026-12-25 the AK820 Win lock checkbox also does
  not lock Win. Win/Alt+F4/Alt+Tab lock controls removed for both
  keyboards (unified UI); shared note "Win lock: Fn+Win on keyboard"
  (AK820 manual Fn+Win). AK820 game-mode lock byte is preserved from
  fresh read, no longer editable.
- AK820 Fn disable/switch: system byte 2 `fnSwitch` is documented
  but exact semantics per-model and never hardware-verified; no UI
  control exists and the byte is preserved on writes. Not claimed
  working. (F75 Max Fn switch is separate and verified.)

## v3.3.6 — F75 Win lock closed + universal support summary

- F75 Max Win lock: probe A (0x17 settings) and probe B (0x07
  game-mode) both failed to lock on the test unit (2026-12-25);
  Fn+Win works. Firmware limitation — Win/Alt lock controls and
  probe buttons removed for F75, "Win lock: Fn+Win on keyboard"
  note shown, lock bytes always sent 0. System (sleep/response/Fn)
  verified; no experimental F75 features remain.
- Universal support: Ajazz AK820 V2 Pro + Aula F75 Max auto-detected
  by USB identity, one identical interface/presets/flows, only the
  internal protocol/layout changes per profile. Unknown keyboards
  stay read-only discovery with no writes.

## v3.3.5 — F75 Win lock probes

- 0x17 settings frame verified byte-identical to all community sources; Win lock still does not take on Tanvir unit (Fn+Win works). Developer mode System tab adds probe A (source-exact, no finalize) and probe B (Chrispsz game-mode 0x07 report). Fn+Win shortcut noted in UI.

## v3.3.4 — F75 Win lock fix + verified features

- Settings transaction now reads data echo, applies, then finalizes 04 F0 (general documented transaction); Win lock retest needed.
- Lighting/per-key/remap/macros/screen verified on Tanvir unit, experimental flags removed; system remains experimental.

# Changelog

## v3.3.3 — identical confirms + F75 heart/flag centred on key area
- Confirm policy identical on every keyboard: normal applies (lighting,
  per-key/preset, remap, macros, system, clock, screen, restores) are
  one-click with no confirmation in normal and developer mode, like
  Aula. Exactly one confirm for destructive actions only (factory
  defaults, applying a saved profile/backup, deleting/replacing a
  saved preset/profile, onboard profile switch, slot test/probe).
  Composite writes (per-key colours + mode switch, profile blocks,
  slot test/probe inner writes) never ask OK twice.
- F75 Max preset geometry anchors to the 15.7u key area, not the
  16.75u chassis: the display/knob beside F12 no longer push heart
  and Bangladesh-flag disc right. Heart/flag now land centred on the
  keys, same shape/count as AK820 (heart 50 vs 49 lit, flag disc 12).

## v3.3.2 — one identical interface for every keyboard
- Same tabs, controls, presets and flows whichever keyboard connects;
  only internal protocol/layout data changes per profile. No separate
  Aula vs Ajazz sections: Keys uses the same click-key picker, Per-key
  the same toolbar/preset list (single preset definitions computed
  from each board's geometry — flag/heart/WASD/checkerboard/rainbow/
  game/gradient identical), Macros the same 3-step flow and list,
  System the same Keyboard card, Lighting/Screen the same controls.
  Saved presets use canonical key names and apply on both keyboards
  (old AK820-keyed designs still load).
- Only hardware-lacking features are gated (e.g. second colour,
  Musical Rhythm/light bar, return rate on F75; sleep/Fn switch on
  AK820; Load/Restore where the keyboard can't report back).
- Fixed double board: only the connected profile's board shows.

## v3.3.1 — F75 Max board rendering + flag preset fix
- Per-key/Keys boards render as horizontal rows (kb-row CSS was missing, boards collapsed vertically); wide keys sized (Space/Shift/Enter).
- Bangladesh flag preset uses same disc geometry as AK820 (centre 45% width, radius height/3, #006A4E/#F42A41) adapted to F75 layout.

## v3.3.0 — F75 Max full feature set (experimental) + brightness Off
- Brightness 0 = Off (mode-0 frame, effect remembered).
- Per-key RGB (04 23), remap base/Fn (04 11/04 27, LED slots), macros
  (04 19/04 15, up to 100), screen GIF/clock (FF68 chunks, 04 72/04 28),
  settings (04 17 locks/sleep/response). All ACK-gated, experimental
  until verified on the test unit; state saved in app.

## v3.3.0 — F75 Max brightness 0 = Off
- Brightness slider 0-5; 0 sends the mode-0 off frame (brightness byte 0 alone did not turn the light off on the test unit) and is labelled Off. Chosen effect is remembered, so raising brightness restores it.

## v3.2.0 — F75 Max lighting (experimental)
- FF13 probe verified on author's unit; lighting write enabled (20 effects, colour/rainbow/brightness/speed/direction), ACK-checked, last state saved locally. Other F75 features stay gated.

## v3.1.0 — Aula F75 Max profile #2 (read-only)
- Auto-detection: 0C45:800A recognised automatically, no manual selection.
- FF13 feature-report framing module (src/aula-ff13.js) + Developer-mode
  read-only probe (04 18 begin / ACK / 04 F0 finalize), fully logged.
- All F75 Max write features gated off until hardware-verified; AK820
  paths unchanged.


## 3.0.0 — 2026-12-24

- **Final product release.** Full normal-mode audit of every tab
  (Keys, Lighting, Per-key RGB, Macros, Screen, System, Profiles &
  backup, About): leftover developer jargon, unnecessary buttons and
  verbose copy removed or moved to Developer mode; plain statuses
  throughout.
- **Lighting:** "Read current" and the verbose status line are gone
  from normal mode — the current effect auto-loads on connect and on
  opening the tab, Apply/Restore are one click with a plain
  "✅ Lighting applied." status. Developer mode keeps the raw read
  and detailed status.
- Confirm dialogs in normal mode now only guard destructive actions
  (factory defaults, deleting a preset/profile/macro, applying a
  profile, overwriting a preset); lighting, per-key restore, profile
  block writes and screen upload (acknowledgement checkbox is the
  consent) no longer pop confirms. Every write still auto-backs-up,
  echo-checks and read-back-verifies.
- Profiles list is plain (name + date; block list is Developer-only),
  profile delete now confirms, About trimmed (misleading
  always-confirm checkbox removed), Musical Rhythm/Screen copy
  shortened.
- App logo (default design) now shows in the sidebar and remains the
  packaged `build/icon.png` referenced by the Windows build config.
- README finalised for v3.0.0 (features, install/run, wired + dongle,
  light bar Fn+Enter only, 24-hour clock firmware limit, Musical
  Rhythm system audio + tray, Developer mode, universal profiles,
  honest hardware-verified list).

## 2.8.1 — 2026-12-24

- **Musical Rhythm silence fix.** With no system audio (or a quiet
  microphone) the effect no longer keeps animating: band levels
  decay to zero instead of holding the last beat, and a silence
  gate fades every effect smoothly to all-keys-off below a
  noise-floor threshold. The Sensitivity slider moves that
  threshold (higher = quieter audio still lights the keys, lower =
  more background noise ignored). Lights resume instantly when
  audio returns; the Demo pattern still animates (simulated).
  Applies to system audio and microphone sources.

## 2.8.0 — 2026-12-24

- **Musical Rhythm like the official driver.** The default source is
  now **System audio (automatic)**: wired keyboard + music playing on
  the PC is enough, no microphone. Implemented as Electron
  display-media loopback (main process answers `getDisplayMedia`
  with the primary screen + `audio: 'loopback'`, no picker);
  Microphone and Demo pattern remain alternatives, and if system
  audio capture is unavailable the status says so plainly and
  suggests them — it never silently switches to the microphone.
- **Twelve effects** (original patterns inspired by the official
  names): Dance to the Beat, Dual Heart Dance, Dust Glow Spiral,
  Dormant Volcano, Light Arrow Piercing, Light Cocoon Resonance,
  Tuning Fork Vibration, Firefly Trail, Curvature Legacy Track,
  Row Wave Rhythm, Curvature Frequency Steps, Screen light linkage.
  Screen light linkage samples the average colour of the captured
  screen (system-audio source); on mic/demo it falls back to an
  audio-level colour. Previous effect choices map onto the closest
  new pattern. Streaming (cmd 0x32, wired-only) and tray
  keep-playing are unchanged.

## 2.7.1 — 2026-12-24

- **Per-key RGB preset set fixed.** Selecting a preset now previews
  it on the canvas immediately, and the button is now **Set preset
  on keyboard**: one click loads and applies the selected built-in
  or custom ("My presets") preset through the gated per-key write
  (no confirm dialog in normal mode; Developer mode still confirms).
  Previously selecting did nothing and a separate Load + top Apply
  were needed, which read as preset set not working. Main Apply
  per-key colours is likewise confirm-free in normal mode.

## 2.7.0 — 2026-12-24

- **Small fixes batch.**
  - Keys tab: the "✅ Remap ready for this keyboard. Remap writes
    unlocked." banner no longer shows in normal mode (it only
    explains itself when remapping is locked; Developer mode keeps
    the detailed slot-map status).
  - **Musical Rhythm effects**: Spectrum bars, Wave, Beat pulse,
    Ripple from centre and Columns, selectable in the Lighting tab
    for microphone and demo sources (choice remembered).
  - **Musical Rhythm keeps playing with the window closed**:
    "Keep playing when the window is closed" (on by default) makes
    closing the window minimise to the system tray while music is
    streaming — tray icon reopens or Quits, background throttling
    is off so frames don't stutter. Honest limit: fully quitting
    the app or turning the PC off stops it; the keyboard can't
    store Musical Rhythm by itself.
  - Screen tab: **Cancel selection** button clears a chosen
    image/GIF (preview, file input and info reset to the empty
    dropzone) before upload; Upload now needs a selection.
  - **Fonts**: Inter-first stack with native UI fallbacks (fully
    offline, no web-font download), tighter heading tracking.
  - **Background**: subtle original keyboard-outline watermark
    (`renderer/keyboard-watermark.svg`) fixed behind the whole app
    at low opacity, both themes, readability unchanged.
- Tests 110/110.

## 2.6.0 — 2026-12-24

- **System tab simplified + Dark/Light theme.** Normal mode now
  shows only **Appearance** (Dark / Light toggle for the whole app,
  applied immediately and remembered across restarts), **return
  rate** (polling) and **key response time**, with one Apply and a
  plain "✅ Saved." Current values auto-load when the tab opens.
  Win/Mac mode, knob mode, Win/Alt locks, NKRO, wakeup, raw
  Read/Restore and the detailed status move to Developer mode. A
  normal-mode Apply writes only the two visible fields through the
  gated cmd 0x21 path — every other system byte is preserved
  exactly from the fresh read. Light theme is a proper pale palette
  (sidebar, cards, keycaps, picker, status colours), dark graphite
  + indigo remains the default.
- Tests 105/105.

## 2.5.0 — 2026-12-24

- **Macros tab simplified to 3 steps.** The macro list was hard to
  find and the save → write → bind flow was unclear. Now: **Step 1
  Record** (big Record/Stop, live event chips, clear empty state;
  recording captures even if focus was in the name field), **Step 2
  Save to keyboard** (slot + name + one button that saves AND writes
  through the gated cmd 0x25 path, no separate Write step or confirm
  in normal mode, plain "✅ Macro N saved to keyboard"), **Step 3
  Bind to a key** (button jumps to the Keys picker). **Your macros**
  list is always visible at the top, auto-read on connect and on
  opening the tab, with per-macro Delete that writes the removal.
  Text macros move to a small "Or type text instead" section with
  the same Save to keyboard. Developer mode keeps raw
  Read/Write/Restore and staging. Connect-time keymap/macro reads
  are serialised so they cannot race.
- Tests 101/101.

## 2.4.4 — 2026-12-24

- **Macro recording.** Macros were text-only; now the Macros tab
  leads with **Record**: press any keys or combos (Ctrl+C, F5,
  arrows, modifiers held, numpad…) and they are captured as
  press/release events with optional recorded delays, shown in an
  editable event list (delete/clear), saved to a slot and written
  through the existing gated macro write (cmd 0x25), then bound
  via Keys picker "Macro N". Text macros remain as a secondary
  option. Encoding is the documented AA macro format already
  verified on hardware — no new bytes.
- Tests 101/101.

## 2.4.3 — 2026-12-24

- **Per-key RGB preset flow tidied.** Saved-preset rows no longer
  have an "Apply to keyboard" button — they offer **Load onto
  canvas** + Delete, and applying stays with the main
  **Apply per-key colours** button. The **Rainbow fill** toolbar
  button is removed; in its place the paint toolbar now has the
  preset name input + **Save as preset**, and the separate
  save card below the board is gone (the list below is just
  "My presets"). Preset dropdown, delete, persistence, duplicate
  overwrite confirm and empty-name refusal unchanged.
- Tests 99/99.

## 2.4.2 — 2026-12-24

- **Screen tab copy trimmed.** Clock sync is now just a
  **Sync clock** button (no explanatory paragraph or confirm dialog
  in normal mode; Developer mode keeps the detail) and the status
  simply reads "✅ Synced" / "❌ Sync failed". Image/GIF upload
  hints shortened likewise.
- Tests 98/98.

## 2.4.1 — 2026-12-24

- **Sidebar connection card redesigned.** Status is now a small
  coloured dot + bold "Connected" with a muted second line
  ("USB cable · Battery 100%" / "2.4GHz dongle · Battery N%")
  instead of one full-green wrapping line. The profile is small
  muted one-line text (truncates with tooltip) instead of a large
  wrapping pill. Buttons are tidy and equal: Connect full-width,
  Disconnect/Refresh as two equal halves, same height/radius.
  Icon-rail mode shows dot + title only; top-bar mode lays the
  card out in one row.
- Tests 97/97.

## 2.4.0 — 2026-12-24

- **UI polish pass.** One calm palette (neutral graphite surfaces, a
  single indigo accent; status colours are semantic only) replacing
  the multi-accent gradients/glows. Decongested layout: wider content
  column, larger panel/card padding and gaps, tidy panel-head
  toolbars, Per-key controls grouped into cards, consistent type
  scale, clearer hover/focus states, keycaps with subtle depth.
  All features, ids, Developer/normal modes and responsive
  breakpoints unchanged.
- **Picker Apply on top.** The remap picker's Apply button, Cancel,
  "X → Y" summary and search now sit in a sticky bar at the top of
  the picker — no scrolling past the long options list to apply.
- **Custom presets in Per-key RGB.** Paint a design, name it, and
  **Save as preset** — it appears in the Preset dropdown under
  “My presets”, loads onto the canvas like a built-in, and can be
  deleted (button enabled when a custom preset is selected).
  Empty names are refused with a status prompt; reusing a name asks
  before overwriting. Existing saved designs keep working unchanged
  (same `ak820.designs` storage) and now show up as presets too.
- **Preset backgrounds fully off.** Heart (and checkerboard, WASD,
  game sets) background keys are now pure black [0,0,0] instead of
  dimly lit; intentional coloured backgrounds (flag, gradient,
  rainbow) unchanged.
- Tests 96/96 (custom-preset flow, preset off-backgrounds, palette).

## 2.3.1 — 2026-12-24

- **Responsive window layout.** The app now adapts when the window is
  not fullscreen: keyboard keys scale fluidly with the board (labels
  truncate instead of rows wrapping or clipping), the sidebar becomes
  an icon rail below 1080 px and a top bar below 860 px, cards stack
  and the assignment-picker options wrap on narrow widths, and the
  content area scrolls vertically only (no horizontal scrolling at
  800 px and up). Electron window defaults to 1180×800 and can be
  resized down to 820×560.
- Tests 92/92 (3 new responsive CSS/window assertions).

## 2.3.0 — 2026-12-24

- **One-click remapping in normal mode.** Click a key on the board and
  an options picker opens below it: every assignable option as a
  button, grouped (Letters, Numbers, Punctuation, F-keys, Navigation
  & editing, Modifiers, Numpad, Media, Mouse, Macros, Special) with
  search, the current assignment highlighted, Cancel, and a big
  **Apply** button. Apply writes immediately through the existing
  gated path (auto-backup, fresh read, echo check, read-back verify,
  busy lock) with a plain "A → Z applied" status — no Assign
  dropdown, no Stage step, no separate Apply-remap button, no confirm
  dialog. On failure the picker stays open with the choice highlighted
  and the key label reverts to what the keyboard holds.
- Hidden in normal mode: Assign dropdown, modifier checkboxes, Stage
  assignment / Stage factory default, staged list, Apply remap and
  Load from keyboard (the keymap auto-loads on connect, layer change
  and first key select; the picker shows the current assignment).
  Restore original stays visible and is one click; Factory defaults
  keeps its confirm. Knob/Fn stay protected (no picker opens).
- Developer mode is unchanged: dropdown + modifiers +
  stage → Apply → confirm, wizard/probe, log.
- Tests 89/89 (picker open/groups/search/highlight/Apply/close,
  protected Fn, failed-Apply error + revert, developer staged flow).

## 2.2.1 — 2026-12-24

- Bottom-row key right of Space is now labelled **Ctrl**: on the test
  unit it is Right Ctrl by default, not Right Alt (hardware-observed).
  Slot unchanged (84); Right Alt remains an assignable usage.

## 2.2.0 — 2026-12-24

- **Developer mode toggle** (sidebar, persisted in localStorage
  `ak820.developerMode`, **default off**). Normal mode is a clean
  everyday UI: Keys remap, Lighting, Per-key RGB Design Studio,
  Macros, Screen (clock sync + image/GIF), System and Profiles &
  backup, with short plain-language hints and a slim connection line
  (status + battery).
- Hidden in normal mode (shown exactly as before when Developer mode
  is on): Device & log tab (discovery, read-only dump, passive
  listen, log), slot-map verification wizard + right-side slot probe,
  verbose device metadata, live preview frame, live colour mirror,
  direction-code hints, screen calibration still + geometry picker,
  onboard profile slots, About safety-model/Fn-shortcut/credits
  detail, and protocol-jargon hint text (replaced by short normal
  hints). The light-bar Fn+Enter note stays; its firmware-evidence
  paragraph is developer-only.
- Display-only change: DOM nodes stay in place, the log keeps
  recording internally, gates/confirms/backups are identical, and
  remap stays unlocked via the baked verified slot map. Toggling
  Developer mode off while on the Device & log tab switches to Keys.
  An active slot-probe warning banner stays visible in both modes.
- Tests 85/85 (2 new: default-off/persistence/tab-switch, remap flow
  in normal mode).

## 2.1.0 — 2026-12-24

- **Hardware-verified slot map baked in.** The right-side probe ran on
  the test unit (2026-12-24): true slots are Esc=0, Caps=48, A=49,
  Space=83, Bksp=92 (the earlier slot-29 Bksp anchor was wrong),
  Del=106, PgUp=105, PgDn=108 (**inferred**: slot 108 stores the PgDn
  usage, was skipped by the probe cap, physical PgDn arrived
  unchanged), End=107, \=60, Enter=76, Right Shift=75, Up=90,
  Left=88, Down=89, Right=91. Home is Fn+Del — there is no physical
  Home key (slot 104 stores the Home usage). Physical right column:
  Del, PgUp, PgDn, End, Right arrow.
- **Layout fixed:** right-column labels corrected (PgUp/PgDn/End rows,
  Shift row ends at ↑, Home key removed), every key carries its true
  slot, and per-key RGB painting uses the same map, so designs land on
  the physical keys. Del (slot 106) is remappable; protected slots
  stay 13–15, 85, 126, 127.
- **Fresh installs remap immediately** for the AK820 V2 Pro profile
  (`slotMapVerified` + baked anchors); unknown/other profiles still
  require the 4-anchor wizard. Wizard and probe remain available.
- Docs updated (`docs/slot-map-hypothesis.md`,
  `docs/hardware-verification.md`, README). Tests 83/83.

## 2.0.2 — 2026-12-24

- **Right-side slot probe (Keys tab).** Slot-map wizard anchors verified
  on the test unit (2026-12-24): Caps=48, Esc=0, Space=83, A=49 —
  remap unlocked. But Enter's predicted slot 60 **failed** (physical
  Enter stayed Enter; slot 60 stores `\|`), and the other right-side
  predicted slots store numpad/nav usages, so the physical right-side
  keys live in other slots. The probe reads the base keymap and lists
  candidate slots (stored page-02 usage in Bksp/Enter/Home/PgUp/Del/
  End/PgDn/arrows/`\|`/Right Shift/numpad 0x53–0x63), excluding
  verified-anchor and protected slots (knob 13–15, Fn, tail 126–127 —
  Del in slot 13 is listed as excluded, never written), capped at 12
  (F13–F24; non-numpad usages first, over-cap candidates listed as
  skipped, never silently dropped). After an explicit confirm listing
  exactly what will be written, it writes the probe F-keys through the
  same gated whole-table path as remapping (auto-backup, fresh read,
  echo check, read-back verify, gate closes on mismatch; a slot that
  changed since the scan aborts the write). Pressing each right-side
  physical key in the test box records arrivals with timestamps —
  F-keys name their slot, normal arrivals mean that key's slot was not
  a candidate. Results persist in localStorage, **Copy probe result**
  exports plain text, a persistent banner shows while the probe is
  active (including outside the Keys tab), and **Restore original
  keymap** writes the exact scanned table back and verifies it.
- **Wizard text fix:** after 4 anchors verify, the wizard no longer
  claims the layout is an unverified hypothesis with remap locked; it
  states the verified anchors and points at the right-side probe.
- Docs: `docs/slot-map-hypothesis.md` updated with anchor results, the
  Enter failure, and the probe method. Probe not yet run on hardware.

## 2.0.1 — 2026-12-24

- **Removed the screen clock 12/24-hour option.** Hardware test
  (2026-12-24): the format byte (`tftDisplayTime`, system-options
  byte 7) at both 0 and 1 left the display showing 24-hour style
  (00:45), even after clock sync (echo MATCH) and a knob page
  refresh — this firmware ignores the flag and always displays 24h.
  The System tab no longer offers the select; system writes preserve
  byte 7 exactly from the fresh read, and the status line reports it
  raw (`clockFmtRaw=N`). Clock sync (cmd 34) is unchanged. Earlier
  "clock-format apply VERIFIED" wording only ever proved the byte
  read back, not that the display changed; corrected in README,
  docs/hardware-verification.md and docs/official-parity.md.

## 2.0.0 — 2026-12-24

New UI, universal-configurator foundation, and honest light-bar closure
after hardware verification on the test unit (2026-12-24).

- **Completely new UI:** sidebar navigation (brand, connection +
  recognised-profile status, sections), clean dark theme, responsive
  (collapses to a top bar under 900 px; checked at 1280×720 and
  1920×1080 layouts). All features, element ids, write gates, confirm
  dialogs and tooltips preserved; no disconnect/reconnect workarounds.
- **Universal-configurator foundation:** `src/registry.js` device
  registry + per-model profiles. AK820 V2 Pro is profile #1 (wired
  `0C45:80B1` FF68/FF67, dongle `0C45:FEFC` FF80, Sonix AA family,
  20 effects + per-key, 128×128 screen wired-only, light bar Fn-only,
  macros 20 slots/912 B). The app recognises the connected keyboard,
  shows its profile, and only offers declared features. Unknown
  devices get read-only discovery with a shareable report and writes
  disabled. Architecture + how to add a keyboard: `docs/universal.md`.
- **Light bar closed:** round-4 calibration (12 blocks incl.
  0x1B/0x1D) showed nothing moving on Fn+Enter; experimental writes
  light-box 0x2B (mode 1 and mode 5, brightness 3) were rejected
  (echo mismatch, bar unchanged) and side-light 0x2D mode 5 left the
  bar lit. Conclusion: this firmware does not implement host
  light-bar control. The calibration/listen wizards and the
  experimental write UI **and code paths are removed** — 0x2B/0x2D are
  no longer allowlisted and 0x1B/0x1D are no longer read. Lighting tab
  keeps a short Fn+Enter note. Simulating Fn+Enter in software was
  also investigated and ruled out (docs/light-bar.md).
- **Hardware-verified (2026-12-24):** Design Studio Apply incl. repeat
  Apply without reconnecting; screen calibration still + GIF display
  (128×128, 2-frame duplication fix confirmed); macro text write
  read-back VERIFIED + restore; system read (polling 8000 Hz,
  keyDelay 2, Windows, knob=volume, NKRO 0); Musical Rhythm demo
  live frames. (Clock-format byte write read back, but the display
  never changed format — see 2.0.1; option removed.)
- **App logo:** new original keycap/bolt icon (`build/icon.png`).
- **Fixes:** slider value labels always sync with the slider
  (brightness/speed/sensitivity); removed the experimental colour
  picker that could display black while white was selected (section
  deleted with the light-bar write).

## 1.5.0 — 2026-12-23

Official-parity release. Full audit in docs/official-parity.md; light-bar
deep search in docs/light-bar-deep-search.md. Nothing below is
hardware-verified on the test unit yet except where stated; every
new write uses the existing gates (auto-backup, fresh read, confirm,
echo, read-back, restore).

- **Light bar breakthrough (read-only first):** a vendor-bundle protocol
  reference documents light-box (read 0x1B / write 0x2B) and side-light
  (0x1D / 0x2D) 24-byte blocks (mode, RGB, colorMode, brightness,
  speed) for this AA platform; rounds 1–3 never read them. Calibration
  wizard round 4 now captures 12 blocks incl. 0x1B/0x1D/0x1F across
  Fn+Enter. Experimental wired-only write control included, off by
  default behind an acknowledgement, unknown bytes preserved from a
  fresh read; mode values still undocumented and the official control
  disconnects the the keyboard, so round 4 comes first.
- **Macros tab:** read/parse stored macros, create text macros
  (US-layout, per-key delay), delete, write whole image via cmd 0x25
  capped at 912 B (vendor cap, one flash page; chunking is now
  flash-page-aligned past 1 KB), bind keys via new Macro 0–19
  assignments (page 6, wizard-gated remap). Profile restore now writes
  macros and system options too (previously stored but skipped).
- **System tab:** game-mode block (0x11/0x21) decoded and editable —
  polling rate (1K–8K, re-enumerates USB), key response, system mode,
  knob press mode, Win/Alt+Tab/Alt+F4 locks, screen clock 12/24h
  (removed in 2.0.1 — firmware ignores the format byte), NKRO,
  single-key wakeup. Sleep is display-only (encoding
  unresolved); Hall-effect/reserved bytes preserved, never written.
- **Musical Rhythm:** host-streamed live frames (cmd 0x32, RAM only,
  wired) from microphone spectrum or a demo pattern, ~15 fps,
  sensitivity control; saved effect returns ~5s after stop. Plus a
  read-only live colour mirror (cmd 0x33).
- **Lighting:** second-colour picker (effect bytes 5–7, dual-colour
  effects), per-effect direction hints (sources conflict on codes
  2/3 — labelled as sibling-measured, verify visually).
- **Design Studio:** official game-lighting presets FPS / LOL /
  Office 37-key (Fn+1/2/3 sets from legacy manuals) as paintable
  presets.
- **Profiles:** onboard slot switch (AA 90 n) offered only if the
  keyboard reports maxProfile > 1; device-info extras decoded
  (current/max profile, frame caps, versions).
- **About:** Fn shortcut reference, manual vs observed on this unit.
- Not implemented, deliberately: sleep write (encoding conflict),
  light-box write before round-4 identification (experimental control
  is opt-in only), TFT built-in/material, music over dongle (0x35),
  HE advanced keys/calibration, factory reset, firmware update.
- 63 tests (new test/v15.test.js).

## 1.4.2 — 2026-12-23

Light-bar round 3. Round 2 (v1.4.1 wizard, wired, 2026-12-23): 7
captures, bar visibly cycling, and ALL 9 documented read blocks were
byte-identical every step — bar state is not exposed via documented
AA reads. The author also reports the official driver DOES have a
light-bar option, but using it disconnects the keyboard; round-3
research found no credible documentation of that vendor command's
bytes in community protocol sources, so no guessed write ships
(see docs/light-bar.md).

- Passive-listen step in the Light Bar wizard: 6-second read-only
  windows recording every input report during one Fn+Enter press,
  with copyable result + verdict (pure formatting/analysis in
  designs.js, unit-tested).
- Honest UI copy: official option exists but disconnects the
  test unit; bar is Fn+Enter-only from this app per current
  evidence; do not repeatedly retry the official control.

## 1.4.1 — 2026-12-23

Light-bar calibration round 2. Round 1 (v1.4.0 wizard, wired,
2026-12-23): 7 captures with Fn+Enter between each, and
system-options (0x11) + lighting-effect (0x13) were identical every
step — the bar state is not in those two blocks (effect mode 20
throughout). See docs/light-bar.md.

- Wizard now captures **every documented read block** each step
  (device-info 0x10, system-options 0x11, lighting-effect 0x13,
  base-keymap 0x12, fn-keymap 0x16, factory-fn-keymap 0x1C,
  per-key-colors 0x14, live-colors 0x33, macros 0x15) via the
  existing allowlisted read path, wired and dongle, and diffs all of
  them. A block whose read fails mid-capture is marked missing and
  skipped instead of aborting or diffing against nothing.
- Verdict (analyzeCalibration) names any block/offset that moves each
  step, calls out many-byte noise (animated live-colors, battery),
  notes missing blocks, and — if nothing moves anywhere — says the
  state is not exposed via documented AA reads and points at a
  passive input-report listen during Fn+Enter as the next step.
- Copy result stays readable at ~3 KB/step: changed blocks in detail
  (full hex when small), unchanged blocks as name+length+hash,
  missing blocks named.
- UI: prompt now asks to confirm the bar visibly changes on each
  Fn+Enter press (stop and report if it doesn't); round-2 captures
  use a fresh storage key so round-1 captures don't show as 7/7 done.
- Still read-only. No light-bar write is guessed or sent.

## 1.4.0 — 2026-12-23

Light bar + screen + UI, together.

- Light bar: researched community sources again — no credible
  AA-family (FF68) light-bar command exists; the only documented
  side-light modes (0x20-0x29) belong to the legacy FF13 feature-report
  family with sidelight disabled in its vendor layout, so no write was
  guessed. Instead the calibration is now a guided wizard: step pill,
  progress through 7 captures, plain-language prompt for each
  Fn+Enter press, and an auto-detected verdict naming the byte that
  moved on every step (analyzeCalibration, unit-tested). Still
  read-only; Copy result when done.
- Screen: drag-and-drop / click-to-pick dropzone, decode-on-select
  with animated preview of the exact RGB565 frames, frame count /
  native delays / 1-frame and near-black warnings before upload,
  calibration still promoted to "Step 1", upload reuses the previewed
  decode. Encoding bytes unchanged (still match AA/FF67 sources;
  geometry still unverified until the calibration still is tested).
- UI: cohesive dark theme — gradient backdrop, glass cards, pill
  tabs, primary/danger button styles, status pills, keyboard deck
  with key depth and painted-key glow, responsive layout for
  1280x720 and 1920x1080. No ids/handlers changed; DOM-stub harness
  green.

## 1.3.3 — 2026-12-23

Hardware bug from the author's v1.3.2 session (wired): per-key colour
write VERIFIED, then the per-key mode switch echoed MATCH but read
back `mode written=128 read=20`, closing the write gate and disabling
Apply — "once applied, can't apply again". This firmware normalises
per-key mode 128 to mode 20 (Per-key table A); 20/21/128 all show the
per-key table (Keymotion). See docs/hardware-verification.md.

- Fix (priority): `compareEffectReadback` accepts a written per-key
  mode (20/21/128) reading back as another per-key mode or 0, with a
  logged normalisation note like rainbow. Off/built-in modes stay
  strict; a per-key write reading back a built-in mode still fails.
- Fix: the mode-switch step of per-key Apply no longer bricks the
  gate on a read-back difference (echo must still match; the colour
  table already verified) and no longer takes a second full
  auto-backup — apply is roughly half the HID traffic.
- Fix: saved designs get a one-click **Apply to keyboard…** button
  (loads onto canvas, same gated apply), disabled with the reason in
  its tooltip when disconnected/gate closed/busy. Profile/backup row
  buttons now track connection state live instead of staying disabled
  after connect. Saving keeps the design name so re-saving updates
  the same design instead of creating "Untitled design".
- Fix: Lighting effect dropdown no longer duplicates the per-key
  table (extra 128 entry removed; 20/21 remain), and Read current
  maps a stored 128 to mode 20 instead of 21.
- Fix: one gated write at a time (double-clicks/overlapping applies
  refused with a log line); Apply lighting/restore buttons respect
  the write gate like every other write; a write aborts if its
  promised auto-backup is incomplete; reconnecting no longer stacks
  duplicate HID input listeners; HID disconnect clears stale
  screen/dongle state; corrupt localStorage lists no longer crash
  init; storage-full saves surface instead of silently doing nothing.
- Perf: drag-paint touches only the painted key (was: full button
  refresh + localStorage JSON parses + slot-gate re-render per
  pointerover); key buttons cached per board; slot overrides/anchors
  cached in layout.js instead of re-parsed per key per render.
- Tests: 53 total. New DOM-stub + fake-HID harness
  (test/design-studio.test.js) simulates preset → save → restart →
  saved-design Apply → apply again, mode-switch normalisation, and
  drag-paint; protocol tests pin 128→20/21/0 acceptance and strict
  failures. NOT yet hardware-tested.

## 1.3.2 — 2026-12-23

- Fix: preset dropdown was empty on the the test PC. designs.js and
  protocol.js both declared a top-level `const __exports` in the shared
  browser global scope; the duplicate killed designs.js with a
  SyntaxError, so no presets loaded (Node tests stayed green because
  modules don't share scope). Renamed to `__designExports` and added a
  regression test that loads the renderer scripts in index.html order
  into one vm context.

## 1.3.1 — 2026-12-23

Hardware-test fixes from the author's 2026-12-23 session (v1.2.0,
wired): a 1-frame GIF uploaded twice at 128x128 with all 9 packets
acked rendered a black GIF page (clock/menu fine; recovered), and a
lighting write echoed MATCH but read back `rainbow written=0 read=1`,
closing the write gate. See docs/screen-upload.md.

- Screen: single stills are duplicated to 2 identical frames so
  header byte 1 is a non-zero frame duration instead of the 0
  terminator (the old `[01 00 FF...]` header is the prime suspect
  under legacy duration semantics; workaround, not yet
  hardware-verified). Packet/header/pixel bytes otherwise unchanged —
  they match all AA/FF67 community implementations byte for byte.
- Screen: built-in calibration still (colour bars, quadrants, corner
  blocks, centre cross) as a one-click upload to reveal
  geometry/orientation/colour order; test this before any GIF.
- Screen: decode logging (file, GIF signature, decode path, frames
  in file, source dimensions, native delays — now used for timing),
  1-frame GIF note, >=99% near-black frame warning, explicit
  packet/ack counts in the log. Upload stays experimental-gated and
  wired-only; ack still does not prove the image displayed.
- Lighting: rainbow-only read-back normalisation (byte 8 colorMode,
  mode-dependent on this firmware) is accepted with a clear logged
  note; mode/brightness/speed/direction remain strict and any other
  mismatch still closes the gate. Lighting restore now uses the same
  effect comparison instead of strict table bytes.
- 48 unit tests (exact screen bytes for a known 2-frame input,
  duplication plan, calibration pixels, rainbow cases).

## 1.3.0 — 2026-12-23

- Per-key Design Studio: drag-to-paint, eraser (off) and eyedropper
  tools; preset designs computed from the real layout geometry —
  Bangladesh flag (green #006A4E field, red #F42A41 disc left of
  centre), heart, gradient, rainbow rows, checkerboard, WASD+arrows.
  Presets fill the canvas only; tweak individual keys, then Apply
  through the unchanged gated cmd 0x24 path (backup, confirm, echo,
  read-back, restore, per-key mode switch). Painting/designing works
  with no keyboard connected.
- Saved designs: name, save, load and delete your own per-key art in
  localStorage, keyed by layout key id so designs survive slot-map
  verification.
- Light Bar section (Lighting tab): the front/side bar is separate
  from key lighting (Fn+Enter cycles it incl. off; verified
  2026-12-23 — see docs/light-bar.md). No documented app command
  exists yet, so instead of guessing a write, v1.3.0 ships a
  read-only calibration tool: capture baseline (system-options 0x11
  + lighting-effect 0x13), press Fn+Enter once, capture & diff to
  see exactly which bytes changed; repeat to map all modes, then
  copy the plain-text result. Works wired and over the dongle;
  captures persist in localStorage. No light-bar write in this build.
- New pure module src/designs.js (presets, design serialisation,
  byte diffs) + layout geometry in renderer/layout.js; 44 unit tests.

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

## 1.0.1 (AK820 Configurator era) — 2026-12-19

- Fix dongle probe interface selection: v1.0 sent the FF80 probe on the
  FF70 interface (first FEFC device), which answered `0F 01 FE 0E...`.
  Probe v2 targets FF80:0001 specifically and tries documented AA 10
  framings sequentially (32/64-byte, truncated/wired header), read-only.

## 1.0.0 (AK820 Configurator era) — 2026-12-19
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
