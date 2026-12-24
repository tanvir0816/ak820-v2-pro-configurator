'use strict';
/**
 * Aula F75 Max (0C45:800A) FF13 feature-report framing (v3.1.0).
 *
 * Pure framing only — no HID, no DOM. The F75 Max does NOT use the
 * AK820's AA/55 output-report protocol: configuration is 64-byte HID
 * feature reports on usage page 0xFF13, and the FF68 collection is
 * the screen channel (4096-byte output reports). A transaction is
 * 04 18 begin -> command -> data -> 04 02 apply -> 04 F0 finalize,
 * ~35 ms apart, each step read back for an ACK (reply byte 1 echoes
 * the command, byte 3 = 0x01). Data packets carry an AA 55 trailer.
 *
 * Sources (community reverse-engineering, see docs/aula-f75-max.md):
 * thibaultmiclo/aula-driver (probe = begin + finalize, ACK rule),
 * w33ble/aula-f75-max-control (FF13, packet layout, block ids),
 * mohin7/aula-f75max, VitalyArt/Aula-F75-Max-Driver.
 *
 * Probe ACK verified on Tanvir's unit 2026-12-24. v3.2.0 adds the
 * LIGHTING write only (experimental until he verifies it); other
 * write blocks (per-key 04 23, remap 04 11/04 27, settings 04 17,
 * macros 04 19/04 15, clock 04 28) remain constants with no builders.
 * Lighting frame (w33ble/aula-f75-max-control protocol.py lighting(),
 * from mohin7/aula-f75max + thibaultmiclo/aula-driver): begin 04 18
 * ACK, select 04 13 with byte8=01 ACK, 64B data [mode,R,G,B,0,0,0,0,
 * rainbow,brightness,speed,direction,0,0,AA,55,0...] (mode 0 = off,
 * colour fields zero), apply 04 02 ACK, finalize 04 F0. Modes 0-19:
 * off,static,singleon,singleoff,glittering,falling,colourful,breath,
 * spectrum,outward,scrolling,rolling,rotating,explode,launch,ripples,
 * flowing,pulsating,tilt,shuttle. Brightness/speed 1-5, direction 0-3.
 */
