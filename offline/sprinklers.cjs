const assert=require('node:assert/strict');
const {roll,restore,verify,count}=require('./laps.cjs');
const {track}=require('./engine.cjs');
const refs=require('./results/finish.json').clean;
assert(process.argv.includes('--strict'));
const cases={},totals={},laps={};
function stat(values){
  const a=values.slice().sort((x,y)=>x-y),q=f=>a[Math.round(f*(a.length-1))]??null;
  return {n:a.length,win:a.filter(x=>x<0).length,tie:a.filter(x=>x===0).length,p10:q(.1),median:q(.5),p90:q(.9)};
}
function pair(name,a,b){
  if(!a||!b)return;
  const v=cases[name]??=[];
  v.push(Math.round(a.time-b.time));
}
function clean(a,n,skip=false){
  return !!a && !a.s.charge && a.s.taken.slice(0,n).every((v,i)=>skip&&i===7?!v:v);
}
function phase(base,frames){
  // Только сценарии от одной и той же точки. Цена задержки входит во время.
  // На верификацию полного круга такие снимки не передаём.
  return {...base,w:{...base.w,step:base.w.step+frames},time:base.time+1000*frames/60};
}
const s=refs[0].sections;
const lines=[s[0].guides,undefined,[[0,0],[24,0],[46,1.35],[66,.5],[85,0],[120,-.8],[140,-1.3],[155,0],[210,0],[240,0]]];
for(const guides of lines)for(let k=29;k<=88;k++){
  let ref;
  for(const x of [0,2,5,11,16,24,35,46]){
    const r=roll(null,{...s[0],look:k/100,guides,boosts:[x,128,151.75,206]});
    if(!clean(r,2))continue;
    if(x===0)ref=r;
    const p=totals['start'+x]??={clean:0,wet:0,jet:0,best:Infinity};
    p.clean++;if(r.s.wetTyres)p.wet++;if(r.jet)p.jet++;p.best=Math.min(p.best,Math.round(r.time));
    if(x)pair('start'+x,r,ref);
  }
}
// Оценки по изменению измеренной выносливости; это не наблюдения клавиатуры.
// Время начала подъёма на HUD минус половина интервала, кадры E от начала подъёма.
const samples=[
 [56.37,[49,69,81,98,166,196,208,394,414,426,443,549,569,581,598,735,747,764,892,904,922,1050,1069,1089,1148]],
 [56.07,[58,77,96,108,126,196,216,228,385,397,552,564,582,692,712,731,750,847,859,876,1002,1014,1034,1094,1123,1163]],
 [56.353,[38,67,79,96,116,175,195,207,350,362,380,479,519,531,648,667,697,844,873,960,980,992,1008,1038,1106,1136,1186]],
 [56.687,[38,57,69,96,115,175,205,217,320,369,381,537,556,576,705,734,754,773,785,803,1000,1019,1031,1127,1147,1176,1196,1216]],
 [56.953,[19,48,67,79,97,127,197,217,312,361,391,528,556,568,715,727,754,774,873,893,905,1050,1070,1138,1188,1217]],
 [56.32,[58,70,87,106,185,205,323,343,363,375,441,461,570,610,622,690,720,789,809,949,969,981,1106,1118,1205,1225,1244,1274]],
 [56.803,[0,12,29,48,127,146,175,373,393,413,502,521,549,587,617,724,744,794,814,893,913,1030,1042,1129,1141]],
 [56.853,[49,61,73,89,108,198,210,237,375,394,423,491,511,523,650,669,688,708,777,797,935,964,984,1003,1122,1142,1171,1183]],
 [56.603,[0,19,38,50,137,166,263,283,303,323,419,438,526,645,657,684,743,762,774,786,909,1008,1037,1076,1088,1234,1253]]
];
const approach=restore(s.slice(0,6)),bases={};
for(const x of [524,642,650,660]){
  const b=roll(approach,{...s[6],boosts:[442,520,x,660]});
  assert(b && b.s.taken.slice(0,6).every(Boolean));bases[x]=b;
}
const atHill=roll(bases[524],{...s[7],until:664.7,collect:0}).time/1000;
const bypass=s[7].guides.map(([x,v])=>[x,x===785?-1:x===762?-.3:v]);
const jet=track.sprinklers[2],dryTick=7*jet.period-jet.offset+jet.on;
assert.equal(dryTick,4070);
const options={};
for(const a of [692,710,723,730,740,750,760])for(const b of [787,795,804,811,818,874]){
  options[a+'-'+b]=[524,b===874?[a,783,874,977]:[a,783,b,870,874,977]];
}
for(const a of [775,785,790,800,818,874])options['bank7-'+a]=[524,a===874?[874,977]:[a,870,874,977]];
for(const a of [642,650,660])options['carry6-'+a]=[a,[660,686,725,783,874,977]];
for(const a of [699,710,720,730,740])options['double6-'+a]=[660,[a,783,874,977]];
for(const a of [723,745,760,775,800])options['skip8-'+a]=[524,[a,870,874,977],true];
const target='730-874';
const shortlist=[target,'730-818','730-795','730-804','730-811','692-795','740-795','740-874','bank7-785','carry6-650'];
function finish(r){
  if(!r)return;
  for(const p of [s[8],s[9],{...s[10],look:.35}]){
    r=roll(r,p);if(!r || !r.s.taken.slice(0,p.collect).every(Boolean))return;
  }
  if(clean(r,14))return r;
}
function compareFinish(results,group,full){
  const end={};
  for(const name of shortlist){
    const r=end[name]=finish(results[name]);
    if(!r)continue;
    pair(group+' '+name,r,end[target]);
    if(full && (!laps[name]||r.time<laps[name].lap)){
      const verified=verify(r);
      assert(verified.corrections===0 && verified.minGap>=.06);
      laps[name]=verified;
    }
  }
}
for(const [id,[arrival,presses]] of samples.entries())for(const delta of [-15,0,15])for(const look of [.32,.34,.36,.37,.38,.4,.42,.44]){
  const offset=Math.round((arrival-atHill)*60)+delta;
  const run=(name,delay=0,until=977)=>{
    const [base,boosts,skip]=options[name],cfg={...s[7],look,presses,boosts,until,collect:0};
    if(skip)cfg.guides=bypass;
    const r=roll(phase(bases[base],offset+delay),cfg);
    if(until<977)return r;
    if(clean(r,9,skip))return r;
  };
  const ref=run(target),results={};
  for(const name in options){
    const a=results[name]=name===target?ref:run(name);
    const p=totals[name]??={trials:0,clean:0,jet:0,exposure:0};p.trials++;
    if(!a)continue;
    p.clean++;if(a.jet)p.jet++;p.exposure+=a.jet;
    pair(name,a,ref);
    if(id===8)pair('latest '+name,a,ref);
    if(id>=6)pair('evening '+name,a,ref);
    if(ref)pair((ref.jet?'on ':'off ')+name,a,ref);
  }
  if(ref)compareFinish(results,'phase to finish',false);
  // Человеческие серии. Пауза считается от последнего E; небольшие отклонения
  // в темпе, начале, длительности паузы и точках турбо не привязаны к лучшему кругу.
  for(const [n,pause] of [[3,105],[3,120],[4,120],[4,135],[4,150],[5,135],[5,150],[5,165],[6,165],[6,180],[7,195]]){
    const rhythm=[n,15+delta/15,pause+((id+Math.round(look*100))%3-1)*6,6+id%3*9];
    const y=795+((id+Math.round(look*100))%3-1)*4;
    const choices={base:[730,783,874,977],early:[693+delta/5,783,y,870,874,977],split:[730,783,y,870,874,977]};
    let normal;
    for(const [mode,boosts] of Object.entries(choices)){
      const label=`rhythm ${n} ${pause} ${mode}`;
      const p=totals[label]??={trials:0,clean:0};p.trials++;
      const r=roll(phase(bases[524],offset),{...s[7],look,presses:null,rhythm,boosts});
      if(!clean(r,9))continue;
      p.clean++;if(mode==='base')normal=r;
      pair(label,r,ref);pair('same E '+label,r,normal);
      if(id>=6)pair('evening '+label,r,ref);
    }
  }
  for(const name of ['730-874','730-818','730-787','730-795','740-795','750-795','bank7-790','skip8-730']){
    pair('vs 818 '+name,results[name],results['730-818']);
    pair('vs 740 '+name,results[name],results['740-874']);
  }
  if(ref?.jet){
    const near=run(target,0,783);
    if(near){
      const wait=Math.max(0,dryTick+1-Math.floor(near.time*.06));
      const delayed=run(target,wait);
      if(delayed && !delayed.jet){
        pair('wait for jet',delayed,ref);
        pair('wait '+(wait<=15?'up to .25':wait<=30?'.25-.5':wait<=60?'.5-1':'>1'),delayed,ref);
      }
    }
  }
}
// Вне подбора по телеметрии: разные ритмы и небольшие отклонения точек разгона.
// Для полных кругов используем только исходное время с реального старта симулятора.
for(const ref of refs)for(const d of [0,6,12,18])for(const look of [.32,.34,.36,.37,.38,.4,.42,.44]){
  const results={};
  for(const name of shortlist){
    const [base,boosts]=options[name];
    const r=roll(bases[base],{...ref.sections[7],look,presses:ref.sections[7].presses.map(v=>v+d),boosts});
    if(clean(r,9))results[name]=r;
    pair('fast '+name,results[name],results[target]);
  }
  compareFinish(results,'fast to finish',true);
}
assert(laps[target] && laps['730-795']);
const summary=Object.fromEntries(Object.entries(cases).map(([k,a])=>[k,stat(a)]));
console.log(JSON.stringify({version:11,units:'ms, alternative minus 730-874 unless marked',count:count(),atHill,totals,cases:summary,laps},null,2));
