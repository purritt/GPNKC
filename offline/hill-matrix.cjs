const {simulate} = require('./trial.cjs');
const assert = require('node:assert/strict');
const base={firstEnd:40,early:.7,hairpin:2,firstAgain:73,delay:2.5,finalKicks:[6,15,156]};
const hills=[
  {from:652,to:975,charge:6,plans:[]},
  {from:980,to:1278,charge:6,plans:[]},
  {from:1278,to:1609.843,charge:4,plans:[]}
];
for(const a of [690,710,728,743])for(const b of [785,815,850,867,880]){
  hills[0].plans.push([`${a}/${b}`,{boost7:a,boost8:b}]);
}
hills[0].plans.push(['bank',{boost7:Infinity,boost8:867}]);
for(const a of [1014,1035,1060])for(const b of [1110,1130,1150,1165]){
  hills[1].plans.push([`${a}/${b}`,{boost10:a,boost11:b}]);
}
hills[1].plans.push(['bank',{boost10:Infinity,boost11:1165,bankBoth:true}]);
for(const p of [1330,1345,1352,1355,1357,1360,1363,1370,1386.281,1411.281,1430,1502]){
  hills[2].plans.push([`${p}`,{zone:p-1386.281}]);
}
hills[2].plans.push(['inside',{zone:'inside'}],['timer',{delay:2.5}]);
const cadences=[[0,0,1],[1,0,15],[1,0,30],[1,0,60]];
for(const [n,pause] of [[3,96],[4,120],[5,144],[6,156],[7,174]]){
  for(const gap of [14,15,16,18])for(const jitter of [-6,0,6])cadences.push([n,gap,pause+jitter]);
}
console.log('hill,boost,presses,gap_ticks,rest_ticks,ms,valid,charge_used,batteries,cones,contacts,jet_ticks,spent_seconds,zone_entry,zone_ms');
for(const [index,h] of hills.entries()){
  const init=simulate(base,null,h.from);
  const s=init.w.scooters[0];
  assert(s.stamina===1 && s.charge===0 && init.summary.stopMs);
  for(const [name,plan] of h.plans)for(const kicks of cadences){
    const result=simulate({...plan,kicks},init,h.to);
    const a=result.summary, picked=a.batteries.length-init.summary.batteries.length;
    const valid=a.stopMs && !a.bump && !a.crash && !a.cones && !a.jet && a.turbo===h.charge && picked*2===h.charge;
    console.log([index+1,name,...kicks,a.stopMs?a.stopMs-init.summary.ms:'',valid?1:0,a.turbo,picked,a.cones,a.bump,a.jet,a.spent,a.vin,a.zone||''].join(','));
  }
}
