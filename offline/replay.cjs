const fs=require('node:fs');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {pilot,verify,restore}=require('./laps.cjs');
const {steer}=require('./trial.cjs');
assert(process.argv.includes('--strict'));
const best=require('./results/'+(process.argv[3]||'sprint-87310.json')).clean[0];
const result=verify(restore(best.sections));
for(const key of ['lap','splits','sectors','events','batteries','minGap','corrections'])assert.deepEqual(result[key],best[key]);
assert(result.lap<144718 && result.minGap>=.06 && !result.corrections && result.batteries===14);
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
const {lap,splits,sections}=result;
const html=fs.readFileSync(__dirname+'/player.template.html','utf8')
  .replace('<!--CLIENT-->',()=>scripts.join('\n'))
  .replace('/*PILOT*/',()=>[pilot.toString(),steer.toString()].join('\n'))
  .replace('/*PLAN*/',()=>JSON.stringify({lap,splits,sections}));
console.error('Verified:',lap,splits.length,'splits,',result.batteries,'batteries, min gap',result.minGap,'m');
process.stdout.write(html);
