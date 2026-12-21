// Одиночный старт со светофора: Soft без износа. Для расчёта не нужны пит-лейн и архив экспериментов.
const assert=require('node:assert/strict'),vm=require('node:vm');
const hash=value=>require('node:crypto').createHash('sha256').update(value).digest('hex');
const {raw}=require('../engine.cjs');
const report=require('../results/strategy-v18.json'),ghost=require('../results/ghost-135473.json');
const ref=report.quali.laps.light,out=ghost.lightsOut;
assert.equal(hash(JSON.stringify(raw)),report.track);
const source=require('node:fs').readFileSync(0,'utf8');
const bundle=require('../results/strategy-v20.json');
assert.equal(hash(source),bundle.sha256);
assert.equal(bundle.track,report.track);
const registry=source.split('507420,381162,902593,515723,367413,368644,400340,')[1].split(',47442,a=>')[0];
const slip=source.split(',47442,')[1].split(',425296,131992,')[0];
const old=source.split(',425296,131992,')[1].split(',595248,421432,874284,15592,')[0];
const physics20=source.split('595248,421432,874284,15592,')[1].split(',33538,a=>')[0];
assert.equal(hash(registry),bundle.historicalRegistry);
assert.equal(hash(physics20),bundle.physics);
const r=vm.runInNewContext(`
 const table=Object.create(null);
 function load(fn,fallback){fn({i(id){return table[id]},s(arr,id=fallback){
   const exports=table[id]=Object.create(null);
   for(let i=0;i<arr.length;i+=3){
     if(arr[i+1]!==0)throw Error('Неожиданный формат модели');
     exports[arr[i]]=arr[i+2];
   }
 }})}
 load(${physics20},15592);load(${slip},47442);load(${old},131992);load(${registry},400340);
 table[507420].G(18)`,Object.create(null),{contextCodeGeneration:{strings:false,wasm:false},timeout:500});
const t=r.compileTrack(raw);
assert.equal(r.MODEL_VERSION,18);assert.equal(r.STEPS_PER_SECOND,60);assert(!t.pit);
assert.equal(ghost.version,r.MODEL_VERSION);assert.equal(ghost.reaction,ref.atStep);
assert.equal(ghost.lap,ref.ms);assert.deepEqual(ghost.splits,ref.split);
const keys={$:r.GAS,G:r.BRAKE,o:r.KICK,y:r.LEFT,F:r.RIGHT,N:r.TURBO};
const w=r.createRace(t,1,out,1),s=w.scooters[0];r.chooseTyres(w,0,0);
function step(world,mask){
 r.stepWorld(t,world,[mask]);const rider=world.scooters[0];rider.tyreMetres=0;
 assert.equal(rider.tyre,0);return rider;
}
const frames=[],inputs=[],saves=new Map();let normal=0,turbo=0,kicks=0;
const fields='x y h progress speed headingX headingY travelX travelY steer segment along lapMs wet wetTyres inJet inSlowZone climbing kickAge kickHeld stamina charge turbo rushing taken fallen down downSide contact launch'.split(' ');
function snapshot(a){return fields.map(k=>Array.isArray(a[k])?[...a[k]]:a[k])}
function advance(mask){
 const tick=w.step-out;
 if(tick>=0){frames.push(snapshot(s));inputs.push(mask);if(!(tick%60))saves.set(tick,r.cloneWorld(w))}
 step(w,mask);assert(!s.jumped&&!s.contact&&!s.down&&!s.fallen.includes(true)&&!w.cones.some(b=>b.fellAt>=0));
 if(s.kickAge===0)kicks++;
 if(s.turbo)turbo=Math.max(turbo,s.speed*2.25);else if(!s.rushing&&s.speed*2.25<=27.0001)normal=Math.max(normal,s.speed*2.25);
}
for(let i=0;i<ghost.inputs.length;i+=2){
 const mask=ghost.inputs[i],ticks=ghost.inputs[i+1];
 assert(Number.isInteger(ticks)&&ticks>0&&w.step+ticks<=out+ref.endStep);
 for(let j=0;j<ticks;j++)advance(mask);
}
assert.equal(s.reaction,ghost.reaction);
frames.push(snapshot(s));assert.equal(w.step-out,ref.endStep);assert.equal(s.lapMs,ref.ms);assert.equal(s.lapMs,135473);
assert.deepEqual([...s.splits],ref.split);assert.equal(s.taken.filter(Boolean).length,14);assert.equal(kicks,ref.kickCount);
assert(Math.abs(normal-27)<1e-6&&Math.abs(turbo-37)<1e-6);
function restore(index){
 const from=index-index%60,copy=r.cloneWorld(saves.get(from));
 for(let tick=from;tick<index;tick++)step(copy,inputs[tick]);
 return copy;
}
for(const x of [0,205,425,645,762,876,978,1175,1275,1490]){
 const start=x?frames.findIndex(a=>a[3]>=x):ref.atStep,q=restore(start);
 for(let i=start;i<inputs.length;i++)step(q,inputs[i]);
 assert.deepEqual(structuredClone(q),structuredClone(w));
}
console.error(`Soft v${r.MODEL_VERSION}: ${normal}/${turbo} km/h; ${s.lapMs} ms; ${kicks} E; 14/14; 10/10 restarts`);
if(process.argv[2]==='verify')process.exit(0);
console.log(JSON.stringify({version:18,lap:ref.ms,reaction:ref.atStep,lightsOut:out,inputs,fields,frames,keys}));
let current,run=-1;
const reader=require('node:readline').createInterface({input:new (require('node:net').Socket)({fd:3,readable:true,writable:false})});
reader.on('line',line=>{
 const [id,tick,mask]=JSON.parse(line);
 if(id!==run){assert(Number.isInteger(tick)&&tick>=ref.atStep&&tick<inputs.length);current=restore(tick);run=id}
 assert.equal(current.step-out,tick);assert(Number.isInteger(mask)&&mask>=0&&mask<=63);
 console.log(JSON.stringify(snapshot(step(current,mask))));
});
