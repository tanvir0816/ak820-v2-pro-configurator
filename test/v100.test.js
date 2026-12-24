const test=require('node:test'); const assert=require('node:assert'); const fs=require('node:fs');
test('KeyForge 1.0.0 renumber (formerly AK820 Configurator 3.x)',()=>{
 assert.strictEqual(JSON.parse(fs.readFileSync('package.json','utf8')).version,'1.0.0');
 const lock=JSON.parse(fs.readFileSync('package-lock.json','utf8'));
 assert.strictEqual(lock.name,'keyforge-configurator'); assert.strictEqual(lock.version,'1.0.0');
 const html=fs.readFileSync('renderer/index.html','utf8');
 assert.match(html,/<title>KeyForge Configurator<\/title>/); assert.match(html,/v1\.0\.0/);
 assert.match(fs.readFileSync('renderer/app.js','utf8'),/KeyForge Configurator v1\.0\.0 ready/);
 assert.match(fs.readFileSync('README.md','utf8'),/formerly AK820 Configurator 3\.x/);
 assert.match(fs.readFileSync('CHANGELOG.md','utf8'),/^## v1\.0\.0 — KeyForge Configurator/m);
 const pkg=JSON.parse(fs.readFileSync('package.json','utf8'));
 assert.match(pkg.build.win.artifactName,/^KeyForge-Configurator-/);
 assert.match(pkg.build.portable.artifactName,/^KeyForge-Configurator-/);
});
