# Light-box deep search (2026-12-23)

Research only. No app code changed, nothing sent to any keyboard, and
the official light-box control was not retried.

## Headline: exact command IDs + block layout found (single source)

A reverse-engineered protocol reference for the same AA/55 platform
family documents both a **light-box** and a **side-light** block:

- `GET_LIGHT_BOX` = **`0x1B`**, `SET_LIGHT_BOX` = **`0x2B`**
  (`getLightBox` / `setLightBox`)
- `GET_SIDE_LIGHT` = **`0x1D`**, `SET_SIDE_LIGHT` = **`0x2D`**
  (`getSideLight` / `setSideLight`)
- Each block is **24 bytes**:
  - offset 0: `mode`
  - offsets 1–3: RGB
  - offset 8: `colorMode`
  - offset 9: `brightness`
  - offset 10: `speed`
  - offsets 4–7 and 11–23 are not named in that source. Its general
    convention is "all omitted or reserved bytes are initialized to
    zero", but unlike the main LED effect (16 B) it does **not** list
    a forced `0xFF` at byte 4, secondary RGB at 5–7, direction at 11,
    or an `AA 55` check code at 14–15 for these blocks — so none of
    those may be assumed for light-box/side-light writes.

Source: receiver1/io.tesseract, `IO-HID-API.md` (command registry §4,
"Light box and side light" §7):
https://github.com/receiver1/io.tesseract/blob/HEAD/IO-HID-API.md

### Framing (same source, §1–§3; matches this app's known AA pipe)

- WebHID `sendReport(0, payload)`, report ID 0; accepted usage pages
  include `0xFF68` (wired command pipe) and `0xFF80` (dongle), with
  `0xFF67` as the secondary/TFT interface.
- Standard 8-byte header: byte 0 `0xAA`, byte 1 command, byte 2
  length/type (data length of this chunk), bytes 3–4 little-endian
  address, bytes 5–7 flags (byte 6 = 1 on the last chunk when no
  explicit flag overrides it), data from byte 8.
- Responses: byte 0 `0x55`, byte 1 = request command, data from
  byte 8. Generic transaction: 500 ms timeout, up to 3 retries,
  `frameVersion === 1` commonly raises timeout to 2000 ms.
- A 24-byte block fits in one chunk on both 32-byte and 64-byte
  reports (payload capacity = reportSize − 8), so on the test unit's wired
  FF68 pipe (64 B) a read would be one report:
  `AA 1B 18 00 00 00 01 00` + zero padding, expecting
  `55 1B …` with the 24-byte block at offset 8. (Header construction
  per the source's generic rules; not a captured packet.)

### Why this source is credible for the platform (confidence: high)

The document says it was recovered from the default protocol bundled
in a vendor `layout.js` (minified application code), and its registry
matches this project's already-verified AA map exactly where they
overlap: `0x10` device info (48 B), `0x11`/`0x21` game/system
(56 B), `0x12`/`0x22` key matrix (512 B), `0x13`/`0x23` LED effect
(16 B, same field offsets incl. forced `0xFF` byte 4 and `AA 55` at
14–15), `0x14`/`0x24` per-key RGB, `0x15`/`0x25` macros,
`0x16`/`0x26` Fn matrix, `0x17`/`0x27` magnetic-axis RT,
`0x1C` default Fn matrix, `0x32` music/live transfer, `0x33` all-LED
RGB, `0x34` temporary/clock data, `0x50` TFT animation. The
read/write pairing pattern is also uniform: write = read + `0x10`
(11→21, 12→22, 13→23, 14→24, 15→25, 16→26, 17→27, 18→28), and
1B→2B / 1D→2D fit that pattern exactly, in the previously
undocumented gap between `0x18`/`0x28` (DKS) and `0x1C`.

### What is still NOT known (do not guess)

1. **Mode values.** No source found maps the 7 UI effects
   (Stream…, Static Bri…, Dynamic…, Spectru…, Agile, chain rea…,
   Turn off t…) to mode byte values, nor their order in the byte.
   Confidence in any specific value: none.
2. **Brightness/speed ranges** for these blocks. (Keymotion documents
   1–5 for the *main* AA effect; that is not evidence for light-box.)
   The official tab showing both sliders at 0 is consistent with a
   failed/zero read of `0x1B`, but that is inference, not proof.
3. **Which block is the test unit's bar.** The tab is named "Light box light
   effect", which points at `0x1B`/`0x2B` (confidence: medium-high
   that the vendor tab calls `getLightBox`/`setLightBox`). But the
   physical strip on an AK820 V2 Pro could be firmware-wired as
   "side light" (`0x1D`/`0x2D`), with the MAX-HE profile (PID 80B1
   misidentification, see light-bar-vendor-research.md) exposing the
   wrong tab — consistent with sliders at 0 and disconnect on use.
   Calibration rounds 1–3 never read `0x1B` or `0x1D`, so there is
   currently no on-device evidence either way.
