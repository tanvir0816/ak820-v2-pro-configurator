# Light bar (front/side ambient strip)

## Hardware findings — 2026-12-23 (the test AK820 V2 Pro)

Tested on the keyboard itself:

| Input | Result |
| --- | --- |
| `Fn + Enter` | Cycles **only the light-bar effect**; key lighting unchanged. One mode in the cycle is fully off. (Manual says 6 "slide lighting" modes; exact count not yet confirmed.) |
| `Fn + ←` | Changes only the key lighting — does **not** change light-bar colour, despite the manual calling it "adjust ambient light color". |
| `Fn + −` (number-row minus) | Changes only key-light speed. |
| `Fn + ↓` | Dims only the key light; bar brightness is separate. |

Conclusion: the light bar is a fully separate lighting subsystem from
the per-key/effect lighting this app already controls (read `0x13` /
write `0x23`, 16 bytes). No documented app command for the bar exists
in the community protocol references this project is built on
(OpenKey sonix-aa55, Keymotion AA), and no write command has been
guessed — a wrong guess could corrupt stored settings.

Candidate homes for the bar state were, in order of likelihood, the
**system-options** block (read `0x11`, 56 bytes) and an
undocumented/reserved byte of the lighting-effect block (`0x13`).
Round-1 calibration (below) ruled both out.

## Calibration round 1 — 2026-12-23 (v1.4.0 wizard, wired)

7 captures, Fn+Enter between each (bar visibly cycling, incl. off, per
the earlier hardware test). System-options (`0x11`, 56 B) and
lighting-effect (`0x13`, 16 B) were **identical at every step** —
"no bytes changed" 7/7. Effect block throughout:
`14 FF FF FF 00 00 00 00 01 03 04 00 00 00 00 00` (mode 20, per-key
table A; brightness byte 3, speed byte 4 in that read form).
Conclusion: light-bar state is **not** in system-options or
lighting-effect (assuming the Fn+Enter presses registered, as the bar
was seen cycling). Round 2 (v1.4.1) therefore captures **every
documented read block** each step.

## Protocol research — 2026-12-23 (v1.4)

Searched again for an AA-family (FF68, this unit) light-bar command:
OpenKey sonix-aa55, Keymotion AA, wsclx/ak820pro-modder, deddroid/
ak820-rs, gohv/EPOMAKER-Ajazz-AK820-Pro, and vendor-driver analysis.
**No credible AA-family light-bar command was found.** The only
documented side-light control is in the legacy FF13 feature-report
family (AK820 Pro PID 8009): effect-block mode bytes `0x20..0x29`
(Flowing, Red, Yellow, Green, Ice Blue, Blue, Pink, White, Neon,
Off) recovered by static disassembly of the vendor utility
(gist.github.com/TheJenos/9d5116a1dd6896388b4fb6f5fbf66ce7) — and
even there the AK820 Pro layout ships `sidelight="0"`. That is a
different transport/protocol family from this unit's FF68 AA pipe,
so porting those mode bytes would be a guess. **No light-bar write
is sent by this app.** Calibration below remains the path to real
control.

## Calibration wizard (v1.4.1 round 2, read-only)

Lighting tab → **Light bar** section:

The Lighting tab Light Bar card is a guided wizard (step pill +
progress bar + plain-language prompt):

1. Connect (USB-C or 2.4GHz dongle — reads work on both).
2. **1. Capture baseline** — reads **all documented blocks** through
   the normal allowlisted read path: device-info (`0x10`, 48 B),
   system-options (`0x11`, 56 B), lighting-effect (`0x13`, 16 B),
   base-keymap (`0x12`, 512 B), fn-keymap (`0x16`, 512 B),
   factory-fn-keymap (`0x1C`, 512 B), per-key-colors (`0x14`, 512 B),
   live-colors (`0x33`, 512 B), macros pointer table (`0x15`, 400 B).
3. Press **Fn + Enter once** on the keyboard and **confirm the bar
   visibly changes** (only the bar should change). If it does not
   change, stop and report instead of capturing.
4. **2. I pressed Fn + Enter — capture** — re-reads all blocks,
   diffs them, and becomes the next baseline. A block whose read
   fails mid-capture is marked missing and skipped (never diffed
   against nothing); the wizard continues.
