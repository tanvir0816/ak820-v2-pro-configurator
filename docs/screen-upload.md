# Screen upload (FF67, cmd 0x50) — evidence and open questions

Status: **experimental, not hardware-verified on the AK820 V2 Pro**
(`0C45:80B1`, firmware bcd `0x0138`, model `0x0029`, maxFrames 255).
Wired USB-C only; the 2.4 GHz dongle exposes no FF67 channel.

## Hardware result, 2026-12-23 (test unit, v1.2.0, wired)

- A GIF file that itself contains **1 frame** was uploaded twice at
  128×128. Log: `Screen upload complete: 1 frames 128x128` both times,
  ~1.3 s each. The upload loop throws unless every packet gets a
  `55 41` ack, so all 9 packets (256 B header + 32768 B frame =
  33024 B → 9×4096) were acked both times.
- Result: the GIF page was **black**; clock/menu pages still worked
  (knob). The author recovered the screen afterwards (method not
  recorded). Which file was used is unknown — do not assume it was a
  prepared test GIF, and its dimensions/content are unrecorded, so a
  mostly-black/transparent source cannot be ruled out from the log.
- Same session, lighting write: all chunk echoes MATCH, then read-back
  mismatch `rainbow written=0 read=1`, write gate closed. See
  hardware-verification.md; fixed in v1.3.1 (rainbow-only
  normalisation accepted with a logged note, other fields strict).

## Byte layout vs community implementations

Our encoding matches every AA/FF67 source found, byte for byte:

| Aspect | This app | AA/FF67 sources | Legacy FF13 sources |
| --- | --- | --- | --- |
| Packet | `AA 50 idxLE totalLE 50 06` + 4096 B, 4104 B total | same | 4096 B raw blocks on FF68, announce/commit on FF13 |
| Header | 256 B: `[count][delay…][0][FF…]` | same | `[count][delay per frame incl. last][FF…]` |
| Delays | N−1 delays, 2 ms units | N−1 delays; unit disputed (below) | N delays, 2 ms units, min 1 |
| Pixels | RGB565 little-endian, row-major | same | same |
| Tail padding | zeros in final packet | zeros | `FF` to whole 4096 B blocks |
| Ack | `55 41` per packet, 2 s timeout | same; ack = delivery only, not acceptance | `01 5A 02` per block + commit checksum |
| Geometry | 128×128 fixed (hardware-verified; selector removed v3.4.0) | 128×128 proven on AK820 Pro FF67 boards | 128×128 |
| Commit packet | none | none described | `04 02` required |

Sources: vendor web-driver `Rt()`/`setTftUserAnimation` as documented
by wsclx/ak820pro-modder (`docs/PROTOCOL.md`, family A = FF68 control /
FF67 display, hardware-tested AK820 Pro fw 1.07) and
receiver1/io.tesseract; fromagge/ak820-screen `PROTOCOL.md` (recovered
vendor WebHID driver, hardware-tested AK820 Pro `0C45:800A` FF67);
Keymotion AA protocol docs (AK980-class, 240×135 geometry there —
packet/header format identical); igordev96/AJAZZ-AK820-Pro-Driver and
deddroid/ak820-rs for the legacy FF13 family (both explicitly a
different protocol; deddroid states FF67 firmwares are unsupported
there). Retail/manual sources for the V2 Pro say only "0.9-inch TFT,
custom GIF/image" — **no source states the V2 Pro panel resolution**,
so 128×128 remains an inference from sibling boards.

Known conflicts/uncertainties:

- **Delay units:** wsclx reads vendor `delay[i] * 5` as 5 ms units
  (byte = ms/5, max 1275 ms); fromagge/Keymotion say 2 ms units
  (byte = ms/2). wsclx flags this as unresolved pending a stopwatch
  test. It affects animation speed only, not a black still, so v1.3.1
  keeps 2 ms units.
- **Single-frame header:** with N=1 our header was `[01 00 FF…]`. AA
  semantics: byte 1 is the terminator. Legacy semantics: byte 1 is
  frame 0's duration, and 0 could mean "skip/blank". If V2 Pro
  firmware follows the legacy reading for stills, that alone explains
  a black page with perfect acks. v1.3.1 duplicates any single still
  into 2 identical frames (header `[02 delay 00 FF…]`, 17 packets at
  128×128) so frame 0 always has a non-zero duration under either
  reading. This is a workaround, **not proven** — no source documents
  still handling on this firmware.
- **Geometry:** if the panel is not 128×128, firmware may reject,
  crop, shear or blank the image despite acks (Keymotion notes FF67
  acks every packet regardless of contents). The calibration still
  (below) is how we find out.
- **Page/slot selection:** community tools note Fn+Delete toggles
  clock vs user-animation page on AK820 Pro, and a built-in-index
  command (0x51) exists in the vendor driver. We do not send 0x51;
  the author's black page was the GIF page itself, so page selection
  was not the failure that day.

## v1.3.1 changes

- Single stills duplicated to 2 identical frames (above), logged.
- Built-in **calibration still** (Screen tab): colour bars
  R G B W C M Y K across the top; TL red / TR green / BL blue /
  BR white quadrants; distinct corner blocks (TL small white,
  TR medium black, BL large yellow, BR cyan ring); white TL→BR
  diagonal; black centre cross. Asymmetric on both axes, so one
  upload + photo reveals geometry, cropping, flip/rotation and
  colour order. Preview in-app shows the intended pattern.
- Decode logging: file name/type/size, GIF signature, decode path
  (ImageDecoder vs single-frame fallback), frames in file vs used,
  source dimensions, GIF-native delays (now used for upload timing;
  UI delay is the fallback). 1-frame GIFs get an explicit note in the
  confirmation dialog.
- Near-black frame warning: if the first encoded frame is ≥99%
  near-black, the confirmation says so (transparent/dark source over
  black background would look black even if upload works).
- Explicit packet/ack logging: plan line (frames, geometry, packet
  count, header bytes, % near-black) and completion line
  (packets, acks, first ack bytes), stating ack ≠ visual verification.
- Unit tests pin exact bytes for a known 2-frame input (header,
  delay/terminator, packet header, RGB565-LE red/green/blue/white,
  zero tail padding), the duplication packet plan, and calibration
  pixels.

## What to test first (hardware)

1. Wired USB-C, Screen tab, tick the experimental checkbox, click
   **Upload calibration still…** at 128×128. Photograph/report the
   panel vs the in-app preview: bar order, quadrant/corner colours,
   cropping, orientation, or still black.
2. Only if calibration shows correctly, try a multi-frame GIF, then a
   1-frame GIF/still.
3. Paste the app log either way (plan + ack lines included).


## v1.4 screen-tab UX

Encoding bytes unchanged from v1.3.1 (re-verified against the AA/FF67
sources above; geometry still unproven until the calibration still
is hardware-tested). The tab now: drag-and-drop or click-to-pick,
decodes on select and shows an animated preview of the exact RGB565
frames at native delays, reports frame count / delays / 1-frame and
near-black warnings before upload, promotes the calibration still to
"Step 1", and reuses the previewed decode for the upload so what you
saw is what is sent. Experimental gate + wired-only unchanged.
