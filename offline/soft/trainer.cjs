// Данные для существующей тренировки: координаты духа и ответы локальной физики, не исходники клиента.
const {execFileSync}=require('node:child_process'),path=require('node:path'),assert=require('node:assert/strict');
function trainer(plan){
 const offline=path.resolve(__dirname,'..');
 let page=execFileSync(process.execPath,['--permission','--allow-fs-read=.','replay.cjs','--strict','--practice'],{cwd:offline,encoding:'utf8'});
 function swap(from,to){const next=page.replace(from,()=>to);assert.notEqual(page,next,String(from));page=next}
 swap(/src="cache\//g,'src="../cache/');
 swap(/const plan=\{[^\n]*\};/,`const plan=${JSON.stringify(plan)};`);
 swap('Тренировка · офлайн','Soft · v18 · без износа · офлайн');
 swap('Тренировка · дух ','Тренировка · Soft v18 · дух ');
 swap('BZ · ТЕБЕ','BZ · SOFT');
 swap('Турбо</small>','Турбо · S</small>');
 swap(/  const log=\[\],line=\[\],ref=m.B[\s\S]*?(?=  const coach=practiceGuide)/,`  const log=plan.inputs, line=[];
  const unpack=a=>Object.fromEntries(plan.fields.map((name,i)=>[name,a[i]]));
  const stateAt=tick=>unpack(plan.frames[Math.min(tick,log.length)]);
  for(let tick=plan.reaction;tick<log.length;tick++){
    const {x,y,h,progress,speed}=stateAt(tick),after=stateAt(tick+1);
    line[tick]={x,y,h,progress,speed,kick:after.kickAge===0,turbo:after.turbo};
  }
  let run=0;
  if(!window.localStep)throw Error('Запусти локальную тренировку через start.cjs');
  if(plan.version!==18 || m.A!==60 || stateAt(log.length).lapMs!==plan.lap || Object.keys(plan.keys).some(k=>m[k]!==plan.keys[k]))throw Error('Несовместимый эталон');
`);
 swap("  if(ref.world.scooters[0].lapMs!==plan.lap)throw Error('Эталон не совпал');",'');
 swap(/    ghost=m.B\(t,plan.inputs[\s\S]*?(?=    coach.reset\(index\);)/,`    run++;world={step:index+plan.lightsOut,lightsOut:plan.lightsOut};
    rider=stateAt(index);spirit=stateAt(index);
`);
 swap(/  function advance\(\)\{[\s\S]*?(?=    const mark=starts\[nextMark\];)/,`  async function advance(){
    const epoch=run,x=rider.progress,mask=held();tap=0;
    const result=await new Promise(resolve=>{
      window.receiveLocal=resolve;
      localStep(JSON.stringify([run,world.step-world.lightsOut,mask]));
    });
    if(epoch!==run)return;
    rider=unpack(result);coach.step(rider);
    const tick=++world.step-world.lightsOut;spirit=stateAt(tick);
`);
 swap('  function frame(now){','  async function frame(now){');
 swap('bank--;advance();dirty=true','bank--;await advance();dirty=true');
 return page;
}
module.exports={trainer};
