'use strict';const test=require('node:test');const assert=require('node:assert');const fs=require('node:fs');const D=require('../src/designs');
test('v3.8.0 preset list cleaned',()=>{
 assert.deepStrictEqual(D.PRESETS.map(p=>p.id),['bangladesh-flag','heart','checkerboard','wasd-arrows']);
 assert.strictEqual(JSON.parse(fs.readFileSync('package.json','utf8')).version,'1.0.0');
});