5. Repeat to 7 captures (full cycle incl. off). The wizard
   auto-detects the byte that moved on every step and shows a
   plain-language verdict; **Copy result** copies a compact
   summary (changed blocks in detail, unchanged blocks as
   name+length+hash, missing blocks named). If no byte moves in any
   block, the verdict says the bar state is not exposed via
   documented AA reads.

Round-2 captures persist in localStorage
(`ak820.lightBarCalibration.v2`; round-1 captures under the old key
are ignored so the wizard starts fresh, and Clear removes both).
Nothing is written to the keyboard by any of this.

## What happens next

Once a diff identifies the bar-mode byte (and its value per mode),
the next version can add a real Light Bar control: read the current value, let
the user pick a mode, and write it back through the same gated flow
as every other write (backup → fresh read → confirm → echo →
read-back → restore) — but only after the write path for that block
is itself verified. If round 2 also finds no moving byte in any
documented block (with the bar visibly cycling), the bar state is not
exposed via documented AA reads at all, and the next step would be a
passive input-report listen during Fn+Enter and/or capturing
official-driver traffic instead. Note live-colors/device-info may
move for unrelated reasons (animation, battery) — the verdict calls
out many-byte noise instead of naming a false mode byte.

## Calibration round 2 — 2026-12-23 (v1.4.1 wizard, wired)

7 captures, Fn+Enter between each (author confirms the bar visibly
cycled). **All 9 documented read blocks** (0x10, 0x11, 0x13, 0x12,
0x16, 0x1C, 0x14, 0x33, 0x15) were byte-identical at every step —
hashes unchanged, "no bytes changed" 7/7. Conclusion: light-bar
state is **not exposed via documented AA reads**.

## Official driver has a light-bar option — but it disconnects (2026-12-23)

The author reports the official Ajazz driver **does** offer a
light-bar option, but trying to control it there **disconnects the
keyboard**. So a vendor command likely exists (and may crash/
disconnect this unit, or the disconnect is a vendor-driver bug).
Round-3 research looked for its exact bytes/layout in vendor
web-driver (ajazz.driveall.cn) bundle analyses and community
disassembly/protocol docs (OpenKey sonix-aa55, Keymotion AA,
wsclx/ak820pro-modder, igordev96, deddroid/ak820-rs, gohv,
MemerGamer, openajazz). Findings:

- No community source documents an AA-family side-light command or
  read block beyond our allowlist. Documented AA extras are
  Hall-effect actuation/Rapid Trigger (`0x17`/`0x27`) and polling
  rate on HE models (OpenKey) — not sidelight, and this unit is not
  HE. Nothing was added to the read allowlist.
- Community AK820 drivers list lighting as the 20 key effects +
  per-key colours only; none offers side-light control. The only
  documented side-light modes remain the legacy FF13 family
  (`0x20..0x29`, layout `sidelight="0"`) — different protocol.
- The V2 Pro manual lists slide lighting (Fn+Enter, 6 modes) and
  ambient colour (Fn+←) as Fn shortcuts and describes software only
  as key editing / lighting effects / global settings
  (manuals.plus AK820 V2 PRO manual).

Evidence for the exact vendor bytes is therefore **not credible
enough to implement**: guessing a write that disconnects the
keyboard in the vendor's own driver is exactly what this app's
safety model forbids. No experimental light-bar write ships in
v1.4.2. Do not repeatedly retry the official control to probe it.

## Round 3 — passive listen (v1.4.2, read-only)

Lighting tab → Light bar → **Round 3 · passive listen**: Start
listening opens a 6-second window recording every input report on
the command device (reportId, bytes, offset) while the user presses
Fn+Enter once and confirms the bar visibly changes. Repeat through
the cycle, then Copy listen result. If reports arrive and vary per
step, they may carry the bar mode; if none arrive, the firmware
never announces bar changes and — with rounds 1–2 — the bar is
Fn+Enter-only from any host app per current evidence, pending a
vendor-traffic capture of the official driver's (disconnecting)
command by someone equipped to record it safely.

## Round 4 + experimental control (v1.5.0, 2026-12-23)

