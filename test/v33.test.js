'use strict';
const test=require('node:test');const assert=require('node:assert');const fs=require('node:fs');
const A=require('../src/aula-ff13');const R=require('../src/registry');
test('v33 F75 per-key/remap/macro/settings/clock/screen framing',()=>{
 const pk=A.perKeyFrames({1:[255,0,0],94:[0,255,0]},5);
 assert.strictEqual(pk[2].bytes[0],0x80); // custom mode lighting first
 const page=pk.find(f=>f.label.startsWith('per-key')); assert.deepStrictEqual([...page.bytes.slice(0,8)],[0,0,0,0,1,255,0,0]);
 const lt=A.layerTable({caps:{kind:'key',key:'lctrl'},f1:{kind:'media',media:'play'},a:{kind:'macro',macro:2,mode:'times',count:3}});
 assert.deepStrictEqual([...lt.slice(55*4,55*4+4)],[2,1,0,0]);
 assert.deepStrictEqual([...lt.slice(2*4,2*4+4)],[3,0xcd,0,0]);
 assert.deepStrictEqual([...lt.slice(56*4,56*4+4)],[6,2,1,3]);
 assert.deepStrictEqual([...lt.slice(-2)],[0xaa,0x55]);
 const mb=A.macroBuffer([{name:'x',events:[{key:'a',down:true,delay:30},{key:'a',down:false,delay:10}]}]);
 assert.strictEqual(mb.length%64,0); assert.deepStrictEqual([...mb.slice(-2)],[0xaa,0x55]);
 assert.strictEqual(mb[0]|mb[1]<<8,400);
 const km=A.keymapFrames([{events:[{key:'a',down:true}]}],{},{}); assert.ok(km.length>30);
 const sd=A.settingsData({disableWin:true,sleep:30,response:2});
 assert.deepStrictEqual([sd[0],sd[1],sd[2],sd[6],sd[8],sd[62],sd[63]],[0,1,1,3,2,0xaa,0x55]);
 const cd=A.clockData(new Date(2026,11,24,23,50,0));
 assert.deepStrictEqual([...cd.slice(0,9)],[0,1,0x5a,26,12,24,23,50,0]);
 const ss=A.screenStream([{rgb565:new Uint8Array(32768),delay:100}]);
 assert.strictEqual(ss.chunks,9); assert.strictEqual(ss.stream[0],1); assert.strictEqual(ss.stream[1],50);
 const m=R.matchDevice({vendorId:0x0c45,productId:0x800a,collections:[{usagePage:0xff13,usage:1}]});
 for(const f of ['lighting','perKey','keys','macros','screen','system']) assert.strictEqual(R.writesAllowed(m,f),true,f);
 assert.strictEqual(JSON.parse(fs.readFileSync('package.json','utf8')).version,'1.0.0');
 const app=fs.readFileSync('renderer/app.js','utf8');
 for(const s of ['f75WriteKeymap','f75SaveMacro','f75UploadScreen','loadF75All']) assert.ok(app.includes(s),s);
});
