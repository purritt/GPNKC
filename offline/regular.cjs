const assert=require('node:assert/strict');
const {roll,verify,restore,evolve,count}=require('./laps.cjs');
const {sections}=require('./results/polish.json').clean[0];
assert(process.argv.includes('--strict'));
const start=restore(sections.slice(0,7));
function regular(i,n,rest,look,boosts){
  const {series,presses,...p}=sections[i];
  return {...p,rhythm:[n,15,rest],look,boosts};
}
function part(prev,p){
  const s=roll(prev,p);
  return s && s.s.taken.slice(0,p.collect).every(Boolean)?s:null;
}
function optimize(prev,i){
  const p=sections[i];
  const bounds=[[3,7,1],[90,168,6],[p.look-.07,p.look+.07,.01]];
  if(i===7)bounds.push([715,752,.5],[803,836,.5],[872,914,.5]);
  if(i===8)bounds.push([1027,1079,.5],[1121,1173,.5],[1203,1220,.5]);
  if(i===9)bounds.push([1351,1360,.25]);
  const initial=[];
  for(let n=3;n<=7;n++)for(let r=90;r<=168;r+=6)initial.push([n,r,p.look,...p.boosts.filter((_,k)=>k%2===0).slice(i===8?0:1)]);
  const runs=evolve(bounds,initial,([n,r,look,a,b,c])=>{
    const boosts=i===7?[a,783,b,870,c,977]:i===8?[a,1109,b,1202,c,1264]:[a,1450];
    const sim=part(prev,regular(i,n,r,look,boosts));
    if(!sim || i!==9)return sim;
    return part(sim,{...sections[10],rhythm:[n,15,r],continueRhythm:true});
  },i===7?2500:1450,24);
  assert(runs.length,`no clean trial at ${i}`);
  return runs;
}
function ride(parts){let a=start;for(const p of parts){a=part(a,p);if(!a)return null}return a}
function check(r){
  const results=[];
  for(let hill=0;hill<3;hill++){
    const values=[];
    for(const f of [-1,0,1])for(const shift of [-6,0,6]){
      const opts=r.sections.slice(7).map((p,i)=>{
        if(Math.min(i,2)!==hill)return p;
        return {...p,rhythm:[p.rhythm[0],15+f,p.rhythm[2]+shift]};
      });
      const sim=ride(opts);values.push(sim?.time??null);
    }
    results.push(values);
  }
  return results;
}
const first=optimize(start,7);
const second=optimize(first[0].run,8);
const final=optimize(second[0].run,9);
const verified=final.slice(0,4).map(x=>verify(x.run));
const sensitivity=check(verified[0]);
console.error(verified[0].lap,verified[0].sectors,verified[0].minGap,verified[0].corrections,verified[0].sections.slice(7).map(p=>[p.rhythm,p.boosts]));
console.error('strict full laps per hill',sensitivity.map(v=>v.filter(Boolean).length));
console.log(JSON.stringify({version:11,count:count(),clean:verified,sensitivity},null,2));