Deep search (docs/light-bar-deep-search.md) found a vendor-bundle
protocol reference documenting GET/SET_LIGHT_BOX 0x1B/0x2B and
GET/SET_SIDE_LIGHT 0x1D/0x2D, 24-byte blocks (mode, RGB, colorMode,
brightness, speed), corroborated by other bundle-derived command
tables (docs/official-parity.md #9/#10). Rounds 1-3 never read these
blocks. v1.5 calibration captures 12 blocks incl. 0x1B/0x1D/0x1F;
if a mode byte cycles with Fn+Enter, that identifies the bar's block
and mode values read-only. The experimental write control is
wired-only, off by default, acknowledgement-gated, preserves unknown
bytes from a fresh read, and warns about disconnect — mode values
remain undocumented (tentative sibling side-light list: 1 Streamer,
2 Static, 3 Breathing, 4 Spectrum, 5 Off, 6 Dynamic, 7 Chain
Reaction). NOT hardware-tested yet.


## Final conclusion — 2026-12-24 (round 4 + experimental writes)

Round 4 ran on the test unit (wired, 7 Fn+Enter steps, 12 blocks):
light-box `0x1B` and side-light `0x1D` both read **all-zero** with
identical hashes and never changed; the only byte that moved in any
block was the battery percentage. With explicit approval, the
experimental writes were then tried one at a time: light-box `0x2B`
mode 1 and mode 5 (brightness 3) → **echo mismatch at addr 0**, write
gate closed, bar unchanged, no disconnect; side-light `0x2D` mode 5
→ bar still lit. **This firmware does not implement host light-bar
control.** The official driver's light-box tab disconnecting the
keyboard is consistent with it sending the same unimplemented
command (possibly via a wrong profile for PID 80B1).

v2.0 therefore **removed** the calibration/listen wizards and the
experimental write UI and code: `0x2B`/`0x2D` are no longer on the
write allowlist and `0x1B`/`0x1D` are no longer read, so no light-bar
write can be built or sent. The bar remains **Fn+Enter only**
(including off). Do not retry the writes.

## Can software simulate Fn+Enter? (investigated 2026-12-24)

Short answer: **no known way, and no documented candidate code.**

- **Host-side keystroke injection cannot work.** Fn is handled inside
  the keyboard firmware and is never reported to the host as a key;
  the host only sees the already-translated result. Injecting
  "Fn+Enter" from the PC (SendInput, HID reports to the OS, etc.)
  produces at most an Enter keystroke in the OS — the keyboard
  firmware never sees it, so its internal light-bar handler cannot
  trigger. Round 3 also proved the keyboard sends no input report at
  all when Fn+Enter cycles the bar.
- **Keymap internal-function codes:** the AA keymap entry pages known
  to this project are 0x00 factory/empty, 0x01 mouse, 0x02 keyboard,
  0x03 consumer, 0x05 vendor, 0x06 macro, 0x07 combination and 0x0D
  firmware-function. The factory Fn layer contains 25 page-0x0D
  entries — these are how Fn-combos (lighting cycle, brightness,
  Win-lock, and presumably the light-bar cycle on Enter) are
  implemented internally. **However**, the individual page-0x0D
  function codes are undocumented in every source this project has
  (OpenKey sonix-aa55, Keymotion AA, vendor-bundle tables): no table
  maps a code to "light-bar cycle", and the raw factory-Fn dump
  values were not retained in a form that identifies which slot/code
  is Enter's. This app also deliberately refuses to introduce
  page-0x0D/0x05/0x07 entries (`assertKeymapWriteSafe`), because
  guessing one could bind a key to reset/bootloader-class functions.
- **Macros cannot invoke it either:** macro events are keyboard
  usages, consumer usages, mouse buttons and delays only — there is
  no Fn usage and no internal-function event type in the documented
  macro format.
- **No AA command simulates a keypress/function** in the documented
  command set: commands read/write config blocks, stream live LED
  frames (0x32), set the clock (0x34) or upload screen images (0x50).
  None injects a matrix key event into the firmware.

Candidate for a future gated test **only if** new documentation
surfaces: if a source ever maps page-0x0D codes, or a read-only dump
of the factory Fn layer (`0x1C`) is captured and the Enter slot's
entry identified by position, binding that exact entry to a spare
key could be tested behind the usual gates with explicit approval.
Until then: no guessed write, Fn+Enter on the keyboard is the
control.
