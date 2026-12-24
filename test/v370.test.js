'use strict'; const test=require('node:test'); const assert=require('node:assert'); const fs=require('node:fs');
const R=require('../src/registry'); const AD=require('../src/aula-dongle'); const A=require('../src/aula-ff13');
const sumOk=(r)=>{let s=0;for(let i=0;i<31;i++)s=(s+r[i])&255;return r[31]===s;};
test('v3.8.0 dongle per-key frames (VitalyArt AulaWirelessReports)',()=>{
 assert.strictEqual(JSON.parse(fs.readFileSync('package.json','utf8')).version,'1.0.0');
 const paint={}; for(const n of ['w','a','s','d']) paint[A.LEDS[n]]=[255,0,0];
 const table=A.colorTablePersistent(paint);
 assert.equal(table.length,576);
 assert.deepEqual([...table.slice(A.LEDS.w*4,A.LEDS.w*4+4)],[A.LEDS.w,255,0,0]);
 assert.deepEqual([...table.slice(97*4,97*4+4)],[97,0,0,0]); // unlabelled LED record present
 assert.deepEqual([...table.slice(96*4,96*4+4)],[96,0,0,0]); // Fn LED record
 assert.deepEqual([...table.slice(574)],[0xaa,0x55]);
 const reports=AD.perKeyReports(table,5);
 assert.equal(reports.length,22); // mode + 21 chunks
 assert.deepEqual([...reports[0].bytes.slice(0,4)],[0x05,0x10,0,0x80]);
 assert.equal(reports[0].bytes[12],5); assert.equal(reports[0].bytes[13],0); // brightness, speed 0
 assert.deepEqual([reports[0].bytes[17],reports[0].bytes[18]],[0xaa,0x55]);
 assert.deepEqual(reports[1].header,[0x14,28,0]);
 assert.deepEqual(reports[21].header,[0x14,16,20]);
 const joined=Buffer.concat(reports.slice(1).map(r=>Buffer.from(r.bytes.slice(3,3+r.bytes[1]))));
 assert.deepEqual(joined,Buffer.from(table));
 for(const r of reports){ assert.equal(r.bytes.length,32); assert.ok(sumOk(r.bytes)); }
 assert.throws(()=>AD.perKeyReports(new Uint8Array(10),5),/576/);
});
test('v3.8.0 dongle keymap + macro frames',()=>{
 const base=A.layerTable({caps:{kind:'key',key:'lctrl'}});
 assert.deepEqual([...base.slice(A.LEDS.caps*4,A.LEDS.caps*4+4)],[0x02,0x01,0,0]); // Caps->LCtrl
 const br=AD.keymapLayerReports('base',base), fr=AD.keymapLayerReports('fn',A.layerTable({}));
 assert.equal(br.length,21); assert.deepEqual(br[0].header,[0x10,28,0]); assert.deepEqual(br[20].header,[0x10,16,20]);
 assert.deepEqual(fr[0].header,[0x12,28,0]);
 const joined=Buffer.concat(br.map(r=>Buffer.from(r.bytes.slice(3,3+r.bytes[1]))));
 assert.deepEqual(joined,Buffer.from(base));
 for(const r of [...br,...fr]) assert.ok(sumOk(r.bytes));
 assert.throws(()=>AD.keymapLayerReports('mid',base),/layer/);
 // macros: VitalyArt wireless tail framing
 const used=A.macroLibraryBytes([{events:[{key:'a',down:true,delay:40},{key:'a',down:false,delay:40}]}]);
 assert.equal(used.length,424);
 const mr=AD.macroReports(used);
 assert.equal(mr.length,17); assert.deepEqual(mr[0].header,[0x09,28,0]);
 assert.deepEqual(mr[16].header,[0x09,4,16]); // header len = original remainder
 assert.deepEqual([mr[16].bytes[29],mr[16].bytes[30]],[0xaa,0x55]);
 for(const r of mr) assert.ok(sumOk(r.bytes));
 const aligned=AD.macroReports(new Uint8Array(448));
 assert.deepEqual(aligned[aligned.length-1].header,[0x09,0,16]);
 // wired macro buffer unchanged shape
 assert.equal(A.macroBuffer([{events:[{key:'a',down:true,delay:40},{key:'a',down:false,delay:40}]}]).length,512);
});
test('v3.8.0 registry: per-key/remap verified permanent, macros probe-gated',()=>{
 const m=R.matchDevice({vendorId:0x05ac,productId:0x024f,productName:'2.4G Dongle',collections:[{usagePage:0xff60,usage:0x61}]});
 const tr=m.profile.transports.find(t=>t.kind==='dongle');
 assert.deepEqual([...tr.verifiedFeatures],['lighting','perKey','keys']);
 assert.deepEqual([...tr.experimentalFeatures],['macros']);
 assert.equal(R.writesAllowed(m,'system'),false);
 assert.equal(AD.VERIFIED_LIGHTING_VARIANT,'ff60-32-commit-led');
 const app=fs.readFileSync('renderer/app.js','utf8');
 assert.match(app,/f75DonglePerKeyProbe/); assert.match(app,/f75DongleRemapProbe/);
 assert.match(app,/WASD red/); assert.match(app,/Caps->Ctrl, auto-restore/);
 assert.doesNotMatch(app,/f75DongleGate\('perKey'/);
 assert.doesNotMatch(app,/f75DongleGate\('remap'/);
 assert.match(app,/f75DongleGate\('macros',statusId\)/);
 assert.match(app,/AD\.perKeyReports\(A\.colorTablePersistent\(f75Paint\),5\)/);
 assert.match(app,/keymapLayerReports\('base', A\.layerTable\(savedBase\)\)/); // probe restore
 assert.match(app,/AD\.lightingVariant\(AD\.VERIFIED_LIGHTING_VARIANT\)/); // permanent lighting
 const html=fs.readFileSync('renderer/index.html','utf8');
 assert.match(html,/f75DonglePerKeyProbe/); assert.match(html,/f75DongleRemapProbe/);
 assert.match(html,/v1\.0\.0/);
});
