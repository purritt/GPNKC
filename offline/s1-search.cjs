const assert=require('node:assert/strict');
const engine=require('./engine.cjs');
const {physics:m,track,step}=engine;
let capture;
engine.step=(w,b)=>{if(capture) m.a(capture,b);return step(w,b)};
const {simulate}=require('./trial.cjs');
const {power}=require('./energy.cjs');
const reference=require('./results/legs.json');
const settings={...reference.settings,...reference.combined[0].selected};
const plan=reference.plan;
const boundaries=[44,138,248,311,419,520,980,1278,track.length];
const extend=process.argv.includes('--extend');
const entryLines=extend?[.7,1.9,2.5,2.9,3.4,4]:[-.6,0,.7,1.3,1.9,2.5];
const previews=extend?[.4,.46,.52,.56,.6,.66,.72,.8]:[.28,.32,.36,.4,.46,.52];
const targets=extend?[.5,1,1.5,2,2.5,3.5,4.5,5,5.5,6]:[1,1.5,2,2.5,3,3.5,4,4.5];

// Запас, скорость, положение и фаза поливалок переходят из одного участка в следующий.
function* choices(i){
  if(i===0)yield {boost:0};
  if(i===1)for(const boost of [44,64,70,73,78,82,87,95,null])for(const early of entryLines)for(const look of (extend?previews:[.30,.34,.40,.46,.52]))yield {boost,early,look};
  if(i>=2 && i<=4){
    const starts=[[138,150,161,171,189,null],[248,253,261,274,null],[311,318,325,330,341,356,null]];
    for(const boost of starts[i-2]) for(const hairpin of targets)for(const look of previews)yield {boost,hairpin,look};
  }
  if(i===5)for(const boost of [419,423,433,442,451,460,476,493,null])yield {boost};
  if(i===6)for(const a of [520,555,577,602,630])for(const b of [728,743])for(const [c,d] of [[783,895],[815,870],[850,870],[null,880]])yield {schedule:[a,b,c,d]};
  if(i===7)for(const a of [1035,1060,1078])for(const b of [1110,1130,1165])for(const c of [1202,1298])yield {schedule:[a,b,c]};
  if(i===8)for(const a of [1356,1357,1358])for(const b of [1500,1589,1611])yield {schedule:[a,b]};
}
function drive(i,c,init){
  const p=plan.slice();
  if(c.schedule)p.splice([6,10,13][i-6],c.schedule.length,...c.schedule);
  else p[i]=c.boost;
  return simulate({...settings,...c,power:power(p)},init,boundaries[i]);
}
function rank(states){
  states.sort((a,b)=>a.sim.summary.stopMs-b.sim.summary.stopMs);
  const selected=new Set();
  for(const key of [s=>Math.round(s.charge/30),s=>[Math.round(s.charge/15),Math.round(s.speed*2)].join('/'),s=>s]){
    const seen=new Set();
    for(const a of states){
      const k=key(a.sim.w.scooters[0]);
      if(!seen.has(k)){selected.add(a);seen.add(k)}
      if(selected.size===18)return [...selected];
    }
  }
  return [...selected];
}
const stages=[];let beam=[{sim:null,options:[]}];
for(let i=0;i<boundaries.length;i++){
  const candidates=[];let total=0;
  for(const prev of beam)for(const opt of choices(i)){
    const sim=drive(i,opt,prev.sim),a=sim.summary;
    total++;
    if(a.bump || a.crash || a.cones || !a.stopMs)continue;
    candidates.push({sim,options:[...prev.options,opt]});
  }
  assert(candidates.length>0, `empty at ${i}`);
  beam=rank(candidates);
  stages.push({to:boundaries[i],total,clean:candidates.length,ms:beam[0].sim.summary.stopMs});
}
function verify(run){
  let sim=null;capture=[];
  for(let i=0;i<boundaries.length;i++){
    sim=drive(i,run.options[i],sim);
    assert(!sim.summary.bump && !sim.summary.crash && !sim.summary.cones);
  }
  const copy=m.B(track,capture,sim.w.lightsOut);capture=null;
  m.z(track,copy,sim.w.step-sim.w.lightsOut);
  const s=copy.world.scooters[0];
  assert.equal(s.lapMs,run.sim.summary.lap);assert.equal(s.splits.length,14);
  assert.deepEqual([...s.splits],[...run.sim.w.scooters[0].splits]);
  return {lap:s.lapMs,sectors:sim.summary.sectors,batteries:s.taken.filter(Boolean).length,splits:[...s.splits],options:run.options};
}
const clean=beam.map(verify);
console.log(JSON.stringify({version:m.p,settings,stages,clean,extend},null,2));
