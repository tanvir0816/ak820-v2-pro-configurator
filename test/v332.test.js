const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs');
const D=require('../src/designs'),A=require('../src/aula-ff13'),L=require('../renderer/layout');
const html=fs.readFileSync('renderer/index.html','utf8');
const css=fs.readFileSync('renderer/style.css','utf8');
const app=fs.readFileSync('renderer/app.js','utf8');
test('v3.3.2 only connected profile board visible',()=>{
 assert.match(css,/body\[data-profile="aula-f75-max"\] \.ak820-only\{display:none!important\}/);
 assert.match(css,/body:not\(\[data-profile="aula-f75-max"\]\) \.f75-only\{display:none!important\}/);
 assert.match(app,/document\.body\.dataset\.profile = currentMatch \? currentMatch\.profile\.id : ''/);
 for(const id of ['keyboard','perKeyBoard'])
   assert.match(html,new RegExp('id="'+id+'"[^>]*ak820-only'),id);
 for(const id of ['f75KeysBoard','f75PaintBoard'])
   assert.match(html,new RegExp('id="'+id+'"[^>]*f75-only'),id);
});
test('v3.3.2 one identical interface, no per-model sections',()=>{
 // No separate Aula/Ajazz UI cards or duplicate toolbars anywhere.
 assert.doesNotMatch(html,/Aula F75 Max (keys|per-key|macros|settings)/);
 for(const id of ['f75Preset','f75PaintColor','f75Action','f75Layer','f75RemapApply','f75SettingsApply'])
   assert.ok(!html.includes('id="'+id+'"'),id+' gone');
 // Shared controls exist once.
 for(const id of ['presetSel','applyPreset','paintColor','assignPicker','pickerApply',
   'macroList','macroRecordSave','systemApply','effect','applyLighting'])
   assert.strictEqual(html.split('id="'+id+'"').length-1,1,id+' once');
 assert.match(app,/entryToF75Action/);
 assert.match(app,/D\.buildPreset\(preset\.id, A\.layoutKeys\(\), A\.boardSize\)/);
});
test('v3.3.2 same preset definitions compute on both boards',()=>{
 const ak={width:L.boardWidth,height:L.boardHeight};
 for(const preset of D.PRESETS){
   const a=D.buildPreset(preset.id,L.KEYS,ak);
   const f=D.buildPreset(preset.id,A.layoutKeys(),A.boardSize);
   assert.ok(Object.keys(a).length>70,preset.id+' ak820 keys');
   assert.strictEqual(Object.keys(f).length,A.layoutKeys().length,preset.id+' f75 keys');
   // Same colour palette on both boards.
   const pal=x=>[...new Set(Object.values(x).map(c=>c.join(',')))].sort().join('|');
   if(['bangladesh-flag','heart','checkerboard','wasd-arrows'].includes(preset.id))
     assert.strictEqual(pal(f),pal(a),preset.id+' palette');
 }
 // Heart shape: centre keys lit, corners dark, on BOTH boards.
 const heartF=D.buildPreset('heart',A.layoutKeys(),A.boardSize);
 assert.deepStrictEqual(heartF.g,[0xff,0x2e,0x63]);
 assert.deepStrictEqual(heartF.esc,[0,0,0]);
 const flagF=D.buildPreset('bangladesh-flag',A.layoutKeys(),A.boardSize);
 assert.deepStrictEqual(flagF.g,[0xf4,0x2a,0x41]);
 assert.deepStrictEqual(flagF.esc,[0x00,0x6a,0x4e]);
 assert.strictEqual(JSON.parse(fs.readFileSync('package.json','utf8')).version,'1.0.0');
});
