const assert=require('node:assert/strict');
const {physics:m,track:t,world,step}=require('./engine.cjs');
const {steer}=require('./trial.cjs');
const round=x=>Math.round(x*100)/100;
let tested=0,clean=0,seed=+process.env.SEED||4269;
const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
const pick=a=>a[Math.floor(rand()*a.length)];
const count=()=>({tested,clean});
const strict=process.argv.includes('--strict');
// При смене ближайшей ветки шпильки движок может поправить позицию без флага contact.
function clearance(s){
  const i=s.segment,x=s.x-t.x[i],y=s.y-t.y[i];
  const d=Math.min(t.segmentLength[i],Math.max(0,x*t.tangentX[i]+y*t.tangentY[i]));
  const width=t.halfWidth[i]+(t.halfWidth[(i+1)%t.count]-t.halfWidth[i])*d/t.segmentLength[i]-.3;
  const wx=x-d*t.tangentX[i],wy=y-d*t.tangentY[i];
  let gap=width-Math.sqrt(wx*wx+wy*wy);
  const p=s.progress;
  if(p>790 && p<956 || p>1531 && p<1597){
    const from=p<860?0:p<960?12:24;
    for(let n=from;n<from+12;n++){
      const a=s.x-t.cones[n].x,b=s.y-t.cones[n].y;
      gap=Math.min(gap,Math.sqrt(a*a+b*b)-.45);
    }
  }
  if(p>1386 && p<1456)for(const o of t.obstacles){
    const a=s.x-o.x,b=s.y-o.y;
    gap=Math.min(gap,Math.sqrt(a*a+b*b)-o.r-.3);
  }
  return gap;
}

// И в поиске, и в отдельной офлайн-вкладке решения принимает один пилот по текущему состоянию.
function pilot(p,m,t,steer,leg=0){
  const {from,to}=t.slowZone;
  const driver={guide:0},lock=p.lock;
  let steerKey=0,r=0,d=0,braked=false,turn=null,phase=0;
  const boosts=p.boosts||[],rhythm=p.rhythm||[];
  function next(s,tick,k){
    const x=s.progress;
    let keys=0;
    if(tick>=11){
      if(lock && turn==null && x>=lock.start)turn=k;
      if(turn!=null && k-turn<lock.hold){
        const age=k-turn;
        steerKey=age>=lock.ease && age<lock.ease+lock.pause ? 0 : lock.sign<0?m.y:m.F;
      }else if(k%(p.steerTicks??3)===0)steerKey=steer(s,p,driver);
      while(r<boosts.length && x>=boosts[r+1])r+=2;
      const power=x>=boosts[r]?m.N:0;
      if(lock && x>=lock.brake)braked=true;
      if(braked && (turn==null || k-turn<lock.gas)){
        keys=s.speed*2.25>lock.speed?m.G:s.speed*2.25<lock.speed-.5?m.$:0;
      }else if(!p.coastUntil || x>=p.coastUntil)keys=m.$|power;
      if(s.climbing && !(x>=from && x<=to)){
        if(p.presses){
          if(leg===p.presses[d]){keys|=m.o;d++}
        }else if(rhythm.length){
          const [n,interval,rest,delay=0]=rhythm;
          phase=(leg-delay)%((n-1)*interval+rest);
          if(leg>=delay && phase<=(n-1)*interval && phase%interval===0)keys|=m.o;
        }
        leg++;
      }else{leg=0;d=0}
      keys|=steerKey;
    }
    return keys;
  }
  return {next,get leg(){return leg},get turn(){return turn},get braked(){return braked}};
}

