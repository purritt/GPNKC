const assert=require('node:assert/strict');
const {roll,verify,restore,evolve,count,round}=require('./laps.cjs');
const {track,physics}=require('./engine.cjs');
const turns=process.argv.includes('--strict')?require('./results/turns-strict.json'):require('./results/turns.json');
const stats=[];
function report(name,s){
  assert(s,`no clean route: ${name}`);
  const data={name,ms:Math.round(s.time),kmh:round(s.s.speed*2.25),charge:s.s.charge,s1:s.s.splits[3],tested:count().tested};
  stats.push(data);console.error(name,data.ms,'charge',data.charge,'S1',data.s1,data.tested);
  return s;
}
function best(arr){return arr.filter(Boolean).sort((a,b)=>a.time-b.time)[0]}
function race(prev,p){
  const a=roll(prev,p);
  if(a && a.s.taken.slice(0,p.collect).every(Boolean))return a;
}
function straight(prev,save){
  const bounds=[[426,453,.2],[522,614,.5],[.32,.82],[-1.95,1.3],[-1.95,1],[-1,1.95],[-1,1.95],[-1.95,.5],[-1.9,-1],[0,2.1],[.5,2.3],[-1.95,1],[-1.95,.1],[-2,0]];
  const seed=[430,602,.44,0,-.8,1,.6,-.5,-1.45,.5,1.3,-1,-1,-.8];
  const rows=evolve(bounds,[seed],([b5,b6,look,a,b,c,d,e,f,g,h,i,j,k])=>{
    const guides=[[420,1.5],[440,a],[460,b],[474,c],[488,d],[506,e],[522,f],[536,g],[548,h],[583,0],[608,i],[636,j],[650,k],[680,.5],[690,1.3]];
    return race(prev,{until:660,look,boosts:save?[b5,520]:[b5,520,b6,660],guides,collect:6});
  },save?280:600);
  return best([rows[0]?.run,race(prev,{until:660,boosts:save?[430,518]:[430,518,602,655],collect:6})]);
}
const rhythm=[[4,8,1],[12,20,1],[100,171,1],[0,42,1]];
function hill1(prev,trials){
  const bounds=[[660,704,.2],[691,753,.2],[786,886,.25],[872,930,.5],...rhythm,[.23,.56],[1,1.95],[0,3.8],[.9,2.1],[.82,1.6],[-2.2,1.1],[1.55,2.75],[.82,1.6]];
  const seed=[660,743,885,880,5,15,144,0,.32,1.35,0,1.25,1.2,0,2,1.2];
  const rows=evolve(bounds,[seed,[660,738,819,890,6,13,142,17,.32,1.5,1.8,1.7,1.1,-.5,2,1]],([b6,b7,b8,b9,n,f,r,delay,look,a,b,c,d,e,g,h])=>{
    const guides=[[648,-.3],[672,0],[690,a],[706,.3],[721,b],[743,0],[762,0],[785,c],[798,-d],[812,d],[826,-d],[840,d],[855,e],[869,g],[874,g],[887,0],[900,h],[916,-h],[932,h],[948,-h],[965,0],[1000,0]];
    const boosts=[b6,688,b7,783,b8,870,b9,977];
    return race(prev,{until:977,look,boosts,guides,rhythm:[n,f,r,delay],collect:9});
  },trials);
  return best([rows[0]?.run,race(prev,{until:977,boosts:[743,781,880,975],rhythm:[5,15,144],collect:9})]);
}
function hill2(prev,save,trials){
  const bounds=[[1013,1090,.2],[1110,1177,.2],[1203,1225,.2],...rhythm,[.22,.56],[-2.8,1.1],[1.8,3.5],[1.4,3.2],[-1.1,1.9],[-1.95,-.85],[-2,.4],[-1,1.8],[-1,1.9],[-2.2,-1]];
  const seed=[1078,1165,1203,6,14,150,0,.32,0,2.4,2.4,0,-1.35,0,0,0,-1.4];
  const rows=evolve(bounds,[seed],([b10,b11,b12,n,f,r,delay,look,a,b,c,d,e,g,h,i,j])=>{
    const guides=[[964,0],[983,0],[999,a],[1010,b],[1015,c],[1026,d],[1072,0],[1110,e],[1142,g],[1162,h],[1184,i],[1204,j],[1237,0],[1283,-.4]];
    const boosts=save?[b10,1109,b11,1202]:[b10,1109,b11,1202,b12,1264];
    return race(prev,{until:1264,look,boosts,guides,rhythm:[n,f,r,delay],collect:12});
  },trials);
  return rows[0]?.run;
}
function zone(prev,trials){
  const bounds=[[1265,1340,.5],[1350,1390,.05],[5,8,1],[12,17,1],[108,148,1],[.2,.6],[-2.4,.4],[-1.9,.9],[.9,1.95],[-2,1.4],[-3,1],[0,1.7],[-.96,.14],[-.12,.95],[-.95,.15]];
  const seed=[1334,1357,6,12,126,.32,-.1,-.2,1.4,0,0,.3,-.4,.4,-.4];
  const rows=evolve(bounds,[seed,[1336,1379,6,12,126,.32,0,0,1.4,0,-.3,.3,-.4,.4,-.4]],([b12,b13,n,f,r,look,a,b,c,d,e,g,h,i,j])=>{
    const guides=[[1252,0],[1278,a],[1291,b],[1330,c],[1352,d],[1366,e],[1381,g],[1394,h],[1420,i],[1446,j],[1470,0],[1500,1]];
    const boosts=[b12,1328,b13,1450];
    return race(prev,{until:1462,look,boosts,guides,rhythm:[n,f,r],collect:13});
  },trials);
  return rows[0]?.run;
}
function finish(prev,trials){
  const bounds=[[1502,1694,.25],[.24,.58],[-2.1,1.4],[-3.4,.6],[.5,3.45],[1.55,3.1],[-.8,1.9],[.82,1.58],[-1,2.1],[-.8,2.2],[-.4,3.8],[-.2,2.1]];
  const seed=[1611,.32,0,0,1.2,2.4,0,1.2,0,0,0,0];
  const rows=evolve(bounds,[seed],([b14,look,a,b,c,d,e,f,g,h,i,j])=>{
    const guides=[[1452,0],[1475,a],[1487,b],[1496,c],[1502,d],[1518,e],[1540,-f],[1556,f],[1572,-f],[1588,f],[1610,0],[1644,g],[1658,h],[1671,i],[1682,j],[1710,0],[track.length,0]];
    return race(prev,{until:track.length,look,boosts:[b14,track.length],guides,rhythm:[5,15,140],collect:14});
  },trials);
  return best([rows[0]?.run,race(prev,{until:track.length,boosts:[1611,1647],rhythm:[6,12,126],collect:14})]);
}
if(require.main===module){
  const attempts=[];
  for(const [id,b] of turns.branches.entries()){
    const prev=restore(b.sections);
    for(const save of [false,true]){
      const a=straight(prev,save);if(!a)continue;
      report(`straight ${id}, bank6=${save}`,a);
      const r=hill1(a,save?510:1100);
      if(r)attempts.push(report(`hill1 ${id}, bank6=${save}`,r));
    }
  }
  const best1=best(attempts),second=[];
  for(const save of [true,false]){
    const a=report(`hill2 bank12=${save}`,hill2(best1,save,1550));
    const b=report(`zone bank12=${save}`,zone(a,1550));
    const end=report(`finish bank12=${save}`,finish(b,1200));
    second.push(verify(end));
  }
  second.sort((a,b)=>a.lap-b.lap);
  console.error('verified:',second.map(x=>[x.lap,x.sectors,x.batteries,x.corrections,x.minGap]));
  console.log(JSON.stringify({version:physics.p,stats,count:count(),clean:second},null,2));
}
module.exports={hill1,hill2,straight,zone,finish};
