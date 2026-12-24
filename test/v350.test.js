'use strict'; const test=require('node:test'); const assert=require('node:assert');
const R=require('../src/registry'); const AD=require('../src/aula-dongle');
test('F75 dongle auto-detects, lighting verified, per-key/remap experimental',()=>{
 const m=R.matchDevice({vendorId:0x05ac,productId:0x024f,productName:'2.4G Dongle',collections:[{usagePage:0xff60,usage:0x61}]});
 assert.equal(m.known,true); assert.equal(m.profile.id,'aula-f75-max'); assert.equal(m.transportKind,'dongle');
 assert.equal(R.writesAllowed(m,'lighting'),true);
 assert.equal(R.writesAllowed(m,'perKey'),true); assert.equal(R.writesAllowed(m,'keys'),true); // verified v3.8.0
 assert.equal(R.writesAllowed(m,'system'),false);
 assert.equal(R.featureEnabled(m,'screen'),false);
 const wired=R.matchDevice({vendorId:0x0c45,productId:0x800a,collections:[{usagePage:0xff13,usage:1}]});
 assert.equal(R.writesAllowed(wired,'perKey'),true);
});
test('dongle status frame + parse',()=>{ const r=AD.statusRequest(); assert.equal(r.length,32);
 assert.deepEqual([...r.slice(0,3)],[0x20,0x01,0]); assert.equal(r[31],0x21);
 assert.deepEqual(AD.parseStatus(new Uint8Array([0x20,1,0,80])),{ok:true,battery:80,rawLevel:80});
 assert.equal(AD.parseStatus(new Uint8Array([1,2,3,4])).ok,false); });
