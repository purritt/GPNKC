const {physics:m,track:t,world,step} = require('./engine.cjs');
const assert = require('node:assert/strict');
const {from,to} = t.slowZone;
const kmh = v => v*3.6/1.6;
const round = v => +v.toFixed(2);

// Боковые ориентиры по ходу движения: минус слева, плюс справа. Центр оставляем для остальных участков.
const guides = [[0,0],[24,0],[44,1.35],[47,1.35],[60,0],[100,0],[131,-1],[140,-1.35],[150,0],
  [234,0],[242,0],[249,.7],[251,.7],[259,0],[305,0],[312,-1.2],[314,-1.2],[328,0],
  [360,0],[375,.9],[390,0],[414,0],[420,1.4],[422,1.4],[430,0],[506,0],[522,-1.35],[538,0],
  [672,0],[690,1.35],[706,0],[765,0],[785,1.25],[798,-1.2],[812,1.2],[826,-1.2],[840,1.2],[850,0],
  [867,2],[875,1.95],[886,0],[900,1.2],[916,-1.2],[932,1.2],[948,-1.2],[964,0],
  [1001,0],[1009,2.4],[1016,2.4],[1026,0],[1092,0],[1110,-1.35],[1128,0],[1188,0],[1204,-1.4],[1224,0],
  [1310,0],[1330,1.4],[1349,0],[1366,0],[1394,-.4],[1420,.4],[1446,-.4],[1470,0],
  [1489,0],[1499,2.4],[1505,2.15],[1517,0],[1540,-1.2],[1556,1.2],[1572,-1.2],[1588,1.2],[1604,0],[t.length,0]];

function steer(s, cfg, driver) {
  const line=cfg.guides??guides;
  const v=s.speed;
  const d=s.along+(cfg.look??.32)*v+1.4;
  if(d>=t.length) return 0;
  let i=s.segment;
  while(i+1<t.count && t.at[i+1]<d) i++;
  while(driver.guide<line.length-2 && d>line[driver.guide+1][0]) driver.guide++;
  while(driver.guide>0 && d<line[driver.guide][0]) driver.guide--;
  const [a,u]=line[driver.guide], [b,w]=line[driver.guide+1];
  let offset=u+(w-u)*(d-a)/(b-a);
  if (cfg.line && d>1349 && d<1394) offset+=cfg.line*Math.max(0,1-Math.abs(d-1366)/16);
  if (cfg.early && d>50 && d<86) offset+=cfg.early*Math.max(0,1-Math.abs(d-67)/14);
  if (cfg.skip && d>974 && d<1030) offset=0;
  if (cfg.skipLast && d>1470 && d<1517) offset=0;
  const x=t.x[i]+(d-t.at[i])*t.tangentX[i]-offset*t.tangentY[i]-s.x;
  const y=t.y[i]+(d-t.at[i])*t.tangentY[i]+offset*t.tangentX[i]-s.y;
  const angle=Math.atan2(s.headingX*y-s.headingY*x,s.headingX*x+s.headingY*y);
  const lag=s.steer*Math.abs(s.steer)*.0625*Math.min(v/1.5,11.776/v);
  const delta=angle-lag;
  return delta>.006?m.F:delta<-.006?m.y:0;
}

const turns=[[235,244,11],[299,307,12],[408.5,417,12],[998,1010,23],[1482,1494,23],[1664,1676,24]];
function motor(s,cfg,driver,time){
  const p=s.progress;
  for(const [a,b,k] of turns){
    if(p>b || p<a-28)continue;
    const adjust=k<=12?(cfg.hairpin??0):0;
    const target=(k+adjust)*(s.wetTyres>20?.85:1)/2.25;
    const brake=10.752*(1-.55*Math.min(1,s.wetTyres/30));
    if (s.speed>target && (p>=a || (s.speed**2-target**2)/(2*brake)>=a-p)) return m.G;
    if(p>=a && s.speed>target-.25) return 0;
  }
  if(cfg.power) return m.$ | (cfg.power(s) ? m.N : 0);
  let boost;
  if(p<1330) boost=(p<(cfg.firstEnd??90) || p>=(cfg.firstAgain??140) && p<(cfg.secondEnd??204)
    || p>=249 && p<282 || p>=313 && p<360 || p>=421 && p<485 || p>=522 && p<610
    || p>=(cfg.boost7??728) && p<776 || p>=(cfg.boost8??850) && p<975
    || p>=(cfg.boost10??1014) && p<1105 || p>=(cfg.boost11??1105) && p<(cfg.bankBoth?1274:1200)
    || p>=1204 && p<1274);
  else if(p>=1480) boost=p>=(cfg.last??1502);
  else if(cfg.delay!=null) boost=time-driver.battery>=Math.round(cfg.delay*60);
  else if(cfg.zone==='inside') boost=p>=from && (kmh(s.speed)<=10.01 || s.turbo || p>to);
  else boost=p>=from+(cfg.zone??-30);
  return m.$ | (boost?m.N:0);
}