// Снимок хранит всё состояние физики; меняем только решения пилота после него.
function roll(prev,p,trace){
  tested++;
  const w=prev?structuredClone(prev.w):world(),s=w.scooters[0];
  const control=pilot(p,m,t,steer,p.continueRhythm?prev.leg:0),lock=p.lock;
  let k=0,time=0,ms,min=Infinity,jet=0;
  for(;s.progress<p.until && s.lapMs===null; k++){
    const tick=w.step-w.lightsOut,x=s.progress;
    if(k>6000 || x< -1 || tick>60*170)return null;
    const keys=control.next(s,tick,k),turn=control.turn;
    const q=s.charge,b=s.turbo,x0=s.x,y0=s.y;
    step(w,keys);
    if(s.contact || s.down || s.jumped || s.fallen.includes(true))return null;
    if(strict || trace){
      const dx=s.x-x0,dy=s.y-y0,drift=Math.abs(Math.sqrt(dx*dx+dy*dy)-Math.abs(s.speed/60));
      const gap=clearance(s);
      if(strict && (gap<.06 || drift>1e-7))return null;
      if(trace){
        trace.minGap=Math.min(trace.minGap,gap);
        if(drift>1e-7)trace.corrections++;
      }
    }
    if(s.inJet)jet++;
    if(control.braked)min=Math.min(min,s.speed*2.25);
    if(trace){
      m.a(trace.inputs,keys);
      const report=tag=>trace.events.push([tag,round((tick+1)/60),round(s.progress),round(s.speed*2.25),s.charge,round(s.stamina)]);
      if(!b && s.turbo)report('on');
      if(b && !s.turbo)report('off');
      if(s.charge>q)report('pickup');
      if(s.kickAge===0)report('E');
      if(lock && k===turn)report('turn');
      if(lock && k===turn+lock.gas && turn!=null)report('gas');
      if(lock && k===turn+lock.hold && turn!=null)report('release');
      if(trace.detail && (tick%12===0 || (s.inJet && tick%3===0)))report(s.inJet?'jet':'speed');
    }
    if(s.progress>=p.until)ms=1000*(tick+(p.until-x)/(s.progress-x))/60;
  }
  if(!ms || (p.collect && !s.taken[p.collect-1]))return null;
  clean++;
  time=s.lapMs??ms;
  return {w,s,time,jet,min,leg:control.leg,sections:prev?[...prev.sections,p]:[p]};
}
function verify(run,detail=false){
  const trace={events:[],inputs:[],detail,minGap:Infinity,corrections:0};
  let sim=null,jet=0;
  const turns=[];
  for(const p of run.sections){
    sim=roll(sim,p,trace);assert(sim);
    if(p.lock)turns.push(round(sim.min));
    jet+=sim.jet;
  }
  const {s,w}=sim;
  assert(s.lapMs && !s.jumped && s.reaction===11);
  assert(s.taken.length===14 && s.taken.every(Boolean));
  assert.equal(s.lapMs,run.time);assert.equal(s.splits.length,14);
  const replay=m.B(t,trace.inputs,w.lightsOut);
  m.z(t,replay,w.step-w.lightsOut);
  const copy=replay.world.scooters[0];
  assert.equal(copy.lapMs,s.lapMs);
  assert.deepEqual([...copy.splits],[...s.splits]);
  assert.deepEqual([...copy.taken],[...s.taken]);
  assert.deepEqual([...s.splits],[...run.s.splits]);
  const sectors=[s.splits[3],s.splits[8]-s.splits[3],s.lapMs-s.splits[8]];
  return {lap:s.lapMs,sectors,splits:s.splits,batteries:s.taken.length,contacts:0,cones:0,crashes:0,jet,minKmh:turns,minGap:trace.minGap,corrections:trace.corrections,events:trace.events,sections:run.sections};
}
function restore(sections){let sim=null;for(const p of sections){sim=roll(sim,p);assert(sim,`invalid at ${p.until}`)}return sim}

// Отбор по времени до заданной точки с дальнейшей мутацией параметров победителей.
function evolve(bounds,initial,evaluate,trials,width=25){
  let pool=[];
  const tryOne=vec=>{
    const run=evaluate(vec);if(!run)return;
    const cost=run.cost??run.time;
    if(pool.length>=width && cost>=pool[width-1].cost || pool.some(r=>r.cost===cost))return;
    pool.push({vec,run,cost});pool.sort((a,b)=>a.cost-b.cost);if(pool.length>width)pool.pop();
  };
  for(const v of initial)tryOne(v);
  for(let i=0;i<trials;i++){
    const fresh=!pool.length || rand()<(i<trials*.3?.32:.035);
    const a=pool.length && pool[Math.floor(rand()**2*pool.length)].vec;
    const b=pool.length && pick(pool).vec;
    const forced=Math.floor(rand()*bounds.length),scale=pick([.025,.06,.12,.24,.43]);
    const vec=bounds.map(([lo,hi,unit=.01],j)=>{
      let x;
      if(fresh)x=lo+rand()*(hi-lo);
      else if(j===forced || rand()<.2)x=a[j]+(rand()*2-1)*Math.max(unit,(hi-lo)*scale);
      else x=rand()<.13?b[j]:a[j];
      return +Math.max(lo,Math.min(hi,Math.round(x/unit)*unit)).toFixed(4);
    });
    tryOne(vec);
  }
  return pool;
}
module.exports={roll,verify,evolve,restore,count,pick,rand,round,pilot};
