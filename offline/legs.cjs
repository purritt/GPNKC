const {simulate} = require('./trial.cjs');
const {power,replay} = require('./energy.cjs');
const assert = require('node:assert/strict');
const trials = require('./results/energy.json');
const lead = trials.filter(a=>a.strict && a.summary?.lap).sort((a,b)=>a.summary.lap-b.summary.lap)[0];
const {plan,settings}=lead;
const controls={...settings,power:power(plan)};
const keys=['kicks','secondKicks','finalKicks'];
const prefixes=[652,980,1278].map(x=>simulate(controls,null,x));
function run(hill,pattern,extra={}){
  const cfg={...controls,[keys[hill]]:pattern,...extra};
  const a=simulate(cfg,prefixes[hill]).summary;
  return {pattern,ms:a.lap,spent:a.spent,kicks:a.kicks,clean:Boolean(a.lap && !a.bump && !a.cones && !a.crash),taken:a.batteries.length};
}
const rows=[];
for(let i=0;i<3;i++){
  assert.equal(run(i,settings[keys[i]]).ms,lead.summary.lap);
  for(const n of [3,4,5,6,7,8,9])for(const interval of [12,13,14,15,16,18,20])for(let rest=78;rest<=246;rest+=6){
    const measurement=run(i,[n,interval,rest]);
    rows.push({hill:i+1,...measurement});
  }
  for(const pattern of [[0,0,1],[1,0,12],[1,0,15],[1,0,30],[1,0,60]])rows.push({hill:i+1,...run(i,pattern)});
}
const best=rowsByHill=>rowsByHill.filter(x=>x.clean).sort((a,b)=>a.ms-b.ms)[0];
const summary=[];
for(let i=0;i<3;i++){
  const candidates=rows.filter(x=>x.hill===i+1), robust=[];
  for(const m of candidates){
    const [n,g,r]=m.pattern;
    if(g!==15 || n<3 || r<84 || r>240)continue;
    const near=candidates.filter(x=>x.pattern[0]===n && Math.abs(x.pattern[1]-g)<=1 && Math.abs(x.pattern[2]-r)<=6);
    if(near.length!==9 || !near.every(x=>x.clean))continue;
    const times=near.map(x=>x.ms).sort((a,b)=>a-b);
    robust.push({...m,median:times[4],worst:times[8]});
  }
  robust.sort((a,b)=>a.median-b.median||a.worst-b.worst);
  summary.push({fast:best(candidates),human:best(candidates.filter(x=>x.pattern[1]===15)),robust:robust.slice(0,8)});
}
const combined=[];
for(const type of ['fast','human','robust']){
  const choice=summary.map(s=>type==='robust'?s.robust[0]:s[type]);
  if(choice.some(c=>!c))continue;
  const selected=Object.fromEntries(keys.map((k,i)=>[k,choice[i].pattern]));
  const out=replay(plan,{...settings,...selected}).summary;
  combined.push({type,selected,out});
}
console.log(JSON.stringify({driver:lead.name,plan,settings,reference:lead.summary,summary,combined,rows}));
