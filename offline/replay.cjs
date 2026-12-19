const fs=require('node:fs');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {pilot,verify,restore}=require('./laps.cjs');
const {steer}=require('./trial.cjs');
assert(process.argv.includes('--strict'));
const practice=process.argv.includes('--practice');
function autoplay(){
  const best=require('./results/'+(process.argv[3]||'sprint-87310.json')).clean[0];
  const result=verify(restore(best.sections));
  for(const key of ['lap','splits','sectors','events','batteries','minGap','corrections'])assert.deepEqual(result[key],best[key]);
  assert(result.lap<144718 && result.minGap>=.06 && !result.corrections && result.batteries===14);
  console.error('Verified:',result.lap,result.splits.length,'splits,',result.batteries,'batteries, min gap',result.minGap,'m');
  return {lap:result.lap,splits:result.splits,sections:result.sections};
}
function reference(){
  const {physics:m,track:t}=require('./engine.cjs');
  const plan=require('./results/ghost-143784.json');
  assert.equal(m.p,plan.version);
  const ghost=m.B(t,plan.inputs,plan.lightsOut),s=ghost.world.scooters[0];
  const frames=plan.inputs.reduce((n,value,i)=>i%2?n+value:n,0);
  for(let k=1;k<=frames;k++){
    m.z(t,ghost,k-plan.lightsOut);
    assert(!s.jumped && !s.down && !s.contact && !s.fallen.includes(true));
  }
  assert.equal(s.reaction,plan.reaction);
  assert.equal(s.lapMs,plan.lap);
  assert.deepEqual([...s.splits],plan.splits);
  assert.equal(s.taken.filter(Boolean).length,14);
  console.error('Verified ghost:',s.lapMs,'ms,',s.splits.length,'splits,',frames,'frames');
  return plan;
}
// Запускаем уже имеющиеся файлы клиента на месте. Сетевой модуль квалификации не подключается.
const files={
  '1owxjmb5a8orn.js':'c459778491637096c685477ba96a0b431c04f349ac0a977fa5f907380680e254',
  '32_9nali5y2f1.js':'9fea738895b20ccd4f21436113dd7554c5dff14ca5e80fba6c0a5f7c6b2343a6',
  '04xldevtwt8ov.js':'c719661b87d324355acc175a51256405db02bd5696e43e961fa6809f8d886186',
  '0vpvlceht55mk.js':'83261f84df809974301bfe3b1769c9001ad940cbd9681cf89897ead3489344b7'
};
const scripts=Object.entries(files).map(([name,sha])=>{
  const path='cache/'+name;
  assert.equal(createHash('sha256').update(fs.readFileSync(__dirname+'/'+path)).digest('hex'),sha);
  return `<script src="${path}"></script>`;
});
const html=fs.readFileSync(__dirname+'/player.template.html','utf8')
  .replace('<!--CLIENT-->',()=>scripts.join('\n'))
  .replace('<!--PRACTICE-->',()=>practice?fs.readFileSync(__dirname+'/practice.template.html','utf8'):'')
  .replace('/*PILOT*/',()=>practice?require('./practice-guide.cjs').practiceGuide.toString():[pilot.toString(),steer.toString()].join('\n'))
  .replace('/*PLAN*/',()=>JSON.stringify(practice?reference():autoplay()));
process.stdout.write(html);
