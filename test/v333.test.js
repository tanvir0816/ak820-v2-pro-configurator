const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs');
const D=require('../src/designs'),A=require('../src/aula-ff13'),L=require('../renderer/layout');
const app=fs.readFileSync('renderer/app.js','utf8');
test('v3.3.3 confirm policy identical: normal applies none, destructive single',()=>{
 assert.match(app,/Confirm policy — IDENTICAL for every keyboard/);
 assert.match(app,/function confirmDestructive/);
 // No developer-mode-only confirms remain (was AK820 double-OK source).
 assert.doesNotMatch(app,/skipConfirm: !developerMode/);
 assert.doesNotMatch(app,/applyPerKeyCanvas\(!developerMode\)/);
 assert.doesNotMatch(app,/developerMode && !window\.confirm/);
 // Composite per-key: inner mode switch never asks a second OK.
 assert.match(app,/softReadback: true, skipConfirm: true, knownBefore: effectBefore \}\); \/\/ composite: never a second OK/);
 // Profile apply: one destructive confirm, inner blocks skip.
 assert.match(app,/confirmDestructive\(applyMsg\)/);
 assert.match(app,/label, skipBackup: true, skipConfirm: true, sizeOverride/);
 // Factory defaults: single shared destructive confirm before either profile branch.
 const def=app.slice(app.indexOf("$('defaultKeymap').addEventListener"));
 assert.ok(def.indexOf('confirmDestructive')<def.indexOf('if (isF75())'),'shared confirm first');
 assert.strictEqual((def.slice(0,def.indexOf('lighting ----------')).match(/confirmDestructive|window\.confirm/g)||[]).length,1);
 // Slot test/probe: initial confirm only, inner gated write skips.
 assert.strictEqual((app.match(/label: 'Base keymap', skipConfirm: true/g)||[]).length,3);
});
test('v3.3.3 F75 heart/flag centred on key area (screen beside F12)',()=>{
 assert.strictEqual(A.boardSize.screenBesideF12,true);
 assert.strictEqual(A.boardSize.keyAreaWidth,15.7);
 assert.ok(A.boardSize.fullWidth>A.boardSize.width);
 const lit=(keys,board,id,r)=>{const p=D.buildPreset(id,keys,board);
   return keys.filter(k=>p[k.id]&&p[k.id][0]===r);};
 const ak={width:L.boardWidth,height:L.boardHeight};
 for(const [id,r] of [['heart',0xff],['bangladesh-flag',0xf4]]){
   const a=lit(L.KEYS,ak,id,r), f=lit(A.layoutKeys(),A.boardSize,id,r);
   const ca=a.reduce((s,k)=>s+k.cx,0)/a.length, cf=f.reduce((s,k)=>s+k.cx,0)/f.length;
   assert.ok(Math.abs(ca-cf)<0.15,id+' centroid AK '+ca.toFixed(2)+' F75 '+cf.toFixed(2));
   assert.ok(Math.abs(a.length-f.length)<=1,id+' lit count '+a.length+' vs '+f.length);
 }
 const heartF=D.buildPreset('heart',A.layoutKeys(),A.boardSize);
 assert.deepStrictEqual(heartF.f12,[0,0,0],'heart no longer stretches to F12/screen side');
 assert.deepStrictEqual(heartF.enter,[0,0,0]);
 assert.strictEqual(Object.values(A.flagPaint()).filter(c=>c[0]===0xf4).length,12);
 assert.strictEqual(JSON.parse(fs.readFileSync('package.json','utf8')).version,'1.0.0');
});
