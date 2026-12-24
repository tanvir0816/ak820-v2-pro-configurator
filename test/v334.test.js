const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs');
const A=require('../src/aula-ff13'),R=require('../src/registry');
test('v3.3.4 settings finalize + win byte',()=>{
 const f=A.settingsFrames({disableWin:true,disableAltF4:false,disableAltTab:false,fnSwitch:false,sleep:5,response:2});
 assert.deepStrictEqual([...f[2].bytes.slice(0,9)],[0,1,1,0,0,0,2,0,2]);
 assert.strictEqual(f[2].readAfter,true);
 assert.strictEqual(f.at(-1).label,'finalize 04 F0');
 assert.deepStrictEqual([...f.at(-1).bytes.slice(0,2)],[4,0xf0]);
});
test('v3.3.4 only system experimental',()=>{
 const p=R.PROFILES.find(x=>x.id==='aula-f75-max');
 assert.deepStrictEqual([...p.experimentalFeatures],[]); // v3.3.7 system verified
 assert.strictEqual(JSON.parse(fs.readFileSync('package.json','utf8')).version,'1.0.0');
});
