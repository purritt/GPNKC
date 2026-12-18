const {simulate} = require('./trial.cjs');
const {track} = require('./engine.cjs');
const assert = require('node:assert/strict');

// На каждом отрезке разрешены разные точки включения или перенос запаса дальше.
const edges=[0,44,138,248,311,419,520,688,783,870,1012,1108,1202,1328,1500,track.length];
const starts=[
  [0,8,18,28],[44,56,73,82,95,111],[138,150,171,187,209,244],
  [248,253,261,274,306],[311,318,330,350,375,392,416],[419,428,451,476,493],
  [520,555,577,602,630,659,676],[688,709,728,743,760,774],
  [783,798,815,835,850,866],[870,880,895,914,934,955,972,993],
  [1012,1025,1035,1048,1060,1078,1097],[1108,1130,1148,1165,1180],
  [1202,1220,1244,1264,1288,1298,1312,1326],[1328,1340,1352,1355,1357,1361,1370,1386,1411.3,1430,1450,1488],
  [1500,1510,1540,1589,1611,1638,1678]
];
const base={early:.7,hairpin:2,kicks:[5,15,144],secondKicks:[6,15,150],finalKicks:[6,15,150]};
function power(plan){
  return s=>s.progress>=(plan[edges.findLastIndex(p=>p<=s.progress)]??Infinity);
}
function replay(plan,settings=base){
  return simulate({...settings,power:power(plan),replay:true},null,track.length,true);
}
function prune(states,width){
  states.sort((a,b)=>a.ms-b.ms);
  if(width===1 || states.length<=width)return states.slice(0,width);
  const selected=new Set();
  for(const key of [s=>Math.round(s.charge/30),s=>`${Math.round(s.charge/30)}:${Math.floor(s.speed/2)}:${s.wetTyres>0}`,s=>s]){
    const buckets=new Set();
    for(const state of states){
      const id=key(state.sim.w.scooters[0]);
      if(!buckets.has(id)){selected.add(state);buckets.add(id)}
      if(selected.size>=width)return [...selected];
    }
  }
  return [...selected];
}
function search(settings,width,strict){
  let beam=[{sim:null,plan:[],history:[]}], count=0;
  for(let i=0;i<starts.length;i++){
    const states=[];
    for(const prev of beam)for(const p of [...starts[i],Infinity]){
      const sim=simulate({...settings,power:s=>s.progress>=p},prev.sim,edges[i+1]);
      const a=sim.summary, rider=sim.w.scooters[0]; count++;
      if(!a.stopMs || a.crash || (strict && (a.bump || a.cones)))continue;
      const history=prev.history.concat([[edges[i+1],a.stopMs,rider.charge,Math.round(rider.speed*2.25),a.batteries.length]]);
      states.push({sim,ms:a.stopMs,plan:prev.plan.concat(p),history});
    }
    if(!states.length)return {failedAt:edges[i+1],count};
    beam=prune(states,width);
  }
  const {ms,plan,history}=beam[0];
  const result=replay(plan,settings);
  assert.equal(result.summary.lap,ms);
  return {count,plan,history,summary:result.summary};
}
module.exports={base,search,replay,edges,starts,power};
if(require.main===module){
  const trials=[];
  for(const [name,settings] of [['fixed',base],['relaxed',{...base,turnTicks:4}],['wide',{...base,look:.35}],['slow',{...base,hairpin:1.5}]]){
    for(const [width,strict] of [[1,true],[36,true],[36,false]]){
      const result=search(settings,width,strict);
      trials.push({name,settings,width,strict,...result});
    }
  }
  console.log(JSON.stringify(trials));
}
