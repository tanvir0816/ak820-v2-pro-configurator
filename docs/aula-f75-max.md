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

## Dongle (05AC:024F) — lighting verified v3.6.0
Tanvir unit discovery 2026-12-25: "2.4G Dongle" 05AC:024F, FF60:0061.
Same SONiX dongle family as AK820 MAX/AULA F108 Pro (kernel note:
F75 Max dongle hardware/firmware same as AK820 Pro dongle, different
IDs). FF60 = 32-byte status reports: read-only query [20 01 00...sum]
(sum of first 31 bytes at byte 31), reply [20 01 00 battery%]
(Wireless-Device-Battery-Monitor sonix.cpp). FF59:0061 = 64-byte
receiver channel (Chrispsz f75-max-web-driver FF59/FF60; native
lighting/settings wireless per shadowhunterx222 studio, per-key/
remap/macros USB-C only). v3.5.0: dongle auto-detected, Developer
mode FF60 probe (read-only), lighting Apply over FF59 experimental
and gated behind probe OK; all other writes USB-C only. Unverified
on Tanvir unit until probe + lighting test.

v3.5.1 probe v2 (Tanvir unit no-reply to single FF60 send
2026-12-25): FF60 32B x3 retries + FF59 64B padded variants,
2.5s each, full input logging. Chrispsz receiver is a different
ID variant (3554:F790); Tanvir dongle 05AC:024F matches SONiX
FF60 family (AK820 MAX/F108 Pro tested in sonix.cpp).

v3.5.1 hardware result (2026-12-25): FF60 status probe OK
(variant ff60-32, battery 79%), but lighting Apply — wired 04 13
frames sent as output reports over FF59 — produced no change.
Receiver lighting is a different documented frame family:
32-byte output reports, commit [0F 00...sum8@31], 50 ms, LED
[05 10 00 mode R G B 0 0 0 0 colorful brightness speed direction
0 0 AA 55 0...sum8@31], mode 0 = off. Sources byte-identical:
Chrispsz/f75-max-web-driver protocol.ts (rgbCommitReport/
rgbLEDReport, route matrix FF60 raw -> FF59 raw/padded-64) and
VitalyArt/Aula-F75-Max-Driver WirelessAulaDevice.swift
(sendRawReport on FF60, 50 ms gap). donglover69/sonix-keyboard-
studio (AK980 V2/F108 Pro, same 05AC:024F dongle) confirms FF60
32B + sum8@31 framing but implements only battery/clock over
dongle (config USB-only), so it does not document F75 lighting.
shadowhunterx222 studio: native modes over receiver, per-key/
remap/macros USB-C only. v3.6.0: Developer-mode dongle lighting
probe sends variants with distinct static colours — A FF60-32
RED (documented), B FF59-64 padded GREEN, C FF59-32 raw BLUE,
D FF60-32 sequence twice MAGENTA (link-wake retry) — logging
every frame/input; Tanvir confirms which visibly worked, and
normal dongle Apply stays disabled until a variant is verified
this session, then uses that exact variant. Unverified until
he runs it.


v3.6.0 hardware result (2026-12-25): variant A
`ff60-32-commit-led` VERIFIED on Tanvir unit — static RED first,
then normal effect change over dongle worked. Dongle lighting is
a verified feature; Apply enabled on connect without probe
(dev probes kept). Sidebar battery % from FF60 status on connect.
Per-key/remap/macros/screen/system remain USB-C only.

## v3.7.0 dongle per-key + remap (experimental, probe-gated)
VitalyArt/Aula-F75-Max-Driver (AulaCore.swift AulaWirelessReports,
Keymap.swift wirelessReports, KeyboardMacro.swift wirelessReports;
README: receiver supports per-key RGB, remap, macros; tests pin
framing) documents: chunk [cmd,len,index,28B data,sum8@31] on FF60
32B; per-key = LED report mode 0x80 (05 10 00 80, brightness@12,
speed 0, AA55@17) + cmd 0x14 chunks of the 576B persistent table
(record for every LED incl. 96/97/98; 21 chunks, last len 16);
keymap base cmd 0x10 / Fn cmd 0x12, same 576B tables as wired
04 11/04 27; macros cmd 0x09, padded payload AA55 at padded end,
final header len = original remainder. writeConfirmed: wake
battery query 20 01 (wait [20 01 00], ignored), each report resent
up to 4x until input echoes first 3 bytes (300 ms), 35 ms after.
Chrispsz/f75-max-web-driver protocol.ts: receiver only 0F/05/07/20,
no per-key/keymap (Keys = tester). shadowhunterx222 studio claims
per-key/remap/macros USB-C only — verified as that app's stated
limitation, contradicted by VitalyArt. w33ble: wired only, no
receiver support. donglover69/sonix-keyboard-studio (AK980/F108
Pro same dongle): FF60 reply echoes first 3 bytes, 28B chunks,
config USB-only in their app. Implemented exactly as documented;
Developer-mode probes gate normal Apply: WASD-red visual confirm
(per-key), Caps->Ctrl functional confirm + automatic restore of
saved base layer (remap). Unverified on Tanvir unit until probes.

## v3.8.0 dongle per-key + remap verified; macros experimental probe
Hardware result (2026-12-25): Tanvir confirmed BOTH v3.7.0 probes
on his unit — WASD red (per-key 0x14) and Caps acted as Ctrl
(remap 0x10, auto-restored). Per-key + remap moved to dongle
transport verifiedFeatures; normal Apply enabled on connect with
no probe (same pattern as dongle lighting v3.6.0). Dev probes kept
as re-checks. Macros cmd 0x09 frame exists (VitalyArt
wirelessReports, implemented v3.7.0) but is not yet verified:
v3.8.0 adds a Developer-mode macro probe — Caps-tap test macro in
first empty slot bound to End, functional confirm (End toggles
Caps Lock light), automatic restore of saved macro library + base
layer; only a Yes unlocks dongle macro writes this session.
Remap-only dongle writes send keymap layers only (macro library
no longer rides along unverified). Screen/system/clock USB-C only.
