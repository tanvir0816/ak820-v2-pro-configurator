'use strict'; const test=require('node:test'); const assert=require('node:assert'); const fs=require('node:fs');
const R=require('../src/registry'); const AD=require('../src/aula-dongle');
test('v3.8.0 dongle lighting verified, no probe gate',()=>{
 assert.strictEqual(JSON.parse(fs.readFileSync('package.json','utf8')).version,'1.0.0');
 assert.equal(AD.VERIFIED_LIGHTING_VARIANT,'ff60-32-commit-led');
 const m=R.matchDevice({vendorId:0x05ac,productId:0x024f,productName:'2.4G Dongle',collections:[{usagePage:0xff60,usage:0x61}]});
 assert.equal(R.writesAllowed(m,'lighting'),true);
 assert.equal(R.writesAllowed(m,'perKey'),true); // verified v3.8.0
 assert.equal(R.writesAllowed(m,'keys'),true);
 assert.equal(R.writesAllowed(m,'macros'),true);
 assert.equal(R.writesAllowed(m,'system'),false);
 const tr=m.profile.transports.find(t=>t.kind==='dongle');
 assert.deepEqual([...tr.verifiedFeatures],['lighting','perKey','keys']);
 assert.deepEqual([...tr.experimentalFeatures],['macros']);
 const app=fs.readFileSync('renderer/app.js','utf8');
 assert.match(app,/AD\.lightingVariant\(AD\.VERIFIED_LIGHTING_VARIANT\)/);
 assert.doesNotMatch(app,/dongle lighting gated/);
 assert.doesNotMatch(app,/normal lighting Apply unlocks/);
 assert.match(app,/queryF75DongleBattery/);
 assert.match(app,/Battery ' \+ parsed\.battery/);
 assert.match(app,/f75DongleLightingProbe/); // dev probe kept
});
