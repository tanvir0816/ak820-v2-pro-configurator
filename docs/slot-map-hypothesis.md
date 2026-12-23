# Slot → physical key map (AK820 V2 Pro, 0C45:80B1)

Status: **HARDWARE-VERIFIED (2026-12-24)** — true slots below are baked
into `renderer/layout.js` (v2.1.0); a fresh install can remap the AK820
profile without re-running the wizard. PgDn = 108 is **inferred** (see
below). Original hypothesis kept for context.
Source: the author's read-only dump 2026-12-19 (base keymap 98/128 non-zero,
Fn = factory Fn, per-key colors 80 lit). Full raw dump was pasted in chat;
summary in `dump-2026-12-19-summary.md`.

## What the dump shows
- Keymap = 128 slots × 4 bytes `PAGE P1 P2 P3`. Page 02 = keyboard usage
  (P2 = HID usage), page 03 = consumer (one slot: `03 92 01 00` =
  usage 0x0192), page 0D in Fn layer = firmware functions (25 slots).
- Slot 0 = `02 00 29 00` = Esc. The following slots in row 0 are zero —
  in this family an all-zero entry means "factory default" (Keymotion AA
  docs), so F1–F12 are plausibly slots 1–12 stored as defaults, not absent.
- After that, non-zero usages run in physical row order, in groups that
  fit a 16-slot matrix row: number row (` 1–0 - = then numpad/nav codes
  53/54/55), QWERTY row (Tab Q–P [ ] plus 5F/60/61), home row
  (Caps A–L ; ' then 5C/5D/5E), bottom letter row (Shift Z–M , . / then
  arrows/nav codes 50/51/52/4F), space row (Ctrl/Win/Alt … Fn=AF …
  62/63/58), with one consumer entry and F-row/nav usages (46–4E, 56, 57)
  near the end. Right-column/nav keys appear to carry numpad HID usages
  (53–63 range), a common 75% firmware trick.
- Per-key colors: 80 lit entries in a repeating pattern (13 lit, 3 dark
  per 16-slot row at the top), consistent with a 16-wide matrix where
  slots 13–15 are the knob/screen area (Keymotion's AA board also puts
  the knob at slots 13–15 and never reassigns them or Fn at slot 85;
  our Fn usage AF appears in the space-row group, consistent with ~85).

## Hypothesis
Slots are a 16-column × 8-row matrix index (slot = row×16 + col), rows in
physical order top→bottom, columns left→right, with: row 0 = Esc, F1–F12,
(13–15 knob/screen, non-key); rows 1–5 = the five main rows including
right-column nav keys (numpad usages); remaining slots = extra nav/Fn
functions and non-key padding. Exact column offsets per row are NOT yet
pinned — zero-default entries (F-row) and wide keys (Bksp/Enter/Shift/
Space) make counting from usages alone ambiguous.

## How to verify (before any remap write)
1. In the official web driver, remap ONE distinctive key (e.g. Caps → F13)
   and re-run this app's read-only dump; diff base-keymap against the
   2026-12-19 dump — the changed slot is Caps.
2. Repeat for a few anchors: Esc-row key, a right-column key, Space, Fn
   neighbour. Four anchors pin the row offsets.
3. Restore the key in the official driver, re-dump, confirm identical.
Only then enable remap writes, whole-table, with the same fresh-read +
confirm + echo + read-back gate as lighting (cmd 22), never touching
knob slots 13–15, Fn, or slots 126–127.

## Hardware anchor results (2026-12-24)

The in-app F13 wizard verified four anchors on the test unit, unlocking
remap writes:

| Physical key | Predicted slot | Result |
|---|---|---|
| Caps | 48 | ✅ F13 arrived — slot 48 confirmed |
| Esc | 0 | ✅ F13 arrived — slot 0 confirmed |
| Space | 83 | ✅ F13 arrived — slot 83 confirmed |
| A | 49 | ✅ F13 arrived — slot 49 confirmed |
| Enter | 60 | ❌ physical Enter still sent Enter; slot 60 stores `\|` (0x31) |

All F13 test writes were restored to the original keymap afterwards
(5 slots differed, restore verified).

The right-side predicted slots store numpad/nav usages, not the
physical keys above them: Bksp 29 = Num Lock, Home 30 = Numpad /,
\ 45 = Numpad 7, PgUp 46 = Numpad 8, Enter 60 = \|, PgDn 61 = Numpad 4,
↑ 76 = Enter, End 77 = Numpad 1, ← 86 = Menu, ↓ 87 = Right Ctrl,
→ 88 = Left Arrow. So the 16-wide prediction holds for the left/main
area (anchors) but the physical right-side keys live in other slots —
possibly tail slots. The probe below then pinned them (next section).
An early Bksp anchor at slot 29 was **wrong** — physical Bksp is slot 92.

## Right-side slot probe (v2.0.2)

Keys tab → Slot-map verification wizard → **Right-side slot probe**:

1. **Scan candidate slots** (read-only): reads the base keymap and lists
   every slot whose stored page-02 usage is in {Bksp 0x2A, Enter 0x28,
   Home 0x4A, PgUp 0x4B, Del 0x4C, End 0x4D, PgDn 0x4E, Right 0x4F,
   Left 0x50, Down 0x51, Up 0x52, \| 0x31, Right Shift 0xE5,
   numpad 0x53–0x63}, excluding verified-anchor slots and protected
   slots (knob 13–15, Fn, tail 126–127), which are never written.
   Candidates are
   capped at 12 (F13–F24): non-numpad usages first, then numpad, slot
   order within each group; anything over the cap is listed as skipped,
   never silently dropped.
2. **Write probe F-keys…**: an explicit confirm lists exactly which
   slot gets which F-key (plus skipped/excluded), then the whole base
   keymap is written through the same gated path as remapping
   (auto-backup, fresh read, echo check, read-back verify, gate closes
   on mismatch). If a candidate slot changed since the scan, the write
   aborts before sending.
3. Press each right-side physical key in the key test box, one at a
   time: Bksp, \, PgUp, Enter, PgDn, Right Shift, ↑, End, ←, ↓,
   →, Del. Each arrival is recorded with a timestamp: an F13–F24
   arrival names that physical key's true slot; a normal arrival means
   that key's slot was not in the candidate set (e.g. a protected or
   skipped slot). Results persist in localStorage; **Copy probe
   result** exports candidates + arrivals as plain text. A persistent
   banner warns while the probe is active, including outside the Keys
   tab.
4. **Restore original keymap**: writes the exact scanned table back
   through the gated path and verifies it; the app then states the
   keys are back. The probe state stays visible until restored.

## Verified true slots (2026-12-24, probe arrivals + batch F-key test)

| Physical key | True slot | Evidence |
|---|---|---|
| Esc | 0 | wizard anchor |
| Caps | 48 | wizard anchor |
| A | 49 | wizard anchor |
| Space | 83 | wizard anchor |
| Bksp | 92 | probe arrival (slot 29 anchor was wrong) |
| Del | 106 | probe arrival; remappable, not protected |
| PgUp | 105 | probe arrival |
| PgDn | 108 | **inferred**: slot 108 stores PgDn usage, was the one candidate skipped by the 12-cap, and physical PgDn arrived unchanged |
| End | 107 | probe arrival |
| \ | 60 | batch test (F16 from slot 60) |
| Enter | 76 | batch test (F19 from slot 76) |
| Right Shift | 75 | batch test |
| ↑ / ← / ↓ / → | 90 / 88 / 89 / 91 | probe arrivals |
| Home | — | no physical key; Home = Fn+Del, slot 104 stores the Home usage |
| Right Ctrl (bottom row, right of Space) | 84 | hardware-observed 2026-12-24: default is Right Ctrl, not Right Alt as previously labelled; slot unchanged (row×16+col), Right Alt remains assignable |

Physical right column, top to bottom: Del, PgUp, PgDn, End, Right
arrow (the Shift row ends at ↑). Main-area keys keep slot = row×16+col.
Protected slots are unchanged: 13–15, 85 (Fn), 126, 127. Per-key RGB
painting uses the same `slotFor()` map, so designs land on the physical
keys. Other profiles still require wizard verification; the wizard and
probe remain available to re-check any unit.
