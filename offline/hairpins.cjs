const {roll,evolve,count,round}=require('./laps.cjs');
const assert=require('node:assert/strict');
const report=(tag,r)=>console.error(tag,Math.round(r.time),round(2.25*r.s.speed),'km/h',r.s.charge,'charge',round(r.s.wetTyres),'wet',round(r.min),'min',count().tested);
function start(){
  const bounds=[[.32,.82],[.1,1.9],[.7,1.95],[-1.2,2.4],[-1,3.8],[0,2.7],[-2.2,-.4],[-2.1,-.8],[-1.8,.8],[-2.3,.5],[-1.5,.9],[44,87,.25],[138,188,.25]];
  const seed=[.56,.7,1.5,.4,1,1,-1.2,-1.5,-.4,-1.25,0,44,138];
  const result=evolve(bounds,[seed],([look,a,b,c,d,e,f,g,h,i,j,b1,b2])=>{
    const guides=[[0,0],[17,a],[46,b],[57,c],[68,d],[80,e],[96,.1],[118,f],[140,g],[158,h],[177,i],[198,j],[220,0],[245,0]];
    const sim=roll(null,{until:211,boosts:[0,40,b1,128,b2,206],look,guides,collect:2});
    if(sim && sim.s.taken[0])return sim;
  },1700);
  assert(result.length);return result[0].run;
}
const turns=[
  {sign:-1,center:240,until:255,lo:221,hi:232,brake:225,entry:234,exit:250,tag:3,side:.85},
  {sign:1,center:304,until:318,lo:289,hi:298,brake:293,entry:299,exit:313,tag:4,side:-1.45},
  {sign:-1,center:414,until:426,lo:394,hi:406,brake:405,entry:409,exit:421,tag:5,side:1.55}
];
function corner(initial,i,trials,seeds=[]){
  const {sign,center,until,lo,hi,brake,entry,exit,tag,side}=turns[i];
  const wet=initial.s.wetTyres>35;
  const bounds=[[brake-(wet?8:4),brake+6,.05],[entry-3.8,entry+3.1,.05],[wet?4:7,16,.1],[12,76,1],[25,88,1],[.21,.68],[-1.7,1.7],[-1.65,1.65],[-1.5,1.5],[side-.8,side+.8],[-1.5,1.5]];
  const seed=[brake,entry,9.5,47,58,.38,-sign*.4,0,0,side,0];
  return evolve(bounds,[...seeds,seed,[brake+1,entry,11,45,46,.46,0,.4*sign,.6*sign,side,0]],v=>{
    const [brake,start,speed,gas,hold,look,a,b,c,d,e]=v;
    const guides=[[lo-25,0],[lo,a],[hi,b],[center,c],[exit-2,d],[exit+2,d],[exit+15,e],[exit+35,0]];
    const sim=roll(initial,{until,collect:tag,look,guides,lock:{sign,brake,start,speed,gas,hold}});
    if(sim){
      sim.cost=sim.time+1000*Math.max(0,25/2.25-sim.s.speed)**2/(2*3.84*25/2.25);
      return sim;
    }
  },trials);
}
function approach(prev,i,boost){
  const mid=i===1;
  const bounds=[[.31,.82],[-1.9,1.9],[-1.8,1.8],[-1.95,1.95],[-1.15,1.55],[-1.3,1.8]];
  const seed=[.4,0,0,0,.9,0];
  const arr=evolve(bounds,[seed],([look,a,b,c,d,e])=>{
    const guides=mid?[[249,.85],[259,a],[270,b],[281,c],[295,d],[310,0]]:[[313,-1.45],[327,a],[338,b],[358,c],[375,d],[390,e],[412,0]];
    return roll(prev,{until:mid?282:388,boosts:boost?[boost,mid?282:383]:[],guides,look});
  },mid?130:260);
  return arr[0]?.run;
}
if(require.main===module){
  const first=start();report('start',first);
  const one=corner(first,0,3900);assert(one.length,'no first corner');
  const a=one[0].run;report('first',a);
  const branches=[];let lastSeeds=[];
  for(const initial of [255,null]){
    const b=approach(a,1,initial);assert(b);report(`before 2nd ${initial}`,b);
    const two=corner(b,1,2800);assert(two.length,'no second corner');
    const c=two[0].run;report('second',c);
    for(const next of (initial?[318,null]:[318])){
      const d=approach(c,2,next);if(!d)continue;report(`before 3rd ${next}`,d);
      const three=corner(d,2,3400,lastSeeds);
      if(!three.length)continue;
      lastSeeds=three.slice(0,8).map(x=>x.vec);
      const run=three[0].run;report('third',run);
      branches.push({time:run.time,charge:run.s.charge,sections:run.sections});
    }
  }
  assert(branches.length);console.log(JSON.stringify({stats:count(),branches},null,2));
}
module.exports={corner,approach};
