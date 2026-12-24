'use strict'; const test=require('node:test'); const assert=require('node:assert'); const fs=require('node:fs');
const AD=require('../src/aula-dongle');
test('v3.8.0 dongle probe variants',()=>{
 assert.strictEqual(JSON.parse(fs.readFileSync('package.json','utf8')).version,'1.0.0');
 assert.deepEqual(AD.PROBE_VARIANTS.map(v=>v.id),['ff60-32','ff60-32-retry','ff60-32-retry2','ff59-64-sum31','ff59-64-sum63']);
 const a=AD.PROBE_VARIANTS[0].build(); assert.equal(a.length,32); assert.equal(a[31],0x21);
 const b=AD.PROBE_VARIANTS[3].build(); assert.equal(b.length,64); assert.equal(b[31],0x21); assert.equal(b[63],0);
 const c=AD.PROBE_VARIANTS[4].build(); assert.equal(c.length,64); assert.equal(c[63],0x21); assert.equal(c[31],0);
 const app=fs.readFileSync('renderer/app.js','utf8');
 assert.match(app,/DONGLE PROBE START v2/); assert.match(app,/2500/); assert.match(app,/input reportId=/);
});
