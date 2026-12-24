# Aula F75 Max — profile #2 (auto-detected, verified)

Auto-detected by VID/PID `0C45:800A` — no manual keyboard selection.
Tanvir's unit discovery (2026-12-24): product "AULA F75Max", FF68
usage 0061 collection seen; AK820 AA reads got no reply because this
keyboard's command channel is different.

## Protocol (community-documented)
- Command: 64-byte HID **feature reports on usage page 0xFF13**
  (interface 3). Transaction `04 18` begin → command → data →
  `04 02` apply → `04 F0` finalize, ~35 ms apart, ACK = reply
  byte 1 echoes command and byte 3 = `01`. Data trailer `AA 55`.
- Screen: 128×128 via **FF68**, 4096-byte output chunks (wired only).
- Documented blocks (not enabled yet): lighting `04 13`, per-key
  `04 23`, live `04 20`, remap base/Fn `04 11`/`04 27` (576-byte
  table, 4 bytes/key), settings `04 17`, macros `04 19`+`04 15`
  (up to 100), clock `04 28`, screen begin `04 72`.
- The keyboard cannot report its current config back, so writes
  will need app-side saved state once enabled.

Sources: thibaultmiclo/aula-driver (EA75MAX, same 0c45:800a;
probe = begin + finalize), w33ble/aula-f75-max-control,
mohin7/aula-f75max, VitalyArt/Aula-F75-Max-Driver.

## v3.1.0 scope
Profile matches automatically; all write features off; remap locked
(slot map unverified, 75% layout is a placeholder). Developer mode →
Device & log → "Aula F75 Max FF13 probe" sends only the documented
begin/finalize and logs the ACK. Next step after a probe OK on
Tanvir's unit: enable lighting first, hardware-verify, then per-key,
screen, remap, macros — one feature at a time.

## v3.2.0 lighting (experimental)
Probe ACK verified on Tanvir's unit 2026-12-24 (begin 04 18, ACK
04 18 00 01, finalize 04 F0). Lighting write enabled, experimental
until verified on his unit; all other features stay gated.
Frame from w33ble/aula-f75-max-control protocol.py `lighting()`
(sources: mohin7/aula-f75max, thibaultmiclo/aula-driver,
VitalyArt/Aula-F75-Max-Driver): begin 04 18 ACK → select 04 13
byte8=01 ACK → 64B data [mode,R,G,B,0,0,0,0,rainbow,brightness,
speed,direction,0,0,AA,55,0...] → apply 04 02 ACK → finalize 04 F0,
35ms steps. Modes 0-19 (off, static, singleon, singleoff, glittering,
falling, colourful, breath, spectrum, outward, scrolling, rolling,
rotating, explode, launch, ripples, flowing, pulsating, tilt,
shuttle); brightness/speed 1-5, direction 0-3. Keyboard cannot
report current lighting, so last applied state is saved in
localStorage `f75.lighting`.

## v3.3.0 full feature set (experimental)
Brightness 0 sends mode-0 off frame (brightness byte 0 alone did not
turn light off on Tanvir's unit, 2026-12-24); chosen effect kept in
saved state. Per-key: custom mode 0x80 lighting then 04 23 table
(144 slots x [led,R,G,B], 9 pages). Remap: 04 11/04 27 tables, slot =
LED number (layout.py light_index; rctrl confirmed there), action
slots key 02/mods/usage, media 03, macro 06, disable 05 03; Fn
reserved. Macros: 04 19 + 04 15, 100 offset slots, records
[0,0,usage,B0/30,delayLE,0,50], budget (macros+events)*8<=2700.
Settings 04 17 fields {2:1,8:1}, data [00 01 win altF4 altTab fn
sleepIdx 0 response ... AA55], sleep index of [0,1,5,30] min.
Clock 04 28 data [00 01 5A yy mo dd hh mm ss 0 weekday(Sun=0) ...].
Screen: 04 72 {2:1,8:chunksLE} then 4096B FF68 output chunks of
256B header [frames, delay/2...] + RGB565-LE, max 255 frames, apply
04 02. All formats w33ble/aula-f75-max-control protocol.py/keymap.py/
settings.py/screen.py/layout.py. AK820 brightness 0-6 documented
range kept unchanged (no evidence 0 fails there).

## v3.3.4
Verified 2026-12-25: remap, per-key, macros, clock, GIF (lighting earlier). Win lock did not take in v3.3.3 despite documented settings bytes [00 01 win...]; settings transaction lacked finalize vs general begin→command→data→apply→finalize documented by thibaultmiclo. v3.3.4 adds data echo read + finalize 04 F0 + echo read, logs frames. System stays experimental until Win lock verified.

## v3.3.5 Win lock investigation
Settings frame byte-identical across w33ble settings.py, mohin7
AulaWiredProtocol.settings (hardware-verified there), thibaultmiclo
function_packet/set_function: select 04 17 {2:1,8:1}, data
[00 01 win altF4 altTab fn sleepIdx 0 response ... AA55@62],
NO finalize in any source. Tanvir unit: ACK OK both with (v3.3.4)
and without (v3.3.3) finalize, Win key still works; Fn+Win locks.
Chrispsz/f75-max-web-driver documents a separate game-mode report
0x07 (dongle; wired fallback padded 64B on FF13): [12]=game
[13]=disableAltTab [14]=disableAltF4 [15]=disableWin, AA55@17,
sum8@31. v3.3.5 dev-mode probes: A = source-exact no-finalize,
B = game-mode 0x07. UI notes Fn+Win shortcut.

## v3.3.6 Win lock closed — firmware limitation
Probe A (source-exact 0x17 settings, no finalize) and probe B
(game-mode 0x07 report) were both run on Tanvir's unit 2026-12-25:
**neither locks the Win key**, though frames ACK. Fn+Win hardware
toggle locks correctly. Conclusion, like the AK820 light bar: this
firmware does not implement host Win/Alt lock control on this unit.
v3.3.6 removes the Win/Alt+F4/Alt+Tab lock controls and both probe
buttons for the F75 Max (AK820 lock controls unchanged), shows
"Win lock: Fn+Win on keyboard", always sends lock bytes 0 in the
0x17 settings block, and marks system verified for sleep/response/
Fn switch. Do not retry host lock writes.
