const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs');
const R=require('../src/registry');
const html=fs.readFileSync('renderer/index.html','utf8');
const app=fs.readFileSync('renderer/app.js','utf8');
test('v3.3.6 F75 Win lock closed: no lock controls/probes for F75, Fn+Win note',()=>{
 assert.doesNotMatch(html,/f75WinProbe/);
 assert.doesNotMatch(app,/WIN PROBE|f75WinProbe/);
 for(const id of ['sysLockWin','sysLockAltF4','sysLockAltTab'])
  assert.ok(!html.includes('id="'+id+'"'),id+' removed v3.3.7');
 assert.match(html,/Win lock: Fn\+Win on keyboard\./);
 // F75 apply always sends lock bytes 0; sleep/response/Fn kept
 assert.match(app,/disableWin: false, disableAltF4: false,\s*\n\s*disableAltTab: false, fnSwitch:/);
 assert.match(html,/id="f75FnSwitch"/); assert.match(html,/id="f75Sleep"/);
});
test('v3.3.6 F75 system verified, nothing experimental',()=>{
 const p=R.PROFILES.find(x=>x.id==='aula-f75-max');
 assert.deepStrictEqual([...p.experimentalFeatures],[]);
 assert.ok(p.verifiedFeatures.includes('system'));
 assert.strictEqual(p.writesVerified,true);
 const m=R.matchDevice({vendorId:0x0c45,productId:0x800a,collections:[{usagePage:0xff13}]});
 assert.strictEqual(R.writesAllowed(m,'system'),true);
 assert.strictEqual(JSON.parse(fs.readFileSync('package.json','utf8')).version,'1.0.0');
});