4. **Whether his firmware implements either block at all**, and
   whether a write disconnects because the command is unimplemented,
   because reserved bytes must carry specific values, or for another
   reason.
5. **Dongle path.** Nothing found documents light-box/side-light
   over the FEFC/FF80 dongle specifically.

### Safety notes from Keymotion's AA reference (confidence: high for
the family; not light-box-specific)

Keymotion's protocol page (AA family, firmware 769) states the
firmware checks neither ADDR nor LEN, a write chunk at a flash-page
start erases that page first, tables must be written whole from
address 0, and a write echo is not proof of storage — read-back is
required. Its guard allowlist contains no `0x1B`/`0x2B`/`0x1D`/`0x2D`.
Source: https://cebersaban44-rgb.github.io/keymotion/developers/protocol/

Implication: even with command IDs known, a blind `0x2B`/`0x2D`
write is exactly the kind of guess this app forbids. The evidence
supports a **read-only** next step only (maintainer decision):
add `0x1B` and `0x1D` (24 B each) to a calibration capture, diff
across Fn+Enter steps. If one block's mode byte cycles with the bar,
that identifies the block and the mode values per effect with zero
writes. If both read as zeros/echo/timeout and never move, the bar
is not exposed even there, and the disconnect hypothesis (wrong
profile tab) gains weight.

## Searches run this round (2026-12-23) and results

1. `"light box" driveall keyboard HID` — **hit**: the io.tesseract
   document above (GET_LIGHT_BOX 0x1B / SET_SIDE_LIGHT 0x2D in the
   snippet). Other results were marketing/manual pages (LANGTU
   BOOM68 on langtu.driveall.cn, MCHOSE/EWEADN light-box models).
2. `"chain reaction" keyboard HID sidelight Sonix` — nothing relevant.
3. `driveall protocol github ajazz aula HID AA 55` — OpenKey
   (BakulBd/OpenKey), its sonix-aa55 page (80B1 = "AK820 MAX HE"),
   HallJoy issue #9 (AK680 V2 HE, same Sonix firmware as AK820 MAX
   80B1; Driveall bundle declares 0x60 but never calls it — no
   light-box mention), AK820Studio capture-harness commit.
4. `zeynepaydin1 AK820Studio webhid-capture` and
   `site:github.com zeynepaydin1 AK820Studio captures protocol json`
   — only the harness + procedure commit; `docs/protocol/captures/`
   contained only `.gitkeep` in that commit. **No committed capture
   logs found.** (AK820Studio is also the legacy FF13 family.)
   https://github.com/zeynepaydin1/ak820studio/commit/57ee19cabeea22836489635052774287a1a2d9a2
5. `BakulBd OpenKey sonix aa55 sidelight lightbox` — OpenKey README /
   site; sonix-aa55 lighting = hardware effects + per-key + HE
   actuation; no light-box. **But**: OpenKey's `hub-aa55` adapter
   (AULA F87S 8K, AJAZZ AK680 V2/MAX) claims "knob-ring and
   side-light colours … read from the keyboard and read back after
   each change", implemented from public protocol notes verified by
   their authors on F87S/AK680 V2. Its public protocol page gives no
   command bytes. This independently corroborates that an AA-family
   side-light block exists and is read/write-able on sibling boards,
   without confirming 0x1D/0x2D specifically.
   https://openkey-alpha.vercel.app/protocols/hub-aa55
   https://openkey-alpha.vercel.app/brands/aula
