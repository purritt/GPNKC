// Дух идёт по времени, подсказки — по позиции и ресурсам игрока, даже если он отстал.
function practiceGuide(m,t,line,log){
  const boosts=[],bursts=[],turns=[];
  const {from:sign,to:exit}=t.slowZone;
  line.forEach((p,k)=>{
    if(p.turbo){
      if(!line[k-1]?.turbo)boosts.push({start:p.progress});
      boosts.at(-1).end=p.progress;
    }
    if(p.kick){
      if(!bursts.length||k-bursts.at(-1).steps.at(-1)>=45)bursts.push({start:p.progress,steps:[]});
      const b=bursts.at(-1);b.steps.push(k);b.end=p.progress;
    }
    if((log[k]&m.G)&&!(log[k-1]&m.G)){
      let gas=k;
      while(log[gas]&m.G)gas++;
      const left=log[Math.floor((k+gas)/2)]&m.y;
      let steer=k;
      while(log[steer-1]&(left?m.y:m.F))steer--;
      turns.push({brake:k,steer,gas,dir:left?'← A':'D →'});
    }
  });
  const cells=t.batteries.map(b=>{
    const d=j=>(t.x[j]-b.x)**2+(t.y[j]-b.y)**2;
    let i=0;
    for(let j=1;j<t.count;j++)if(d(j)<d(i))i=j;
    const dx=b.x-t.x[i],dy=b.y-t.y[i];
    return {at:t.at[i]+dx*t.tangentX[i]+dy*t.tangentY[i],arrow:dy*t.tangentX[i]>dx*t.tangentY[i]?'→':'←'};
  });
  function route(s){
    const x=s.progress;
    const cell=cells.find((c,i)=>!s.taken[i]&&c.at>=x-.6&&c.at-x<24);
    if(cell)return 'АКБ '+cell.arrow+' · '+Math.max(0,Math.ceil(cell.at-x))+' м';
    if(x>=785&&x<844||x>=1516&&x<1593)return 'Проходы ← → ← →';
    if(x>=880&&x<952)return 'Проходы → ← → ←';
    if(x>1014&&x<1029)return 'После АКБ — в центр';
    if(x>1370&&x<1396)return 'Знак «10» · левее';
    if(x>=1396&&x<1423)return 'Препятствие · правее';
    if(x>=1423&&x<1449)return 'Препятствие · левее';
    return s.inJet?'Под струёй':s.wetTyres>0?'Мокрые шины':s.climbing?'Подъём':'Твоя траектория';
  }
  function reset(tick){
    for(const b of bursts)b.used=b.steps.filter(k=>k<tick).length;
  }
  function burstAt(s){
    return bursts.find(b=>s.progress>=b.start-Math.max(.4,s.speed*.22)&&s.progress<=b.end+6);
  }
  function step(s){
    if(s.kickAge!==0)return;
    const b=burstAt(s);
    if(b&&b.used<b.steps.length)b.used++;
  }
  function legs(s){
    const x=s.progress,v=Math.max(s.speed,1),b=burstAt(s);
    // inSlowZone описывает предыдущий шаг; на первом кадре за знаком уже можно толкаться.
    if(x>=sign&&x<exit)return {detail:'Отдых · на выходе E ×6'};
    if(s.climbing&&b&&b.used<b.steps.length){
      const n=Math.min(b.steps.length-b.used,Math.floor((s.stamina+.05)*10+1e-8));
      if(!n)return {detail:'Нет сил · отпусти E'};
      const wait=Math.max((m.t-s.kickAge)/m.A,(line[b.steps[b.used]].progress-x)/v);
      if(s.kickHeld)return {left:n,detail:'Отпусти E',go:true};
      if(wait>.23)return {left:n,detail:'Следующий через '+seconds(wait)};
      return {left:n,detail:wait>0?'Готовь E':'Жми E',go:true,beat:wait<=0};
    }
    const next=bursts.find(q=>q.start>x);
    if(next&&(next.start-x)/v<1.6)return {detail:'Готовь E ×'+next.steps.length+' · через '+seconds((next.start-x)/v)};
    if(s.climbing)return {detail:b?'Серия готова · отпусти E':'Отдых · копи силы'};
    return {detail:x>1590?'До финиша '+Math.ceil(t.length-x)+' м':'Держи газ'};
  }
  function seconds(n){return Math.max(0,n).toFixed(1).replace('.',',')+' с'}
  // Сопоставляем с ближайшим отрезком реальной траектории. В шпильках progress скачет,
  // а на линии старта рядом лежит конец круга, поэтому не годятся ни один таймер, ни один метр.
  const first=line.findIndex(Boolean);
  function target(s){
    let distance=Infinity,tick=first,speed=0;
    for(let i=first;i<line.length-1;i++){
      const a=line[i];
      if(Math.abs(a.progress-s.progress)>18)continue;
      const b=line[i+1],dx=b.x-a.x,dy=b.y-a.y,x=s.x-a.x,y=s.y-a.y;
      const f=Math.max(0,Math.min(1,(x*dx+y*dy)/(dx*dx+dy*dy||1)));
      const gap=a.progress+f*(b.progress-a.progress)-s.progress;
      const d=(x-f*dx)**2+(y-f*dy)**2+.02*gap*gap;
      if(d<distance){distance=d;tick=i+f;speed=a.speed+f*(b.speed-a.speed)}
    }
    const kmh=Math.round(22.5*speed)/10;
    return {tick,kmh,fast:Math.round(22.5*s.speed)/10>kmh};
  }
  function corner(s,near){
    for(const {brake,steer,gas,dir} of turns){
      if(near<steer-100||near>=gas+28)continue;
      const lead=.16+Math.max(0,s.speed-line[brake].speed)/(s.wetTyres>0?9.45:15.36);
      const wait=(brake-near)/m.A-lead;
      if(wait>1.3)continue;
      const target=m.J(line[gas].speed);
      if(near>=gas||wait<=0&&m.J(s.speed)<=target)return {action:'W · газ '+dir,detail:'На выходе выпрями руль'};
      if(wait>0)return {action:(near>=steer-8?dir+' · ':'')+'S через '+seconds(wait),detail:'Шпилька '+dir+' · до '+target+' км/ч'};
      return {action:'S · тормози '+dir,detail:'До '+target+' км/ч · затем W',color:'stop'};
    }
  }
  function cue(s,ref=target(s),bankTurns=false){
    const x=s.progress,v=Math.max(1,s.speed),hint=route(s);
    if(s.down)return {hint,action:'Падение',detail:'Выпрями руль · затем W',color:'stop'};
    const turn=corner(s,ref.tick);
    if(turn)return {hint,...turn};
    const effort=legs(s);
    const base={hint,action:effort.beat?'W + E · толкайся':'W · держи газ',...effort};
    if(x>=sign&&x<exit)return {...base,action:'W · зона 10'};
    if(x>=1187&&x<1207)return {...base,action:'Отпусти пробел',detail:'Сохрани АКБ на подъём'};
    if(x>=1207&&x<1289&&s.charge)return {...base,action:'W · сохрани турбо'};
    if(!s.charge)return base;
    if(bankTurns&&x>=246&&x<314&&s.taken[2]&&!s.taken[3]&&!s.turbo&&s.charge===2*m.A){
      return {...base,action:'W · копи турбо',detail:'После правого виража — АКБ слева'};
    }
    const pair=bankTurns&&x>=312&&x<385&&s.taken[2]&&s.taken[3]&&(s.charge>2*m.A||s.turbo);
    const boost=pair?{start:320}:boosts.find(b=>x<=b.end+3);
    if(!boost)return base;
    const wait=(boost.start-x)/v;
    if(wait>.17)return wait<=1.5?{...base,action:'Турбо через '+seconds(wait)}:base;
    const limit=x<sign&&x>1350?sign:x>1160&&x<1187?1187:Infinity;
    const available=Math.min(s.charge/m.A,(limit-x)/v);
    if(available<.15)return base;
    return {...base,action:(s.turbo?'Держи':'Жми')+' пробел · '+seconds(available),color:'turbo'};
  }
  return {reset,step,cue,target};
}
module.exports={practiceGuide};
