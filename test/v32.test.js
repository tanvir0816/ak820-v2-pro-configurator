'use strict';
const test=require('node:test');const assert=require('node:assert');
const A=require('../src/aula-ff13');const R=require('../src/registry');
test('v32 lighting framing exact bytes',()=>{
 const f=A.lightingFrames({mode:1,rgb:[255,0,128],rainbow:false,brightness:5,speed:3,direction:0});
 assert.strictEqual(f.length,5);
 assert.deepStrictEqual([...f[0].bytes.slice(0,2)],[4,0x18]);
 assert.deepStrictEqual([...f[1].bytes.slice(0,9)],[4,0x13,0,0,0,0,0,0,1]);
 assert.deepStrictEqual([...f[2].bytes.slice(0,16)],[1,255,0,128,0,0,0,0,0,5,3,0,0,0,0xaa,0x55]);
 assert.deepStrictEqual([...f[3].bytes.slice(0,2)],[4,2]);
 assert.deepStrictEqual([...f[4].bytes.slice(0,2)],[4,0xf0]);
 assert.deepStrictEqual(f.map(x=>x.expectAckFor),[0x18,0x13,null,0x02,null]);
 const off=A.lightingData({mode:0,rgb:[9,9,9],brightness:5});
 assert.deepStrictEqual([...off.slice(0,16)],[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0xaa,0x55]);
 assert.strictEqual(A.LIGHTING_MODES.length,20); assert.strictEqual(A.LIGHTING_MODES[11],'rolling');
 assert.throws(()=>A.lightingData({mode:20}),RangeError);
});
test('v32 per-feature gating',()=>{
 const m=R.matchDevice({vendorId:0x0c45,productId:0x800a,collections:[{usagePage:0xff13,usage:1}]});
 assert.strictEqual(R.featureEnabled(m,'lighting'),true);
 assert.strictEqual(R.writesAllowed(m,'lighting'),true);
 for(const x of ['keys','perKey','macros','screen','system']) assert.strictEqual(R.writesAllowed(m,x),true,x);
});
