'use strict';
/**
 * Aula F75 Max 2.4G dongle (05AC:024F "2.4G Dongle", Tanvir unit
 * discovery 2026-12-25): FF60:0061 32-byte output/input reports.
 * Documented status/battery query (SONiX dongle family, tested on
 * AK820 MAX / AULA F108 Pro same dongle): request [20 01 00...sum],
 * sum = byte-sum of first 31 bytes at byte 31; reply [20 01 00 level...]
 * level = battery %. Read-only. Sources: Wireless-Device-Battery-
 * Monitor sonix.cpp, donglover69/sonix-keyboard-studio.
 * FF59:0061 is the receiver 64-byte channel. Receiver lighting is
 * NOT the wired 04 13 transaction (sent over FF59 in v3.5.1, no
 * change on Tanvir unit 2026-12-25 despite FF60 status probe OK,
 * battery 79%). Documented receiver lighting (Chrispsz/f75-max-
 * web-driver protocol.ts rgbCommitReport/rgbLEDReport, ported from
 * VitalyArt/Aula-F75-Max-Driver WirelessAulaDevice.swift, both
 * byte-identical): 32-byte output reports on FF60 — commit
 * [0F 00...sum8@31], 50 ms, LED [05 10 00 mode R G B 0 0 0 0
 * colorful brightness speed direction 0 0 AA 55 0...sum8@31];
 * mode 0 = off (only mode byte matters). Chrispsz route matrix
 * also tries FF59 raw 32B and FF59 padded-to-64B (checksum stays
 * @31) when FF60 route is unvalidated. shadowhunterx222 studio
 * likewise: native modes over receiver, per-key/remap/macros
 * USB-C only. donglover69 sonix-keyboard-studio (AK980/F108 Pro,
 * same 05AC:024F dongle) documents FF60 32B + sum8@31 but only
 * battery/clock over dongle, config over USB — so F75 receiver
 * lighting frames rest on Chrispsz/VitalyArt. EXPERIMENTAL here:
 * VERIFIED on Tanvir unit 2026-12-25: variant A
 * ff60-32-commit-led (RED first, then effect change worked);
 * normal dongle Apply uses it permanently, no probe needed.
 * Receiver table writes below (per-key 0x14, keymap 0x10/0x12)
 * likewise VERIFIED 2026-12-25 (WASD-red + Caps->Ctrl probes);
 * macros 0x09 documented, still experimental/probe-gated.
 */
