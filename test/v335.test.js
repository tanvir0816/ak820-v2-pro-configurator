const test=require('node:test'),assert=require('node:assert');
const A=require('../src/aula-ff13');
const s={disableWin:true,disableAltF4:false,disableAltTab:true,fnSwitch:false,sleep:5,response:2,game:true};
test('v3.3.5 probe A = source-exact settings, no finalize',()=>{
 const f=A.settingsFramesNoFinalize(s);
 assert.strictEqual(f.length,4);
 assert.deepStrictEqual([...f[1].bytes.slice(0,9)],[4,0x17,1,0,0,0,0,0,1]);
 assert.deepStrictEqual([...f[2].bytes.slice(0,9)],[0,1,1,0,1,0,2,0,2]);
 assert.deepStrictEqual([...f[2].bytes.slice(62)],[0xaa,0x55]);
});
test('v3.3.5 probe B game-mode 0x07 documented layout + checksum',()=>{
 const d=A.gameModeData(s);
 assert.deepStrictEqual([...d.slice(0,20)],[7,0x10,0,0,1,1,1,1,0,2,0,2,1,1,0,1,0,0xaa,0x55,0]);
 let sum=0; for(let i=0;i<31;i++) sum=(sum+d[i])&255;
 assert.strictEqual(d[31],sum);
 assert.strictEqual(A.gameModeFrames(s).length,1);
});
