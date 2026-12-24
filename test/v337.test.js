const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs');
const p=require('../src/protocol');
const html=fs.readFileSync('renderer/index.html','utf8');
const app=fs.readFileSync('renderer/app.js','utf8');
test('v3.3.7 no Win/Alt lock controls either keyboard, Fn+Win note shared',()=>{
 for(const id of ['sysLockWin','sysLockAltF4','sysLockAltTab']){
  assert.ok(!html.includes('id="'+id+'"'),id+' gone from UI');
  assert.ok(!app.includes(id),id+' gone from app');
 }
 assert.match(html,/<p class="hint">Win lock: Fn\+Win on keyboard\.<\/p>/);
 assert.doesNotMatch(app,/gameModeLocks:/);
 assert.strictEqual(JSON.parse(fs.readFileSync('package.json','utf8')).version,'3.4.1');
});
test('v3.3.7 AK820 lock+Fn bytes preserved, not editable (Fn disable unverified)',()=>{
 const cur=new Uint8Array(56); cur[1]=7; cur[2]=1; cur[4]=2; cur[5]=6;
 const next=p.buildSystemOptionsBytes(cur,{keyDelay:3});
 assert.strictEqual(next[1],7); assert.strictEqual(next[2],1);
 assert.throws(()=>p.buildSystemOptionsBytes(cur,{gameModeLocks:0}),/not editable/);
 assert.throws(()=>p.buildSystemOptionsBytes(cur,{fnSwitch:0}),/not editable/);
 assert.strictEqual(p.parseSystemOptions(cur).fnSwitch,1);
});