const __aulaDongleExports = (() => {
  const VID=0x05ac, PID=0x024f, STATUS_USAGE_PAGE=0xff60, CMD_USAGE_PAGE=0xff59, USAGE=0x0061, REPORT_SIZE=32;
  function statusRequest(){ const b=new Uint8Array(REPORT_SIZE); b[0]=0x20; b[1]=0x01;
    let s=0; for(let i=0;i<31;i++) s=(s+b[i])&255; b[31]=s; return b; }
  function parseStatus(reply){ try{ let b=reply;
    if(b instanceof DataView) b=new Uint8Array(b.buffer,b.byteOffset,b.byteLength);
    else if(b instanceof ArrayBuffer) b=new Uint8Array(b);
    if(!b||b.length<4) return {ok:false,reason:'short reply'};
    if(b[0]!==0x20||b[1]!==0x01||b[2]!==0x00) return {ok:false,reason:'echo mismatch'};
    const level=b[3]; return {ok:true,battery:(level>=1&&level<=100)?level:null,rawLevel:level};
  }catch{ return {ok:false,reason:'unreadable reply'}; } }
  function statusRequest64(checksumAt63){ const b=new Uint8Array(64); b[0]=0x20; b[1]=0x01;
    if(checksumAt63){ let s=0; for(let i=0;i<63;i++) s=(s+b[i])&255; b[63]=s; }
    else b[31]=0x21; return b; }
  // Probe variants (v3.5.1, after Tanvir unit no-reply 2026-12-25):
  // documented FF60 32B first (sonix.cpp: first request can go
  // unanswered while 2.4G link wakes -> retry), then FF59 64B padded
  // status (Chrispsz receiver channel), checksum at 31 then 63.
  // No feature-report variant: collections expose no feature reports
  // and no source documents one for this query.
  const PROBE_VARIANTS=[
    {id:'ff60-32',channel:'ff60',label:'FF60 32B status 20 01 (documented)',build:()=>statusRequest()},
    {id:'ff60-32-retry',channel:'ff60',label:'FF60 32B status retry (link wake)',build:()=>statusRequest()},
    {id:'ff60-32-retry2',channel:'ff60',label:'FF60 32B status retry 2',build:()=>statusRequest()},
    {id:'ff59-64-sum31',channel:'ff59',label:'FF59 64B padded status, checksum@31',build:()=>statusRequest64(false)},
    {id:'ff59-64-sum63',channel:'ff59',label:'FF59 64B padded status, checksum@63',build:()=>statusRequest64(true)},
  ];
  function sum8(b,idx){ b[idx]=0; let s=0; for(const x of b) s=(s+x)&255; b[idx]=s; return b; }
  function rgbCommitReport(){ const r=new Uint8Array(REPORT_SIZE); r[0]=0x0f; return sum8(r,31); }
  function rgbLedReport(o){ o=o||{}; const rgb=o.rgb||[0,0,0];
    const off=!o.mode||Number(o.brightness)===0;
    const r=new Uint8Array(REPORT_SIZE); r[0]=0x05; r[1]=0x10; r[3]=off?0:(o.mode&255);
    if(!off){ r[4]=rgb[0]&255; r[5]=rgb[1]&255; r[6]=rgb[2]&255;
      r[11]=o.rainbow?1:0;
      r[12]=Math.max(1,Math.min(5,Math.round(o.brightness||5)));
      r[13]=Math.max(1,Math.min(5,Math.round(o.speed||3)));
      r[14]=Math.max(0,Math.min(3,Math.round(o.direction||0))); }
    r[17]=0xaa; r[18]=0x55; return sum8(r,31); }
  const pad64=(b)=>{ const r=new Uint8Array(64); r.set(b); return r; };
  // Lighting variants (v3.6.0 dev probe). Each sends commit -> 50ms
  // -> LED on its channel; probe uses a distinct static colour per
  // variant so Tanvir can say which one visibly worked.
  const LIGHTING_VARIANTS=[
    {id:'ff60-32-commit-led',channel:'ff60',colorName:'RED',rgb:[255,0,0],
     label:'FF60 32B commit 0F + LED 05 (documented Chrispsz/VitalyArt)',
     frames:(o)=>[{label:'rgb commit 0F',bytes:rgbCommitReport(),delayAfter:50},
                  {label:'rgb LED 05',bytes:rgbLedReport(o),delayAfter:0}]},
    {id:'ff59-64-commit-led',channel:'ff59',colorName:'GREEN',rgb:[0,255,0],
     label:'FF59 64B padded commit 0F + LED 05, checksum@31 (Chrispsz route)',
     frames:(o)=>[{label:'rgb commit 0F (64B)',bytes:pad64(rgbCommitReport()),delayAfter:50},
                  {label:'rgb LED 05 (64B)',bytes:pad64(rgbLedReport(o)),delayAfter:0}]},
    {id:'ff59-32-commit-led',channel:'ff59',colorName:'BLUE',rgb:[0,0,255],
     label:'FF59 raw 32B commit 0F + LED 05 (Chrispsz route candidate)',
     frames:(o)=>[{label:'rgb commit 0F',bytes:rgbCommitReport(),delayAfter:50},
                  {label:'rgb LED 05',bytes:rgbLedReport(o),delayAfter:0}]},
    {id:'ff60-32-commit-led-retry',channel:'ff60',colorName:'MAGENTA',rgb:[255,0,255],
     label:'FF60 32B commit+LED sent twice (link-wake retry)',
     frames:(o)=>[{label:'rgb commit 0F #1',bytes:rgbCommitReport(),delayAfter:50},
                  {label:'rgb LED 05 #1',bytes:rgbLedReport(o),delayAfter:300},
                  {label:'rgb commit 0F #2',bytes:rgbCommitReport(),delayAfter:50},
                  {label:'rgb LED 05 #2',bytes:rgbLedReport(o),delayAfter:0}]},
  ];
  const VERIFIED_LIGHTING_VARIANT='ff60-32-commit-led'; // hardware-verified 2026-12-25
  function lightingVariant(id){ return LIGHTING_VARIANTS.find(v=>v.id===id)||null; }
  // ---- v3.7.0 receiver table writes (VitalyArt AulaWirelessReports) ----
  const TABLE_CHUNK=28, ACK_TIMEOUT_MS=300, ACK_ATTEMPTS=4, CONFIRM_DELAY_MS=35;
  const CMD_PER_KEY=0x14, CMD_KEYMAP_BASE=0x10, CMD_KEYMAP_FN=0x12, CMD_MACROS=0x09;
  function chunkReport(cmd,index,data,len){
    if(!Number.isInteger(cmd)||cmd<0||cmd>255) throw new RangeError('chunk cmd');
    if(!Number.isInteger(index)||index<0||index>255) throw new RangeError('chunk index');
    if(!data||data.length>TABLE_CHUNK) throw new RangeError('chunk data >28B');
    const n=len===undefined?data.length:len;
    if(!Number.isInteger(n)||n<0||n>TABLE_CHUNK) throw new RangeError('chunk len');
    const r=new Uint8Array(REPORT_SIZE); r[0]=cmd; r[1]=n; r[2]=index;
    r.set(data,3); return sum8(r,31); }
  function tableReports(cmd,bytes,label){
    if(!bytes||!bytes.length) throw new RangeError('table empty');
    const out=[];
    for(let o=0,i=0;o<bytes.length;o+=TABLE_CHUNK,i++){
      const chunk=bytes.slice(o,o+TABLE_CHUNK);
      out.push({label:(label||('cmd '+cmd.toString(16)))+' chunk '+(i+1),
        bytes:chunkReport(cmd,i,chunk),header:[cmd,chunk.length,i]}); }
    return out; }
  // LED report mode 0x80 = per-key (VitalyArt perKeyModeReport:
  // rgbLEDReport mode 0x80, speed 0 — NOT clamped to 1).
  function perKeyModeReport(brightness){
    const r=new Uint8Array(REPORT_SIZE); r[0]=0x05; r[1]=0x10; r[3]=0x80;
    r[12]=Math.max(1,Math.min(5,Math.round(brightness||5)));
    r[17]=0xaa; r[18]=0x55; return sum8(r,31); }
  function perKeyReports(table,brightness){
    if(!table||table.length!==576) throw new RangeError('per-key table 576B');
    const mode=perKeyModeReport(brightness);
    return [{label:'per-key mode 05 10 mode 80',bytes:mode,header:[0x05,0x10,0]},
      ...tableReports(CMD_PER_KEY,table,'per-key 0x14')]; }
  function keymapLayerReports(layer,table){
    if(layer!=='base'&&layer!=='fn') throw new RangeError('layer');
    if(!table||table.length!==576) throw new RangeError('keymap table 576B');
    return tableReports(layer==='base'?CMD_KEYMAP_BASE:CMD_KEYMAP_FN,table,
      'keymap '+layer+' 0x'+(layer==='base'?'10':'12')); }
  // VitalyArt F75MaxMacros.wirelessReports: pad used library so the
  // final report is a full 28B chunk carrying AA55 at its end
  // (payload bytes 26-27 of last chunk), while the final header len
  // stays the ORIGINAL remainder (0 when aligned).
  function macroReports(used){
    if(!used||used.length<400) throw new RangeError('macro library >=400B');
    const whole=Math.floor(used.length/TABLE_CHUNK), tail=used.length%TABLE_CHUNK;
    const count=whole+(tail===0?1:2);
    const payload=new Uint8Array(count*TABLE_CHUNK); payload.set(used);
    payload[count*TABLE_CHUNK-2]=0xaa; payload[count*TABLE_CHUNK-1]=0x55;
    const out=[];
    for(let i=0;i<count;i++){
      const chunk=payload.slice(i*TABLE_CHUNK,(i+1)*TABLE_CHUNK);
      const len=i===count-1?tail:TABLE_CHUNK;
      out.push({label:'macros 0x09 chunk '+(i+1),bytes:chunkReport(CMD_MACROS,i,chunk,len),
        header:[CMD_MACROS,len,i]}); }
    return out; }
  return {VID,PID,STATUS_USAGE_PAGE,CMD_USAGE_PAGE,USAGE,REPORT_SIZE,statusRequest,statusRequest64,parseStatus,PROBE_VARIANTS,rgbCommitReport,rgbLedReport,LIGHTING_VARIANTS,VERIFIED_LIGHTING_VARIANT,lightingVariant,TABLE_CHUNK,ACK_TIMEOUT_MS,ACK_ATTEMPTS,CONFIRM_DELAY_MS,CMD_PER_KEY,CMD_KEYMAP_BASE,CMD_KEYMAP_FN,CMD_MACROS,chunkReport,tableReports,perKeyModeReport,perKeyReports,keymapLayerReports,macroReports};
})();
if (typeof module !== 'undefined' && module.exports) module.exports = __aulaDongleExports;
if (typeof window !== 'undefined') window.AulaDongle = __aulaDongleExports;
