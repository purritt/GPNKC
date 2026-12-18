const assert=require('node:assert/strict');
const {roll,verify,restore,count,rand,pick}=require('./laps.cjs');
const initial=require('./results/finish.json').clean[0];
assert(process.argv.includes('--strict'));
const source=process.argv[3]?require('./results/'+process.argv[3]).clean[0]:initial;
const budget=+(process.env.BUDGET||1),s=source.sections;
assert.equal(verify(restore(s)).lap,source.lap);
const log=[];
// Сравниваем выходы после шпильки с учётом времени разгона на следующей прямой.
function cost(r){
  const dv=Math.max(0,25/2.25-r.s.speed);
  return r.time+1000*dv*dv/(2*3.84*25/2.25);
}
function change(p,i){
  const a={...p},u=rand();
  const delta=(m,unit)=>Math.round((rand()<.5?-1:1)*(.02+rand()**2)*m/unit)*unit;
  const move=(x,m,unit,low=-Infinity,high=Infinity)=>+Math.min(high,Math.max(low,x+delta(m,unit))).toFixed(4);
  if(u<.045)a.steerTicks=pick([1,2,3,4,5]);
  else if(u<.13)a.look=move(p.look,.16,.005,.2,.96);
  else if(p.lock && u<.66){
    const k=pick(['brake','start','speed','gas','hold','ease','pause','gas','speed']);
    const l=a.lock={ease:20,pause:0,...p.lock};
    if(k==='speed')l.speed=move(l.speed,3,.05,3,18);
    else if(k==='brake'||k==='start')l[k]=move(l[k],2,.025);
    else if(k==='pause')l.pause=move(l.pause,10,1,0,20);
    else l[k]=move(l[k],k==='ease'?28:16,1,1,95);
  }else if(p.boosts && u<(i>=7?.29:.38)){
    const ranges={0:[[2,44,74],[4,139,189]],2:[[0,255,269]],4:[[0,318,365]],6:[[0,426,477],[2,522,624]],7:[[2,690,762],[4,785,870],[6,872,923]],8:[[0,1014,1082],[2,1110,1170]],9:[[0,1264,1299],[2,1331,1386]],10:[[0,1502,1691]]};
    const [j,l,h]=pick(ranges[i]);a.boosts=p.boosts.slice();a.boosts[j]=move(a.boosts[j],(h-l)*.44,.05,l,h);
  }else if(i>=7 && i<=9 && u<.59){
    // Отдельные толчки могут отличаться по интервалу внутри серии, до и после ограничения.
    a.presses=p.presses.slice();delete a.series;
    const j=Math.floor(rand()*(Math.min(a.presses.length,i===7?29:i===8?24:15)));
    let last=j;const kind=rand();
    if(kind<.28)last=a.presses.length-1;
    else if(kind<.72)while(last+1<a.presses.length && a.presses[last+1]-a.presses[last]<55)last++;
    const d=move(0,last===j?7:21,1,j===0?-a.presses[j]:12+a.presses[j-1]-a.presses[j],a.presses[last+1]==null?100:a.presses[last+1]-a.presses[last]-12);
    for(let n=j;n<=last;n++)a.presses[n]+=d;
  }else{
    const j=Math.floor(rand()*p.guides.length),[x,y]=p.guides[j];
    a.guides=p.guides.slice();a.guides[j]=[x,move(y,.95,.025,-3.6,3.6)];
    if(j>0 && j+1<a.guides.length && rand()<.15)a.guides[j][0]=move(x,2,.25,p.guides[j-1][0]+1,p.guides[j+1][0]-1);
  }
  return a;
}
function segment(base,from,to,tries,alternatives=[]){
  const pool=[];
  function test(parts){
    let r=base;
    for(const p of parts){r=roll(r,p);if(!r)return;}
    if(!r.s.taken.slice(0,parts.at(-1).collect).every(Boolean))return;
    if([6,7,9,10].includes(to)&&r.s.charge!==0 || to===8 && r.s.charge!==120)return;
    const score=cost(r);
    if(pool.length>=14 && score>=pool.at(-1).score || pool.some(q=>Math.abs(score-q.score)<.00001))return;
    // Самая короткая линия к 660 м иногда запирает пилота у левого края перед АКБ.
    if(process.env.EXIT_TEST && to===6 && !roll(r,{...s[7],until:702,collect:7}))return;
    pool.push({r,parts,score});pool.sort((a,b)=>a.score-b.score);if(pool.length>14)pool.pop();
  }
  const seeds=[s.slice(from,to+1),...alternatives];seeds.forEach(test);
  for(let n=0;n<tries*budget;n++){
    const parts=(pool.length&&rand()>.09?pool[Math.floor(rand()**2.5*pool.length)].parts:pick(seeds)).slice();
    const edits=1+Math.floor(rand()**2*(pool.length?4:9));
    for(let j=0;j<edits;j++){
      const idx=Math.floor(rand()*parts.length);parts[idx]=change(parts[idx],idx+from);
    }
    test(parts);
  }
  const r=pool[0]?.r;
  if(r){const line=[to,Math.round(r.time),+(r.s.speed*2.25).toFixed(1),count().tested];log.push(line);console.error(...line);}
  return r;
}
let best=source;
function keep(r){
  if(!r||r.time>=best.lap)return;
  best=verify(r);assert(!best.corrections && best.minGap>=.06);
  console.error('verified',best.lap,best.sectors,best.batteries,best.minGap);
}
// Не списываем старый результат, если выигрыш на отдельном участке пропал к финишу.
const roots=s.map((_,i)=>i?restore(s.slice(0,i)):null);
let r=segment(null,0,1,6300);
r=segment(r,2,3,6500)??restore(s.slice(0,4));
r=segment(r,4,5,8800)??roots[6];
r=segment(r,6,6,2900)??roots[7];
for(const i of [7,8,9,10]){
  const extra=[];
  if(i===7){
    extra.push([{...s[7],boosts:[681,688,730,783,874,874,874,977]}]);
    if(process.env.EXIT_TEST)for(const look of [.32,.34,.36,.38,.4,.42])extra.push([{...initial.sections[7],look}]);
  }
  if(i===10)for(const look of [.32,.34,.35,.36,.38,.39])extra.push([{...s[i],look}]);
  const next=segment(r,i,i,i===7?4900:3400,extra);
  if(i===10)keep(next);
  r=next??roots[i+1];
}
keep(segment(roots[10],10,10,2200));
assert.deepEqual(verify(restore(best.sections)).splits,best.splits);
console.log(JSON.stringify({version:11,from:source.lap,log,count:count(),clean:[best]},null,2));
