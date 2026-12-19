# Slot → physical key map hypothesis (AK820 V2 Pro, 0C45:80B1)

Status: **HYPOTHESIS — remap writes stay disabled until verified.**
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