const __aulaFf13Exports = (() => {
  const VID = 0x0c45;
  const PID = 0x800a;
  const CMD_USAGE_PAGE = 0xff13;    // feature reports, interface 3
  const SCREEN_USAGE_PAGE = 0xff68; // screen output reports, wired only
  const REPORT_SIZE = 64;
  const STEP_DELAY_MS = 35;
  const TRAILER = [0xaa, 0x55];

  const CMD = Object.freeze({
    BEGIN: 0x18,
    APPLY: 0x02,
    FINALIZE: 0xf0,
    // Documented write blocks — no builders yet (read-only profile).
    LIGHTING: 0x13,
    PER_KEY: 0x23,
    LIVE: 0x20,
    REMAP_BASE: 0x11,
    REMAP_FN: 0x27,
    SETTINGS: 0x17,
    MACRO_BEGIN: 0x19,
    MACRO_DATA: 0x15,
    CLOCK: 0x28,
    SCREEN_BEGIN: 0x72,
  });

  /** 64-byte command packet: 04 <cmd>, optional {index: byte} fields. */
  function packet(cmd, fields) {
    if (!Number.isInteger(cmd) || cmd < 0 || cmd > 0xff)
      throw new RangeError('FF13 command must be a byte');
    const buf = new Uint8Array(REPORT_SIZE);
    buf[0] = 0x04;
    buf[1] = cmd;
    if (fields) {
      for (const [index, value] of Object.entries(fields)) {
        const i = Number(index);
        if (!Number.isInteger(i) || i < 2 || i >= REPORT_SIZE ||
            !Number.isInteger(value) || value < 0 || value > 0xff)
          throw new RangeError('FF13 field out of range: ' + index);
        buf[i] = value;
      }
    }
    return buf;
  }

  const LIGHTING_MODES = ['off','static','singleon','singleoff','glittering','falling','colourful','breath','spectrum','outward','scrolling','rolling','rotating','explode','launch','ripples','flowing','pulsating','tilt','shuttle'];
  function lightingData(o) {
    const mode=o.mode, rgb=o.rgb||[0,0,0];
    if(!Number.isInteger(mode)||!((mode>=0&&mode<=19)||mode===0x80)) throw new RangeError('mode 0-19');
    const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,Math.round(v||lo)));
    // Brightness 0 = Off (verified on unit 2026-12-24: brightness byte 0
    // alone does not turn the light off; mode 0 does). Caller keeps the
    // chosen mode in saved state so raising brightness restores it.
    const off = mode===0 || Number(o.brightness)===0;
    const buf=new Uint8Array(REPORT_SIZE); buf[0]=off?0:mode;
    if(!off){ buf[1]=rgb[0]&255; buf[2]=rgb[1]&255; buf[3]=rgb[2]&255;
      buf[8]=o.rainbow?1:0; buf[9]=clamp(o.brightness,1,5); buf[10]=clamp(o.speed,1,5); buf[11]=clamp(o.direction,0,3); }
    buf[14]=0xaa; buf[15]=0x55; return buf;
  }
  function lightingFrames(o){ return [
    {label:'begin 04 18',bytes:packet(CMD.BEGIN),expectAckFor:CMD.BEGIN},
    {label:'select lighting 04 13',bytes:packet(CMD.LIGHTING,{8:1}),expectAckFor:CMD.LIGHTING},
    {label:'lighting data',bytes:lightingData(o),expectAckFor:null},
    {label:'apply 04 02',bytes:packet(CMD.APPLY),expectAckFor:CMD.APPLY},
    {label:'finalize 04 F0',bytes:packet(CMD.FINALIZE),expectAckFor:null}]; }
  const beginPacket = () => packet(CMD.BEGIN);
  const finalizePacket = () => packet(CMD.FINALIZE);

  /** Documented probe (thibaultmiclo/aula-driver Keyboard.probe):
   * begin, ACK-check, finalize. Sends no configuration data. */
  function probeFrames() {
    return [
      { label: 'begin 04 18', bytes: beginPacket(), expectAckFor: CMD.BEGIN },
      { label: 'finalize 04 F0', bytes: finalizePacket(), expectAckFor: null },
    ];
  }

  /** ACK rule: reply byte 1 echoes the command, byte 3 = 0x01.
   * Accepts Uint8Array/ArrayBuffer/DataView; never throws. */
  function parseAck(reply, cmd) {
    try {
      let b = reply;
      if (b instanceof DataView) b = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
      else if (b instanceof ArrayBuffer) b = new Uint8Array(b);
      if (!b || typeof b.length !== 'number' || b.length < 4)
        return { ok: false, reason: 'short reply' };
      // Some stacks prefix a report-id byte; tolerate one leading 0x00
      // only when the shifted bytes still form a valid ACK.
      const off = (b[1] !== cmd && b.length >= 5 && b[2] === cmd) ? 1 : 0;
      if (b[off + 1] !== cmd)
        return { ok: false, reason: 'command echo mismatch' };
      if (b[off + 3] !== 0x01)
        return { ok: false, reason: 'ACK flag not set' };
      return { ok: true, reason: 'ACK' };
    } catch {
      return { ok: false, reason: 'unreadable reply' };
    }
  }


  // ---- v3.3.0 full F75 Max feature set (experimental, ACK-gated) ----
  // Formats: w33ble/aula-f75-max-control protocol.py/keymap.py/
  // settings.py/screen.py/layout.py (from mohin7/aula-f75max,
  // thibaultmiclo/aula-driver, VitalyArt/Aula-F75-Max-Driver;
  // remap slot = LED number, confirmed on F75 Max there).
  const TABLE_SIZE=0x240, MACRO_SLOTS=100, MACRO_BUFFER_MAX=0xe00;
  const LAYOUT=[
   [['esc','Esc',1],...Array.from({length:12},(_,i)=>['f'+(i+1),'F'+(i+1),i+2])],
   [['grave','`',19],...[...'1234567890'].map((c,i)=>[c,c,20+i]),['minus','-',30],['equal','=',31],['backspace','Bksp',103],['delete','Del',119]],
   [['tab','Tab',37],...[...'qwertyuiop'].map((c,i)=>[c,c.toUpperCase(),38+i]),['lbracket','[',48],['rbracket',']',49],['backslash','\\',67],['pgup','PgUp',118]],
   [['caps','Caps',55],...[...'asdfghjkl'].map((c,i)=>[c,c.toUpperCase(),56+i]),['semicolon',';',65],['quote',"'",66],['enter','Enter',85],['pgdn','PgDn',121]],
   [['lshift','Shift',73],...[...'zxcvbnm'].map((c,i)=>[c,c.toUpperCase(),74+i]),['comma',',',81],['period','.',82],['slash','/',83],['rshift','Shift',84],['up','↑',101],['end','End',120]],
   [['lctrl','Ctrl',91],['lwin','Win',92],['lalt','Alt',93],['space','Space',94],['ralt','Alt',95],['fn','Fn',96],['rctrl','Ctrl',98],['left','←',99],['down','↓',100],['right','→',102]]];

  const KEY_WIDTHS={tab:1.5,caps:1.75,lshift:2,rshift:1.75,enter:2.25,backspace:2,space:6.25,lctrl:1.25,lwin:1.25,lalt:1.25,ralt:1.25,fn:1.25,rctrl:1.25};
  const keyWidth=(name)=>KEY_WIDTHS[name]||1;
  // Geometry adapter so the SAME preset definitions (src/designs.js
  // PRESETS/buildPreset) compute on this board exactly as on the AK820:
  // id = canonical key name, cx/cy in key units, row/col indices.
  function layoutKeys(){ const keys=[];
    LAYOUT.forEach((row,r)=>{ let x=0;
      row.forEach(([name,label,led],col)=>{ const w=keyWidth(name);
        keys.push({id:name,name,label,led,row:r,col,width:w,kind:'key',
          x,y:r,cx:x+w/2,cy:r+0.5}); x+=w; }); });
    return keys; }
  // Preset geometry board: the F75 Max display + knob sit beside F12
  // (top row keys end at x=13; screen/knob occupy the top-right), and
  // the bottom row is wider (16.75u) than the main key area. Using the
  // full chassis width pushed heart/flag right and stretched them vs
  // the AK820. The alpha cluster sits at the same x positions as the
  // AK820, so presets anchor to the same 15.7u key-area width: heart
  // and flag disc land centred on the keys, same shape as Ajazz.
  const boardSize={width:15.7,height:LAYOUT.length,fullWidth:16.75,
    keyAreaWidth:15.7,screenBesideF12:true};
  // Bangladesh flag, same geometry as AK820 preset (src/designs.js):
  // green #006A4E, red #F42A41 disc centre at 45% width, radius height/3.
  function flagPaint(){ const paint={};
    const rows=LAYOUT.map(row=>{ let x=0; return row.map(([name,,led])=>{ const w=keyWidth(name);
      const k={name,led,cx:x+w/2}; x+=w; return k; }); });
    const width=boardSize.keyAreaWidth; // key area, not chassis (screen beside F12)
    const height=LAYOUT.length, cx=width*0.45, cy=height/2, r=height/3;
    rows.forEach((row,y)=>row.forEach(k=>{ paint[k.led]=
      Math.hypot(k.cx-cx,(y+0.5)-cy)<=r?[0xf4,0x2a,0x41]:[0x00,0x6a,0x4e]; }));
    return paint; }
  const LEDS={}; for(const row of LAYOUT) for(const [n,,led] of row) LEDS[n]=led;
  const KEY_USAGE={}; [...'abcdefghijklmnopqrstuvwxyz'].forEach((c,i)=>KEY_USAGE[c]=0x04+i);
  [...'1234567890'].forEach((c,i)=>KEY_USAGE[c]=0x1e+i);
  Object.assign(KEY_USAGE,{enter:0x28,esc:0x29,backspace:0x2a,tab:0x2b,space:0x2c,minus:0x2d,equal:0x2e,lbracket:0x2f,rbracket:0x30,backslash:0x31,semicolon:0x33,quote:0x34,grave:0x35,comma:0x36,period:0x37,slash:0x38,caps:0x39,print:0x46,scrolllock:0x47,pause:0x48,insert:0x49,home:0x4a,pgup:0x4b,delete:0x4c,end:0x4d,pgdn:0x4e,right:0x4f,left:0x50,down:0x51,up:0x52,numlock:0x53,menu:0x65,lctrl:0xe0,lshift:0xe1,lalt:0xe2,lwin:0xe3,rctrl:0xe4,rshift:0xe5,ralt:0xe6,rwin:0xe7});
  for(let n=1;n<=12;n++)KEY_USAGE['f'+n]=0x3a+n-1;
  for(let n=13;n<=24;n++)KEY_USAGE['f'+n]=0x68+n-13;
  const MEDIA={play:0xcd,stop:0xb7,prev:0xb6,next:0xb5,volup:0xe9,voldown:0xea,mute:0xe2,brightdown:0x70,brightup:0x6f};
  function actionSlot(a){ if(!a) return [0,0,0,0];
    if(a.kind==='disable') return [0x05,0x03,0,0];
    if(a.kind==='media'){ if(!(a.media in MEDIA)) throw new RangeError('media'); return [0x03,MEDIA[a.media],0,0]; }
    if(a.kind==='macro'){ if(!Number.isInteger(a.macro)||a.macro<0||a.macro>=100) throw new RangeError('macro slot');
      return [0x06,a.macro,{once:0,times:1,toggle:2,hold:3}[a.mode||'once']??(()=>{throw new RangeError('macro mode')})(),Math.max(1,Math.min(255,a.count||1))]; }
    const u=KEY_USAGE[a.key]; if(u===undefined) throw new RangeError('key '+a.key);
    const mods=(a.mods||[]).reduce((s,m)=>s+({ctrl:1,shift:2,alt:4,win:8}[m]||0),0);
    return u>=0xe0?[0x02,mods|(1<<(u-0xe0)),0,0]:[0x02,mods,u,0]; }
  function layerTable(layer){ const t=new Uint8Array(TABLE_SIZE);
    for(const [name,a] of Object.entries(layer||{})){ const led=LEDS[name]; if(led===undefined) throw new RangeError('unknown key '+name);
      t.set(actionSlot(a),led*4); }
    t[TABLE_SIZE-2]=0xaa;t[TABLE_SIZE-1]=0x55; return t; }
  function colorTable(colors){ const t=new Uint8Array(TABLE_SIZE);
    for(const [led,rgb] of Object.entries(colors||{})){ const i=Number(led);
      if(!Number.isInteger(i)||i<0||i>=144) throw new RangeError('led');
      t.set([i,rgb[0]&255,rgb[1]&255,rgb[2]&255],i*4); }
    t[TABLE_SIZE-2]=0xaa;t[TABLE_SIZE-1]=0x55; return t; }
  // VitalyArt F75MaxLighting.persistentTable: a record for EVERY LED
  // (index byte even when black), incl. Fn 96, the unlabelled 97 and
  // RCtrl 98. Wired path keeps colorTable above (hardware-verified);
  // the dongle per-key candidate uses this exact table.
  function colorTablePersistent(colors){ const t=new Uint8Array(TABLE_SIZE);
    const leds=new Set([...Object.values(LEDS),97]);
    for(const led of leds){ const rgb=(colors||{})[led]||[0,0,0];
      t.set([led,rgb[0]&255,rgb[1]&255,rgb[2]&255],led*4); }
    t[TABLE_SIZE-2]=0xaa;t[TABLE_SIZE-1]=0x55; return t; }
  function tableFrames(block,table,label){ const f=[
      {label:'begin 04 18',bytes:packet(CMD.BEGIN),expectAckFor:CMD.BEGIN},
      {label:'select '+label,bytes:packet(block,{8:TABLE_SIZE/REPORT_SIZE}),expectAckFor:block}];
    for(let o=0;o<TABLE_SIZE;o+=REPORT_SIZE) f.push({label:label+' page '+(o/REPORT_SIZE+1)+'/9',bytes:table.slice(o,o+REPORT_SIZE),expectAckFor:null});
    f.push({label:'read last page',bytes:null,expectAckFor:null,readOnly:true});
    f.push({label:'apply 04 02',bytes:packet(CMD.APPLY),expectAckFor:CMD.APPLY});
    f.push({label:'finalize 04 F0',bytes:packet(CMD.FINALIZE),expectAckFor:null,readAfter:true});
    return f; }
  function perKeyFrames(colors,brightness){ return [
      ...lightingFrames({mode:0x80,rgb:[0,0,0],brightness:Math.max(1,Math.min(5,brightness||5)),speed:0,direction:0,rainbow:false}),
      ...tableFrames(CMD.PER_KEY,colorTable(colors),'per-key 04 23')]; }
  // Used macro-library bytes only (400B descriptors + records, no
  // padding/trailer): the dongle macro framing pads + AA55 itself
  // (VitalyArt F75MaxMacros.wirelessReports). Wired macroBuffer adds
  // the 64B-page padding + AA55 exactly as before.
  function macroLibraryBytes(macros){ macros=macros||[];
    const total=macros.length+macros.reduce((s,m)=>s+(m.events||[]).length,0);
    if(total*8>2700) throw new RangeError('macros too large for keyboard memory');
    const buf=new Uint8Array(MACRO_BUFFER_MAX); let offset=MACRO_SLOTS*4;
    macros.forEach((m,i)=>{ const ev=m.events||[];
      if(!ev.length){ buf.set([255,255,255,255],i*4); return; }
      const rec=[]; for(const e of ev){ const u=KEY_USAGE[e.key]; if(u===undefined) throw new RangeError('macro key '+e.key);
        const d=Math.max(10,Math.min(0xffff,e.delay||10));
        rec.push(0,0,u,e.down?0xb0:0x30,d&255,d>>8,0,0x50); }
      buf[i*4]=offset&255;buf[i*4+1]=offset>>8;
      buf[offset]=(rec.length/4)&255;buf[offset+1]=(rec.length/4)>>8;
      buf.set(rec,offset+8); offset+=8+rec.length; });
    if(offset>MACRO_BUFFER_MAX) throw new RangeError('macros too large');
    return buf.slice(0,offset); }
  function macroBuffer(macros){ const used=macroLibraryBytes(macros);
    const size=(Math.floor(used.length/REPORT_SIZE)+(used.length%REPORT_SIZE===0?1:2))*REPORT_SIZE;
    if(size>MACRO_BUFFER_MAX) throw new RangeError('macros too large');
    const buf=new Uint8Array(size); buf.set(used);
    buf[size-2]=0xaa;buf[size-1]=0x55; return buf; }
  function keymapFrames(macros,base,fn){ const mb=macroBuffer(macros); const f=[
      {label:'macro begin 04 19',bytes:packet(CMD.MACRO_BEGIN),expectAckFor:CMD.MACRO_BEGIN},
      {label:'macro select 04 15',bytes:packet(CMD.MACRO_DATA,{8:mb.length/REPORT_SIZE}),expectAckFor:CMD.MACRO_DATA}];
    for(let o=0;o<mb.length;o+=REPORT_SIZE) f.push({label:'macro page '+(o/REPORT_SIZE+1),bytes:mb.slice(o,o+REPORT_SIZE),expectAckFor:null});
    f.push({label:'read macro tail',bytes:null,expectAckFor:null,readOnly:true});
    f.push({label:'apply macros 04 02',bytes:packet(CMD.APPLY),expectAckFor:CMD.APPLY});
    return [...f,...tableFrames(CMD.REMAP_BASE,layerTable(base),'remap base 04 11'),
                 ...tableFrames(CMD.REMAP_FN,layerTable(fn),'remap Fn 04 27')]; }
  const SLEEP_MINUTES=[0,1,5,30];
  function settingsData(s){ const idx=SLEEP_MINUTES.indexOf(s.sleep); if(idx<0) throw new RangeError('sleep');
    const r=new Uint8Array(REPORT_SIZE); r[1]=1;
    r[2]=s.disableWin?1:0;r[3]=s.disableAltF4?1:0;r[4]=s.disableAltTab?1:0;r[5]=s.fnSwitch?1:0;
    r[6]=idx; r[8]=Math.max(1,Math.min(5,s.response||2)); r[62]=0xaa;r[63]=0x55; return r; }
  function settingsFrames(s){ return [
    {label:'begin 04 18',bytes:packet(CMD.BEGIN),expectAckFor:CMD.BEGIN},
    {label:'select settings 04 17',bytes:packet(CMD.SETTINGS,{2:1,8:1}),expectAckFor:CMD.SETTINGS},
    {label:'settings data',bytes:settingsData(s),expectAckFor:null,readAfter:true},
    {label:'apply 04 02',bytes:packet(CMD.APPLY),expectAckFor:CMD.APPLY},
    {label:'finalize 04 F0',bytes:packet(CMD.FINALIZE),expectAckFor:null,readAfter:true}]; }
  // Chrispsz/f75-max-web-driver game-mode report 0x07 (dongle format,
  // wired fallback = same report padded to 64B on FF13): [12]=game
  // [13]=disableAltTab [14]=disableAltF4 [15]=disableWin, AA55 at
  // 17-18, sum8 checksum at 31. CLOSED 2026-12-25: probe A (0x17
  // settings, identical in w33ble/mohin7/thibaultmiclo) and probe
  // B (this 0x07 report) both ACK but neither locks Win on Tanvir's
  // unit; Fn+Win does. Firmware limitation — no F75 lock UI.
  function gameModeData(s){ const r=new Uint8Array(REPORT_SIZE);
    r[0]=0x07;r[1]=0x10;r[4]=1;r[5]=1;r[6]=1;r[7]=1;
    r[8]=s.fnSwitch?1:0; r[9]=SLEEP_MINUTES.indexOf(s.sleep);
    r[11]=Math.max(1,Math.min(5,s.response||2));
    r[12]=s.game?1:0;r[13]=s.disableAltTab?1:0;r[14]=s.disableAltF4?1:0;r[15]=s.disableWin?1:0;
    r[17]=0xaa;r[18]=0x55; let sum=0; for(let i=0;i<31;i++) sum=(sum+r[i])&255; r[31]=sum; return r; }
  function gameModeFrames(s){ return [
    {label:'game-mode report 0x07 (padded)',bytes:gameModeData(s),expectAckFor:null,readAfter:true}]; }
  function settingsFramesNoFinalize(s){ return settingsFrames(s).slice(0,4); }
  function clockData(now){ const d=new Uint8Array(REPORT_SIZE); d.set([0,1,0x5a],0);
    d.set([now.getFullYear()-2000,now.getMonth()+1,now.getDate(),now.getHours(),now.getMinutes(),now.getSeconds()],3);
    d[10]=now.getDay(); d[62]=0xaa;d[63]=0x55; return d; }
  function clockFrames(now){ return [
    {label:'begin 04 18',bytes:packet(CMD.BEGIN),expectAckFor:CMD.BEGIN},
    {label:'select clock 04 28',bytes:packet(CMD.CLOCK,{8:1}),expectAckFor:CMD.CLOCK},
    {label:'clock data',bytes:clockData(now||new Date()),expectAckFor:null,readAfter:true},
    {label:'apply 04 02',bytes:packet(CMD.APPLY),expectAckFor:CMD.APPLY}]; }
  // Screen: header 256B [count, delay/2...] + RGB565-LE frames, padded
  // to 4096B chunks; begin 04 72 slot1 chunks LE on FF13, chunks as
  // output reports on FF68, then apply 04 02 (w33ble protocol.py).
  function screenStream(frames){ if(!frames.length||frames.length>255) throw new RangeError('frames 1-255');
    const header=new Uint8Array(256); header[0]=frames.length;
    frames.forEach((f,i)=>{ header[1+i]=Math.round(Math.max(30,Math.min(500,f.delay||100))/2); });
    const chunks=Math.ceil((256+frames.length*128*128*2)/4096);
    const stream=new Uint8Array(chunks*4096); stream.set(header,0);
    frames.forEach((f,i)=>stream.set(f.rgb565,256+i*128*128*2));
    return {stream,chunks}; }
  function screenBeginFrames(chunks){ return [
    {label:'begin 04 18',bytes:packet(CMD.BEGIN),expectAckFor:CMD.BEGIN},
    {label:'screen begin 04 72',bytes:packet(CMD.SCREEN_BEGIN,{2:1,8:chunks&255,9:chunks>>8}),expectAckFor:CMD.SCREEN_BEGIN}]; }

  return {
    VID, PID, CMD_USAGE_PAGE, SCREEN_USAGE_PAGE, REPORT_SIZE,
    STEP_DELAY_MS, TRAILER, CMD,
    packet, beginPacket, finalizePacket, probeFrames, parseAck, LIGHTING_MODES, lightingData, lightingFrames,
    TABLE_SIZE, MACRO_SLOTS, LAYOUT, LEDS, KEY_WIDTHS, keyWidth, layoutKeys, boardSize, flagPaint, KEY_USAGE, MEDIA, SLEEP_MINUTES,
    actionSlot, layerTable, colorTable, colorTablePersistent, tableFrames, perKeyFrames,
    macroBuffer, macroLibraryBytes, keymapFrames, settingsData, settingsFrames, settingsFramesNoFinalize, gameModeData, gameModeFrames,
    clockData, clockFrames, screenStream, screenBeginFrames,
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = __aulaFf13Exports;
if (typeof window !== 'undefined') window.AulaFF13 = __aulaFf13Exports;
