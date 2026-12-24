'use strict';
const test=require('node:test');const assert=require('node:assert');const fs=require('node:fs');
const A=require('../src/aula-ff13');
test('v321 brightness 0 sends off frame, effect remembered by caller state',()=>{
 const off=A.lightingData({mode:11,rgb:[255,255,255],rainbow:true,brightness:0,speed:5,direction:2});
 assert.deepStrictEqual([...off.slice(0,16)],[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0xaa,0x55]);
 const back=A.lightingData({mode:11,rgb:[255,255,255],rainbow:true,brightness:1,speed:5,direction:2});
 assert.deepStrictEqual([...back.slice(0,16)],[11,255,255,255,0,0,0,0,1,1,5,2,0,0,0xaa,0x55]);
 const app=fs.readFileSync('renderer/app.js','utf8');
 assert.match(app,/\$\('brightness'\)\.max=5/); assert.match(app,/'Off'/);
 assert.match(app,/brightness:Math\.max\(0,Math\.min\(5/);
 assert.strictEqual(JSON.parse(fs.readFileSync('package.json','utf8')).version,'1.0.0');
});
