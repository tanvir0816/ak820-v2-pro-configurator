'use strict'; const test=require('node:test'); const assert=require('node:assert'); const fs=require('node:fs');
const AD=require('../src/aula-dongle');
test('v3.8.0 dongle lighting variants',()=>{
 assert.strictEqual(JSON.parse(fs.readFileSync('package.json','utf8')).version,'1.0.0');
 assert.deepEqual(AD.LIGHTING_VARIANTS.map(v=>v.id),
  ['ff60-32-commit-led','ff59-64-commit-led','ff59-32-commit-led','ff60-32-commit-led-retry']);
 const commit=AD.rgbCommitReport();
 assert.equal(commit.length,32); assert.equal(commit[0],0x0f); assert.equal(commit[31],0x0f);
 const led=AD.rgbLedReport({mode:1,rgb:[255,0,0],rainbow:false,brightness:5,speed:3,direction:0});
 assert.deepEqual([...led.slice(0,15)],[0x05,0x10,0x00,0x01,255,0,0,0,0,0,0,0,5,3,0]);
 assert.equal(led[17],0xaa); assert.equal(led[18],0x55);
 let sum=0; for(let i=0;i<31;i++) sum=(sum+led[i])&255; assert.equal(led[31],sum);
 const off=AD.rgbLedReport({mode:1,rgb:[255,0,0],brightness:0});
 assert.equal(off[3],0); assert.equal(off[4],0);
 const b=AD.lightingVariant('ff59-64-commit-led').frames({mode:1,rgb:[0,255,0],brightness:5,speed:3});
 assert.equal(b[0].bytes.length,64); assert.equal(b[1].bytes.length,64);
 assert.equal(b[1].bytes[31],AD.rgbLedReport({mode:1,rgb:[0,255,0],brightness:5,speed:3})[31]);
 const d=AD.lightingVariant('ff60-32-commit-led-retry').frames({mode:1,rgb:[255,0,255],brightness:5,speed:3});
 assert.equal(d.length,4);
 const app=fs.readFileSync('renderer/app.js','utf8');
 assert.match(app,/DONGLE LIGHTING PROBE START v3\.8\.0/);
 assert.match(app,/f75DongleLightingVariant/);
 assert.doesNotMatch(app,/dongle lighting gated: run Developer mode dongle probe first \(FF59/);
 const html=fs.readFileSync('renderer/index.html','utf8');
 assert.match(html,/f75DongleLightingProbe/);
});
