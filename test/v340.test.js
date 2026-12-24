const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs');
const html=fs.readFileSync('renderer/index.html','utf8');
const app=fs.readFileSync('renderer/app.js','utf8');
test('v3.4.1 no screen geometry selector, fixed 128x128, calibration kept dev',()=>{
 assert.ok(!html.includes('screenGeom')&&!app.includes('screenGeom'));
 assert.ok(!html.includes('240 × 135')&&!html.includes('160 × 80'));
 assert.match(app,/const w = 128, h = 128; \/\/ fixed, hardware-verified/);
 assert.match(html,/id="uploadCalibration" class="primary dev-only"/);
 assert.strictEqual(JSON.parse(fs.readFileSync('package.json','utf8')).version,'3.4.1');
 assert.match(html,/v3\.4\.1/);
});
