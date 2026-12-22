# Light-box vendor research (2026-12-23)

Research only. No app code changed, nothing sent to a keyboard.

## What the test unit's screenshot shows

Official driver (ajazz.driveall.cn), tabs: "Main Panel Lighting
Effects | Light box light effect | Musical Rhythm". Light-box effects
(truncated in UI): "Stream li…", "Static Bri…", "Dynamic …",
"Spectru…", "Agile", "chain rea…", "Turn off t…" — 7 modes incl.
off — plus Lighting Brightness and Lighting Speed sliders, both
showing 0. Using this control disconnects his AK820 V2 Pro
(0C45:80B1, FF68 AA family).

## Bundle fetch attempt

- `https://ajazz.driveall.cn/` and `https://epomaker.driveall.cn/#/`
  were fetched 2026-12-23: HTTP 200 but the pages are JS SPAs with no
  extractable text, so bundle asset URLs could not be enumerated with
  the available text-fetch tooling. No bundle code was obtained, so no
  sendReport call site for the light-box tab was inspected directly.
- Search-engine indexes hold no copy of the bundle or its strings:
  exact-phrase searches for "Light box light effect", the effect
  names, and site:ajazz.driveall.cn asset paths returned nothing
  relevant.

## Effect-name identification (cross-brand)

The 7 names match the side-light-strip effect set documented for the
AULA F87 Pro V2 (same Sonix-platform ecosystem): Flowing light,
Neon, Breathing, Constant brightness, Agility (default), Chain
reaction, Shutdown
(https://www.yunzhan365.com/basic/97071512.html). Screenshot order
(Stream/Flowing, Static Bright, Dynamic/Breathing, Spectrum/Neon,
Agile, Chain reaction, Turn off) is a permutation of that set, so
"Light box" is the driveall platform's generic side-strip tab, not
an AK820-specific feature name.

## Why it may disconnect his unit (hypothesis, medium confidence)

OpenKey's sonix-aa55 catalog lists 0C45:80B1 as "AJAZZ AK820 MAX HE
(magnetic)" (https://openkey-alpha.vercel.app/protocols/sonix-aa55),
and a HallJoy review notes the Driveall registry contains AK820MAX
revisions under PIDs including 80B1
(https://github.com/pashok7/halljoy/blob/HEAD/docs/current/AJAZZ_AK820MAX_REVIEW_2026-09-20.md).
the test unit's unit is an AK820 V2 Pro sharing that PID. If the driver
loads a MAX-HE device profile for 80B1, its light-box tab may send a
command his firmware doesn't implement — consistent with: tab
present, sliders reading 0 (no state read back), disconnect on use,
and rounds 1–3 calibration finding no state in any documented AA
read block and no input reports on Fn+Enter.

## Community protocol sources checked

- igordev96/AJAZZ-AK820-Pro-Driver, MemerGamer unofficial webdriver,
  gohv/EPOMAKER-Ajazz-AK820-Pro, openajazz: lighting = 20 key
  effects + per-key only; none implements side/light-box control.
- Legacy FF13 family (PID 8009): documented side-light mode bytes
  0x20..0x29, layout sidelight="0" — different protocol family, see
  docs/light-bar.md. Not transferable to FF68 AA framing as evidence.
- AULA F87 community tools implement side lights for that board
  (0 off, 1 rainbow wave, 2 rainbow together, 3 solid, 4 breathing —
  a 5-mode set, not the 7-mode light-box set), so their bytes are not
  evidence for this tab either.

## Where the trail ends

Command byte(s), packet layout, mode values, and brightness/speed
encoding for the driveall light-box tab were NOT found. The only
remaining routes to the exact bytes are (a) fetching and grepping
the driveall JS bundle with tooling that can read raw assets, or
(b) a WebHID capture harness in the official page (a community
example exists: zeynepaydin1/AK820Studio webhid-capture.js, which
wraps sendReport on ajazz.driveall.cn) — route (b) involves using
the official control that disconnects his keyboard, so it is NOT
recommended without the test unit's explicit decision. Confidence that a
vendor command exists: high (tab exists). Confidence in any
specific byte value: none — nothing here is safe to send.