function controls(s,cfg,driver,time) {
  if(time<(cfg.reaction??11)) return 0;
  if(s.taken[12] && driver.battery==null)driver.battery=time;
  const throttle=motor(s,cfg,driver,time);
  const climbing=s.climbing && (cfg.kickInZone || !(s.progress>=from && s.progress<=to));
  const [n,interval,rest] = (s.progress>1288 && cfg.finalKicks)
    || (s.progress>990 && s.progress<1288 && cfg.secondKicks) || cfg.kicks || [5,15,144];
  const period=(n-1)*interval+rest;
  const delay=cfg.kickDelay?.[s.progress<980?0:s.progress<1288?1:s.progress<to?2:3]??0;
  const phase=(driver.hill-delay)%period;
  const kick=climbing && driver.hill>=delay && n>0 && (phase===0 || (phase<=(n-1)*interval && phase%interval===0));
  driver.hill=climbing ? driver.hill+1 : 0;
  if(time%(cfg.turnTicks??3)===0) driver.steer=steer(s,cfg,driver);
  return throttle | driver.steer | (kick?m.o:0);
}

function simulate(cfg={}, init, stop=t.length, trace=false) {
  const w=init?structuredClone(init.w):world();
  const driver=init?{...init.driver}:{guide:0,hill:0,steer:0};
  const s=w.scooters[0], log=[], events=[];
  let entry,exit,vin,spent=0,turbo=0,bump=0,crash=0,kicks=0,lastContact=0,margin=Infinity;
  let boostAt,boostDelay,sectorBattery,zoneBattery,stopMs,jet=0;
  const marks=[...t.checkpoints,1330,1356,1366,from,to,1470,1502,1609,t.length].sort((a,b)=>a-b);
  let next=marks.findIndex(p=>p>s.progress);
  while(w.step-w.lightsOut<60*230 && s.lapMs===null && s.progress<stop){
    const time=w.step-w.lightsOut,buttons=controls(s,cfg,driver,time);
    const p=s.progress,q=s.charge;
    step(w,buttons);
    if(s.taken[12] && zoneBattery==null)zoneBattery=s.charge;
    if(p>=1330 && s.turbo && boostAt==null){boostAt=p;boostDelay=(time-driver.battery)/60}
    if(p>=1330 && p<1465){
      const i=s.segment;
      const lateral=(s.y-t.y[i])*t.tangentX[i]-(s.x-t.x[i])*t.tangentY[i];
      margin=Math.min(margin,t.halfWidth[i]-.3-Math.abs(lateral));
      for(const obj of t.obstacles)margin=Math.min(margin,Math.hypot(s.x-obj.x,s.y-obj.y)-obj.r-.3);
    }
    if(cfg.replay)m.a(log,buttons);
    if(s.contact && !lastContact)bump++;
    if(s.down===132)crash++;
    if(s.kickAge===0)kicks++;
    lastContact=s.contact;
    if(s.turbo)turbo++;
    if(s.climbing && s.stamina<.05)spent++;
    const crossing=x=>(time+(x-p)/(s.progress-p))/60;
    if(p<stop && s.progress>=stop)stopMs=Math.round(crossing(stop)*1000);
    if(s.inJet)jet++;
    if(p<from && s.progress>=from){entry=crossing(from);vin=kmh(s.speed);sectorBattery=s.charge}
    if(p<to && s.progress>=to)exit=crossing(to);
    const mark=next>=0 && next<marks.length && s.progress>=marks[next];
    if(trace && (mark || q<s.charge || s.contact || s.down===132 || (s.inJet && time%10===0) || (trace==='detail' && time%15===0 && time>0))) {
      events.push([round(time/60),round(s.progress),round(kmh(s.speed)),s.charge,round(s.stamina),s.wetTyres>0?'wet':'',s.contact?'hit'+s.contact:s.inJet?'jet':s.down?'down':q<s.charge?'battery':'',s.fallen.filter(Boolean).length]);
    }
    if(mark)next++;
    if(s.down>0 || s.progress<-1)break;
  }
  if(cfg.replay && s.lapMs){
    assert(!init);
    const copy=m.B(t,log,w.lightsOut);
    m.z(t,copy,w.step-w.lightsOut);
    assert.equal(copy.world.scooters[0].lapMs,s.lapMs);
    assert.deepEqual([...copy.world.scooters[0].splits],[...s.splits]);
  }
  const sectors=[s.splits[3],s.splits[8]-s.splits[3],s.lapMs?s.lapMs-s.splits[8]:null];
  const summary={lap:s.lapMs,sectors,ms:Math.round((w.step-w.lightsOut)*1000/60),zone:Math.round((exit-entry)*1000),vin:round(vin??0),margin:round(margin),bump,crash,cones:s.fallen.filter(Boolean).length,batteries:s.taken.map((x,i)=>x?i+1:null).filter(Boolean),spent:round(spent/60),turbo:round(turbo/60),kicks};
  Object.assign(summary,{boostAt:round(boostAt??0),boostDelay:round(boostDelay??0),zoneBattery,atSign:sectorBattery,checkpoint13:s.splits[12],stopMs,jet});
  return {w,driver,events,summary};
}
module.exports={simulate,steer};
if(require.main===module){
  const result=simulate({replay:true,...JSON.parse(process.argv[2]||'{}')},null,t.length,process.argv[3]||true);
  console.log('seconds   track   kmh   charge  legs  wet   event   cones');
  for(const row of result.events) console.log(row.join('\t'));
  console.log(JSON.stringify(result.summary));
}
