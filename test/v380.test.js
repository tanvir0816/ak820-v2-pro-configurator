'use strict'; const test=require('node:test'); const assert=require('node:assert'); const fs=require('node:fs');
const R=require('../src/registry'); const AD=require('../src/aula-dongle'); const A=require('../src/aula-ff13');
test('v3.8.0 dongle per-key+remap verified permanent, macros experimental probe',()=>{
 assert.strictEqual(JSON.parse(fs.readFileSync('package.json','utf8')).version,'1.0.0');
 const m=R.matchDevice({vendorId:0x05ac,productId:0x024f,productName:'2.4G Dongle',collections:[{usagePage:0xff60,usage:0x61}]});
 const tr=m.profile.transports.find(t=>t.kind==='dongle');
 assert.deepEqual([...tr.verifiedFeatures],['lighting','perKey','keys']);
 assert.deepEqual([...tr.experimentalFeatures],['macros']);
 for(const f of ['lighting','perKey','keys','macros']) assert.equal(R.writesAllowed(m,f),true,f);
 for(const f of ['screen','system']) assert.equal(R.writesAllowed(m,f),false,f);
 // macro frame exists (cmd 0x09) — probe target
 const used=A.macroLibraryBytes([{events:[{key:'caps',down:true,delay:40},{key:'caps',down:false,delay:40}]}]);
 const mr=AD.macroReports(used);
 assert.equal(mr[0].header[0],0x09);
 const app=fs.readFileSync('renderer/app.js','utf8');
 // no session probe gates left for per-key/remap
 assert.doesNotMatch(app,/f75DonglePerKeyOk|f75DongleRemapOk/);
 assert.match(app,/const f75DonglePerKey = !!f75Device && !writeBusy && f75Dongle;/);
 assert.match(app,/const f75DongleRemap = !!f75Device && !writeBusy && f75Dongle;/);
 assert.match(app,/DONGLE PER-KEY APPLY \(verified\)/);
 // macros gated + dev probe with auto-restore
 assert.match(app,/f75DongleMacroProbe/);
 assert.match(app,/MACRO PROBE START v3\.8\.0/);
 assert.match(app,/MACRO PROBE RESTORE/);
 assert.match(app,/f75DongleGate\('macros',statusId\)/);
 assert.match(app,/f75WriteKeymap\('macroStatus',\{macros:true\}\)/);
 // remap-only dongle write does not carry macro library
 assert.match(app,/if\(withMacros\) await sendF75DongleGroup\(AD\.macroReports/);
 const html=fs.readFileSync('renderer/index.html','utf8');
 assert.match(html,/f75DongleMacroProbe/);
 assert.match(html,/v1\.0\.0/);
 assert.match(html,/Screen\/system\/clock stay USB-C/);
});
