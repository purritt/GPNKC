const assert=require('node:assert/strict');
const {roll,verify,restore,evolve,count,round}=require('./laps.cjs');
const {branches}=require('./results/turns-strict.json');
const previous=require('./results/attack-strict.json').clean;
assert(process.argv.includes('--strict'));
const summary=[];
const report=(tag,r)=>{
  if(!r)return;
  const row=[tag,Math.round(r.time),round(2.25*r.s.speed),r.s.charge,r.s.splits[3],count().tested];
  summary.push(row);console.error(row.join(' '));return r;
};
// Перебираем точку входа, длину торможения и положение на выходе совместно.
function sharpen(prev,parts,trials){
  const seed=[],ranges=[];
  function knob(base,span,step,min=-Infinity,max=Infinity){
    const k=seed.length;seed.push(base);ranges.push([Math.max(min,base-span),Math.min(max,base+span),step]);
    return v=>v[k];
  }
  const funcs=parts.map(p=>{
    const look=knob(p.look,.18,.01,.23,.87);
    const guides=p.guides.map(([x,y])=>knob(y,1.05,.05,-3.2,3.2));
    const lock=p.lock && {start:knob(p.lock.start,2.4,.05),brake:knob(p.lock.brake,4.2,.05),speed:knob(p.lock.speed,5,.1,3,17),gas:knob(p.lock.gas,25,1,7,79),hold:knob(p.lock.hold,24,1,18,89)};
    const boosts=p.boosts?.map((x,i)=>{
      if(i%2 || x===0)return ()=>x;
      if(p.until===211)return knob(x,33,.25,x<100?44:138,x<100?86:181);
      if(p.until===660)return knob(x,100,.25,i===0?426:522,i===0?455:616);
      return knob(x,16,.25,x,x+16);
    });
    return v=>{
      const out={...p,look:look(v),guides:p.guides.map(([x],i)=>[x,guides[i](v)])};
      if(lock){out.lock={sign:p.lock.sign};for(const k in lock)out.lock[k]=lock[k](v)}
      if(boosts)out.boosts=boosts.map(get=>get(v));
      return out;
    };
  });
  const results=evolve(ranges,[seed],v=>{
    let r=prev;
    for(const fn of funcs){r=roll(r,fn(v));if(!r)return}
    if(!r.s.taken.slice(0,parts.at(-1).collect).every(Boolean))return;
    const loss=Math.max(0,25/2.25-r.s.speed)**2/(2*3.84*25/2.25);
    r.cost=r.time+1000*loss;
    return r;
  },trials,16);
  return results[0]?.run;
}
function start(){
  const x=previous[0].sections;
  const a=report('hairpin1',sharpen(null,x.slice(0,2),3500));
  const b=[];
  for(const [id,{sections:s}] of branches.entries()){
    const y=report('hairpin2-'+id,sharpen(a,s.slice(2,4),2500));if(!y)continue;
    const z=report('hairpin3-'+id,sharpen(y,s.slice(4,6),3000));if(!z)continue;
    const r=report('straight-'+id,sharpen(z,[x[6]],1350));if(r)b.push(r);
  }
  b.push(restore(x.slice(0,7)));
  return b.sort((a,b)=>a.time-b.time);
}
function pulses(a){
  const ticks=[];let k=a[0];
  for(let i=1;i<a.length;i+=3){
    const [n,gap,rest]=a.slice(i,i+3);
    for(let j=0;j<n;j++){ticks.push(k);k+=j===n-1?rest:gap}
  }
  return ticks;
}
const bounds={
  7:[[695,754],[796,882],[872,928]],
  8:[[1022,1079],[1112,1174],[1203,1220]],
  9:[[1350,1385]],
  10:[[1502,1692]]
};
function refine(prev,p,i,trials,manual=false){
  const off=i===7 || i===9?2:0;
  const windows=bounds[i].slice(0,(p.boosts.length-off)/2);
  const ranges=[[.23,.65,.01],...windows.map(([lo,hi])=>[lo,hi,i===9?.05:.2])];
  const seed=[p.look,...windows.map((_,k)=>p.boosts[off+k*2])];
  const lane=seed.length;
  for(const [,y] of p.guides){seed.push(y);ranges.push([y-.6,y+.6,.025])}
  const legs=seed.length;
  if(i<10){
    ranges.push([0,i===9?0:52,1]);seed.push(p.series?.[0]??p.rhythm?.[3]??0);
    for(let j=0;j<(i===7?8:i===8?6:3);j++){
      const [n,f,r]=p.series?p.series.slice(1+j*3,4+j*3):p.rhythm;
      ranges.push([3,8,1],manual?[15,15,1]:[12,19,1],manual?[84,174,6]:[84,177,1]);
      seed.push(n,manual?15:f,manual?6*Math.round(r/6):r);
    }
  }
  const make=v=>{
    const boosts=p.boosts.slice();for(let j=1;j<lane;j++)boosts[off+2*(j-1)]=v[j];
    const section={...p,boosts,look:v[0],guides:p.guides.map(([x],j)=>[x,v[lane+j]])};
    if(i<10){
      const pattern=v.slice(legs);section.presses=pulses(pattern);section.series=pattern;delete section.rhythm;
    }
    const r=roll(prev,section);
    if(r && r.s.taken.slice(0,p.collect).every(Boolean))return r;
  };
  const seeds=[seed];
  if(i===7 || i===8){
    for(const [n,gap,rest,d] of [[5,15,144,0],[6,12,145,6],[4,12,120,0],[5,13,132,22]]){
      const b=seed.slice();b[legs]=d;
      for(let j=legs+1;j<b.length;j+=3)b.splice(j,3,n,manual?15:gap,rest);
      seeds.push(b);
    }
  }
  const pool=evolve(ranges,seeds,make,trials,18);
  return pool[0]?.run;
}
if(require.main===module){
  const early=start(),results=[];
  const climbs=[];
  for(const [k,r] of early.entries()){
    const a=refine(r,previous[0].sections[7],7,k<2?2600:900);
    if(a)climbs.push(report(`hill1-${k}`,a));
  }
  climbs.push(restore(previous[0].sections.slice(0,8)));
  const winner=climbs.sort((a,b)=>a.time-b.time)[0];
  for(const [i,p] of previous.entries()){
    const a=report('hill2-'+i,refine(winner,p.sections[8],8,1850));if(!a)continue;
    const b=report('zone-'+i,refine(a,p.sections[9],9,1450));if(!b)continue;
    const c=report('finish-'+i,refine(b,p.sections[10],10,1450));if(!c)continue;
    results.push(verify(c));
  }
  assert(results.length);
  results.sort((a,b)=>a.lap-b.lap);
  console.error('verified',results.map(x=>[x.lap,x.sectors,x.minGap,x.corrections]));
  console.log(JSON.stringify({version:11,count:count(),summary,clean:results},null,2));
}
module.exports={refine,pulses,sharpen};
