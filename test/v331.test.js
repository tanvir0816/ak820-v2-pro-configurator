const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs');
const A=require('../src/aula-ff13');
test('v3.3.1 kb-row CSS renders F75 boards horizontally',()=>{
 const css=fs.readFileSync('renderer/style.css','utf8');
 assert.match(css,/\.kb-row\{display:flex;flex-basis:100%;width:100%/);
 const app=fs.readFileSync('renderer/app.js','utf8');
 assert.match(app,/flexGrow=A\.keyWidth\(name\)/);
 assert.strictEqual(A.LAYOUT.length,6);
 assert.strictEqual(A.LAYOUT[0][0][1],'Esc'); assert.strictEqual(A.LAYOUT[0][1][1],'F1');
});
test('v3.3.1 flag disc geometry matches AK820 logic',()=>{
 const paint=A.flagPaint(), red=Object.entries(paint).filter(([,c])=>c[0]===0xf4).map(([l])=>Number(l));
 assert.ok(red.length>=8&&red.length<=20,'disc keys '+red.length);
 for(const c of Object.values(paint)) assert.ok(JSON.stringify(c)==='[244,42,65]'||JSON.stringify(c)==='[0,106,78]');
 assert.ok(red.includes(A.LEDS.g)&&red.includes(A.LEDS.h));
 assert.ok(!red.includes(A.LEDS.esc)&&!red.includes(A.LEDS.space));
});