6. `"GET_LIGHT_BOX" keyboard 0x1B`, `"SET_LIGHT_BOX" OR "getLightBox"
   HID`, `"GET_SIDE_LIGHT" "SET_SIDE_LIGHT" keyboard`,
   `"getLightBox" keyboard` — io.tesseract is the **only** relevant
   hit each time; no independent second source for the enum names.
7. `receiver1 io.tesseract layout.js driveall` and
   `"io.tesseract" keyboard IO driver WebHID` — no provenance page
   found beyond the document itself; it does not name Ajazz/driveall
   in the text retrieved. Platform match is by protocol identity
   (above), not by stated provenance. Confidence accordingly:
   command IDs/layout high for the AA platform family, medium-high
   that ajazz.driveall.cn's tab uses the same calls.
8. `"Agile" "chain reaction" "light box" keyboard effect` — nothing
   relevant; no mode-value table anywhere.
9. `Keymotion AA sonix sidelight lightbox 0x1B 0x2B` — Keymotion
   architecture/protocol pages; AA guard list has no light-box or
   side-light (see safety notes). Model files do carry
   `has_side_light = true` (AK980 PRO, FF13 family).
   https://github.com/cebersaban44-rgb/keymotion
10. `openajazz sidelight light box` — openajazz (AK820 Max Plus,
    FF13/Windows-driver family): lighting/per-key/macros/music only,
    no side/light-box control.
11. `HallJoy AK820MAX light box side light 80B1` — nothing relevant
    (marketing posts only).
12. `AULA F87 Pro V2 side light Flowing Neon Agility Chain reaction
    protocol` — product pages only (ambient bar + dot-matrix +
    wraparound lighting, web driver); no command bytes. The F87 Pro
    V2's strip is not documented at protocol level in indexed
    sources.
13. `AULA F75 Max side light strip protocol HID command` — F75 Max
    tools are FF13 feature-report family (0C45:800A); 20 key effects
    only, no side-strip command. OpenKey AULA page (above) is the
    only side-light protocol claim, via hub-aa55/F87S.
14. `"ajazz.driveall.cn" assets js layout`,
    `"driveall.cn" "layout.js" keyboard`,
    `"epomaker.driveall.cn" OR "aula.driveall.cn" assets` — **no
    indexed bundle asset URLs, CDN mirrors, or bundle strings** for
    any driveall variant. Vendor bundle enumeration via search
    remains a dead end; the io.tesseract document is effectively a
    third-party transcription of a sibling bundle's protocol module.
15. `"0x1B" "0x2B" sonix keyboard lighting` — nothing relevant.

## Remaining routes to mode values / on-device truth

- **Read-only calibration round 4** (recommended, needs the test unit's
  go-ahead): capture `0x1B` and `0x1D` (24 B) alongside Fn+Enter
  cycling. Identifies the block + mode byte values if exposed;
  sends no writes and does not involve the official driver.
- OpenKey source (BakulBd/OpenKey, hub-aa55 adapter) — reading its
  side-light implementation directly would confirm/deny 0x1D/0x2D
  and possibly mode values on F87S/AK680; web search did not surface
  the code, so this needs a repo read, not another search.
- Fetching/grepping a driveall-family JS bundle with raw-asset
  tooling (still not possible with text-fetch search alone), or a
  WebHID capture in the official page — the latter involves the
  disconnecting control and is **not** recommended without the test unit's
  explicit decision.

## Confidence summary

| Claim | Confidence |
| --- | --- |
| AA platform has GET/SET_LIGHT_BOX 0x1B/0x2B and GET/SET_SIDE_LIGHT 0x1D/0x2D, 24-byte blocks, mode/RGB/colorMode/brightness/speed at offsets 0/1–3/8/9/10 | High (single detailed source, exact match with verified AA map) |
| ajazz.driveall.cn "Light box" tab calls getLightBox/setLightBox | Medium-high (name match; no bundle inspection) |
| the test unit's V2 Pro bar is the light-box block (vs side-light, vs unimplemented) | Unknown — no on-device read yet |
| Mode byte values for the 7 effects | Unknown — not found anywhere |
| Brightness/speed ranges, reserved-byte requirements | Unknown |
| Safe to write 0x2B/0x2D now | **No** — read-only probe first |
