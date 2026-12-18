const assert=require('node:assert/strict');
const {roll,verify,restore,rand,count}=require('./laps.cjs');
const {corner}=require('./hairpins.cjs');
const {track}=require('./engine.cjs');
const s=require('./results/finish.json').clean[0].sections;
assert(process.argv.includes('--strict'));
const spr=track.sprinklers[1],end=(3*spr.period-spr.offset+spr.on)*1000/60;
const base=restore(s.slice(0,3)),rows=[],examples={},groups={};
// Перед второй шпилькой состояние общее. Разброс выхода создают настоящие действия,
// а не изменение часов игры или координат самоката.
function second(){
  const gas=~~(23+rand()*65),hold=~~(35+rand()*56),speed=+(4+rand()*10).toFixed(1),brake=+(287+rand()*9).toFixed(1);
  const start=+(294+rand()*8).toFixed(1),look=+(.22+rand()*.65).toFixed(2);
  const r=roll(base,{...s[3],look,lock:{sign:1,speed,hold,gas,brake,start}});
  if(r && r.s.charge===120 && r.time>25800 && r.time<27550 && r.s.speed*2.25>=14)return r;
}
function approach(b,boost,coastUntil=0){
  const cfg={...s[4],boosts:boost?[boost,383]:[],coastUntil};
  const entrance=roll(b,{...cfg,until:spr.wetFrom});if(!entrance)return;
  const r=roll(b,cfg);if(!r || r.jet)return;
  const coast=coastUntil?(roll(b,{...cfg,until:coastUntil}).time-b.time):0;
  return {r,entry:Math.round(entrance.time),wet:r.s.wetTyres>0,coast:Math.round(coast)};
}
const starts=[];
for(let i=0;i<8000 && starts.length<42;i++){
  const b=second();if(!b)continue;
  const fast=approach(b,328.25),save=approach(b,0);
  if(!fast?.wet || !save || save.entry<30300 || save.entry>31950)continue;
  let coast;
  if(save.wet){
    for(let n=1;n<=16;n++){
      const a=approach(b,0,318+n);
      if(a && !a.wet && a.entry>=end+40){coast=a;break;}
    }
  }
  const group=!save.wet?'dry':coast?'coast':'tooEarly';
  if((groups[group]??0)>=16)continue;
  groups[group]=(groups[group]||0)+1;
  starts.push({b,group,options:{fast,save,...(coast?{coast}:{})}});
}
function exitSet(a){
  // Торможение на сухой и мокрой дороге разное. Равный бюджет поиска для каждого входа.
  const seeds=[[406.6,402.9,4.8,52,54,.72,2.65,-1.1,-2.38,2.7,.45]];
  return corner(a.r,2,1300,seeds).slice(0,10).map(p=>p.run.sections.at(-1));
}
function after(a,templates){
  let best;
  for(const cfg of templates){
    const r=roll(a.r,cfg);if(!r)continue;
    for(const look of [.31,.34,.36,.38,.41])for(const guides of [s[6].guides,undefined]){
      const z=roll(r,{...s[6],look,guides,boosts:[440,515,524,660]});
      if(!z || z.s.charge || !z.s.taken.slice(0,6).every(Boolean))continue;
      if(!best || best.time>z.time)best=z;
    }
  }
  return best;
}
function rest(r,look){
  const hill={...s[7],look,boosts:[730,783,874,977]};
  for(const p of [hill,s[8],s[9],{...s[10],look:.35}]){
    r=roll(r,p);if(!r || !r.s.taken.slice(0,p.collect).every(Boolean))return;
  }
  return r;
}
for(const {b,group,options} of starts){
  const templates=Object.values(options).flatMap(exitSet);
  const tr={inputs:[],events:[],minGap:Infinity,corrections:0};roll(base,b.sections.at(-1),tr);
  const pic=tr.events.find(e=>e[0]==='pickup');
  const row={group,pickup:pic.slice(1,4),arrival:Math.round(b.time),speed:+(2.25*b.s.speed).toFixed(1)};
  const candidates={};
  for(const [name,a] of Object.entries(options)){
    const r=candidates[name]=after(a,templates);
    row[name]={at345:a.r.s.splits[2],entry:a.entry,wet:a.wet,coast:a.coast,at660:r?Math.round(r.time):null};
  }
  rows.push(row);
  const alt=group==='coast'?'coast':'save';if(!candidates.fast||!candidates[alt])continue;
  for(const look of [.35,.36,.34,.37,.38,.33,.32,.39,.4]){
    const fast=rest(candidates.fast,look),other=rest(candidates[alt],look);
    if(!fast||!other)continue;
    row.laps=[fast.time,other.time];
    if(!examples[group])examples[group]={fast:verify(fast),other:verify(other)};
    break;
  }
}
function summary(values){
  values.sort((a,b)=>a-b);const q=f=>values[Math.round((values.length-1)*f)]??null;
  return {paired:values.length,faster:values.filter(x=>x<0).length,p10:q(.1),median:q(.5),p90:q(.9)};
}
const results={};
for(const g in groups){
  const set=rows.filter(r=>r.group===g),diff=(a,b)=>summary(set.filter(r=>r[a]?.at660 && r[b]?.at660).map(r=>r[a].at660-r[b].at660));
  results[g]={saveFast:diff('save','fast'),coastFast:diff('coast','fast'),coastSave:diff('coast','save'),finish:summary(set.filter(r=>r.laps).map(r=>r.laps[1]-r.laps[0]))};
}
console.log(JSON.stringify({version:11,units:'ms, alternative minus fast; groups by crossing with W only',end,groups,results,count:count(),rows,examples},null,2));
