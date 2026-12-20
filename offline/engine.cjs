const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');

// Нужны только расчётный модуль и JSON трассы из кэша страницы квалификации, не её сетевой клиент.
assert(process.permission && !process.permission.has('net'), 'Run node --permission --allow-fs-read=.');
const client = fs.readFileSync(__dirname + '/cache/04xldevtwt8ov.js', 'utf8');
assert.equal(createHash('sha256').update(client).digest('hex'), 'c719661b87d324355acc175a51256405db02bd5696e43e961fa6809f8d886186');
const start = client.indexOf('595248,a=>{') + 7;
const moduleText = client.slice(start, client.indexOf(']})(),151850,', start));
const physics = vm.runInNewContext(`
  const exports = Object.create(null);
  (${moduleText})({s(a){for (let i=0;i<a.length;i+=3) exports[a[i]]=a[i+2]}});
  exports`, Object.create(null), {contextCodeGeneration:{strings:false,wasm:false}, timeout:500});
const raw = JSON.parse(client.split("520832,(a,b,c)=>{b.exports=JSON.parse('")[1].split("')}")[0]);
const track = physics.j(raw);
assert.equal(physics.p,11);
assert.equal(physics.A,60);
assert.equal(track.count,866);
assert.equal(track.checkpoints.length,14);
assert.deepEqual(track.sectorEnds,[3,8]);
const world = () => physics.U(track,1,210);
const step = (w, buttons) => physics.D(track,w,[buttons]);
module.exports = {physics, track, world, step, raw};
