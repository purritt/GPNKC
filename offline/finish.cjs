const assert=require('node:assert/strict');
const {roll,verify,restore,count}=require('./laps.cjs');
const {refine}=require('./polish.cjs');
const candidates=require('./results/repeat.json').clean;
const clean=[];
for(const regular of [false,true]){
  const base=candidates.find(x=>x.regular===regular),p=base.sections;
  let best=restore(p);assert.equal(base.lap,best.time);
  const saved=restore(p.slice(0,10));
  const a=refine(restore(p.slice(0,7)),p[7],7,1800,regular);
  const b=a && refine(a,p[8],8,1450,regular);
  const c=b && refine(b,p[9],9,1200,regular);
  const sweeps=[];
  for(const entry of [saved,c].filter(Boolean)){
    const tuned=refine(entry,p[10],10,1200,regular);
    if(!tuned)continue;
    for(const end of [p[10],tuned.sections.at(-1)]){
      const times=[];
      for(let d=1502;d<1700;d+=.5){
        const r=roll(entry,{...end,boosts:[d,end.until]});
        if(!r || !r.s.taken.every(Boolean))continue;
        times.push([d,r.time]);
        if(r.time<best.time)best=r;
      }
      sweeps.push(times);
    }
    if(tuned.time<best.time)best=tuned;
  }
  const lap=verify(best);
  if(regular)for(const s of lap.sections.slice(7,10))assert(s.series.every((v,k)=>k%3!==2 || v===15));
  console.error(regular?'4 Hz':'variable',lap.lap,lap.sectors,lap.minGap,lap.corrections,lap.batteries,lap.events.filter(v=>v[0]==='on').map(v=>v[2]));
  clean.push({regular,...lap,sweeps});
}
clean.sort((a,b)=>a.lap-b.lap);
console.log(JSON.stringify({version:11,count:count(),clean},null,2));
