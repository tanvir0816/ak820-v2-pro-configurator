# Changelog

## 1.5.0 — 2026-12-23

Official-parity release. Full audit in docs/official-parity.md; light-bar
deep search in docs/light-bar-deep-search.md. Nothing below is
hardware-verified on the author's unit yet except where stated; every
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
  disconnects the author's keyboard, so round 4 comes first.
- **Macros tab:** read/parse stored macros, create text macros
  (US-layout, per-key delay), delete, write whole image via cmd 0x25
  capped at 912 B (vendor cap, one flash page; chunking is now
  flash-page-aligned past 1 KB), bind keys via new Macro 0–19
  assignments (page 6, wizard-gated remap). Profile restore now writes
  macros and system options too (previously stored but skipped).
- **System tab:** game-mode block (0x11/0x21) decoded and editable —
  polling rate (1K–8K, re-enumerates USB), key response, system mode,
  knob press mode, Win/Alt+Tab/Alt+F4 locks, screen clock 12/24h,
  NKRO, single-key wakeup. Sleep is display-only (encoding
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
  author's unit; bar is Fn+Enter-only from this app per current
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
  read-only; Copy result for Thor when done.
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

- Fix: preset dropdown was empty on the author's PC. designs.js and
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
