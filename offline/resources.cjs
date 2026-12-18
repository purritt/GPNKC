const assert = require('node:assert/strict');
const {roll, restore, verify, count} = require('./laps.cjs');
const refs = require('./results/finish.json').clean;
assert(process.argv.includes('--strict'));
const cases = {}, runs = {}, best = {};
const passes = (r,n) => r && r.s.taken.slice(0,n).every(Boolean);
const times = (a,b) => Math.round(a.time-b.time);
function pair(label,a,b) {
  const p = cases[label] ??= {trials:0,a:0,b:0,delta:[]};
  p.trials++; if(a)p.a++; if(b)p.b++;
  if(a && b)p.delta.push(times(a,b));
}
function record(label,r) {
  if(!r)return;
  runs[label]=(runs[label]||0)+1;
  if(!best[label] || best[label].time > r.time)best[label]=r;
}
function section(prev,cfg,n) {
  if(!prev)return null;
  const r=roll(prev,cfg);
  return passes(r,n)?r:null;
}
function bursts(delay,counts,spacing,rests) {
  const presses=[];
  counts.forEach((n,j)=>{
    for(let i=0;i<n;i++)presses.push(delay+i*spacing);
    delay+=(n-1)*spacing+rests[j%rests.length];
  });
  return presses;
}
// Меняем только момент турбо или ритм E. В каждой паре одни и те же фаза поливалки на входе,
// руление, остальные команды и число подборов. Сравнение на 977 м — уже после обеих змеек.
for(const ref of refs) {
  const s=ref.sections, base=restore(s.slice(0,7)), h=s[7];
  for(const look of [.34,.36,.37,.38,.4,.42]) for(const x of [722,727,732])
  for(const d of [0,6,12,18]) for(const spacing of [12,14,15,16]) for(const pause of [-6,0,6]) {
    const rests=[108,132,120,126,114,108].map(t=>t+pause);
    const kicks=bursts(d,[5,4,4,3,4,4,3],spacing,rests);
    const test=(y,presses=kicks)=>section(base,{...h,look,boosts:[x,783,y,977],presses},9);
    const early=test(818),middle=test(834),late=test(848),double=test(874);
    pair('H1 848 vs 818',late,early);pair('H1 834 vs 818',middle,early);pair('H1 874 vs 818',double,early);
    pair('H1 874 vs 848',double,late);
    if(pause===0) {
      const spill=kicks.slice();for(let i=spill.at(-1)+spacing;i<1350;i+=spacing)spill.push(i);
      pair('H1 extra E near crest vs stop',test(818,spill),early);
      // Одна пропущенная клавиша у воды и возможность закончить серию позже.
      for(const i of [15,19,23]) {
        const missed=kicks.filter((_,k)=>k!==i);
        const delayed=kicks.slice();delayed[i]+=24;
        const extra=kicks.slice();extra.splice(i+1,0,kicks[i]+spacing);
        const skip=test(818,missed);
        pair(`H1 skip ${i+1} vs plan`,skip,early);
        pair(`H1 late ${i+1} vs skipped`,test(818,delayed),skip);
        pair(`H1 extra after ${i+1} vs plan`,test(818,extra),early);
        if(i===19)pair('H1 874 vs 818 after missing 20',test(874,missed),skip);
      }
      for(const mark of [811,823,828,838,858,867,881])pair(`H1 ${mark} vs 874`,test(mark),double);
      const less=bursts(d,[4,3,3,2,3,3,2],spacing,rests.map(t=>t+spacing));
      pair('H1 one fewer per burst vs plan',test(818,less),early);
      pair('H1 nonstop E vs plan',test(818,Array.from({length:105},(_,i)=>d+i*spacing)),early);
      pair('H1 fixed 5, rest 2.25s vs plan',test(818,bursts(d,Array(9).fill(5),spacing,[135])),early);
    }
    if(spacing===15)pair('H1 5Hz vs 4Hz fixed starts',test(818,bursts(d,[5,4,4,3,4,4,3],12,rests.map((t,i)=>t+3*([5,4,4,3,4,4][i]-1)))),early);
    for(const [name,r] of Object.entries({early,middle,late,double})) {
      record('hill_'+name,r);
      if(!r)continue;
      const b=section(r,s[8],12),c=section(b,s[9],13);
      const finish=section(c,s[10],14);
      record('lap_'+name,finish);
    }
  }
  // Непрерывный расчёт до финиша. Вариант keep отпускает пробел до АКБ №12,
  // chain едет с тем же газом, не отпуская пробел при подборе.
  const z=restore(s.slice(0,8));
  for(const first of [1039,1043,1048]) for(const x of [1156,1160,1164,1167])
  for(const d of [0,5,10,15]) for(const look of [.39,.4,.41,.42]) {
    const before=end=>section(z,{...s[8],look,presses:s[8].presses.map(t=>t+d),boosts:[first,1109,x,end]},12);
    const keep=before(1201),chain=before(1264);
    if(keep && keep.s.charge!==120 || chain && chain.s.charge!==0)continue;
    pair('H2 chain vs keep at 1264',chain,keep);
    for(const sign of [1355,1359,1363])for(const offset of [0,8]) {
      const cfg={...s[9],presses:s[9].presses.map(t=>t+offset),boosts:[1289,1327,sign,1450]};
      const a=section(chain,cfg,13),b=section(keep,cfg,13);
      pair('H3 chain vs keep at 1462',a,b);
      if(sign===1355)for(const y of [1348,1359,1363,1371]){
        const atY=section(keep,{...cfg,boosts:[1289,1327,y,1450]},13);
        pair(`H3 ${y} vs 1355 at 1462`,atY,b);
      }
      if(!a && !b)continue;
      for(const finishLook of [.36,.38,.4,.42,.44]) {
        const last={...s[10],look:finishLook};
        const fa=section(a,last,14),fb=section(b,last,14);
        pair('lap chain vs keep',fa,fb);
        record('lap_chain',fa);record('lap_keep',fb);
      }
    }
  }
  const final=restore(s.slice(0,10));
  for(const look of [.34,.35,.36,.37,.38,.39,.4,.41,.42,.43,.44])for(const x of [1597,1601,1605,1610,1625]) {
    const last=(end,rhythm=s[10].rhythm)=>section(final,{...s[10],look,boosts:[x,end],rhythm},14);
    const held=last(s[10].until);
    pair('last: release after 15m vs hold',last(x+15),held);
    if(x===1597)pair('last: boost at 1503 vs 1597',section(final,{...s[10],look,boosts:[1503,1729]},14),held);
    record('lap_finish',held);
  }
}
for(const p of Object.values(cases)) {
  const v=p.delta.sort((a,b)=>a-b);delete p.delta;
  const q=f=>v[Math.round((v.length-1)*f)]??null;
  Object.assign(p,{paired:v.length,firstFaster:v.filter(x=>x<0).length,tied:v.filter(x=>!x).length,p10:q(.1),median:q(.5),p90:q(.9)});
}
const laps={};
for(const [label,r] of Object.entries(best))if(label.startsWith('lap_')){
  const lap=verify(r);assert(lap.minGap>=.06 && lap.corrections===0 && lap.batteries===14);
  laps[label]=lap;
}
assert(Object.keys(laps).length);
console.log(JSON.stringify({version:11,units:'ms, first minus second',count:count(),runs,cases,laps},null,2));
