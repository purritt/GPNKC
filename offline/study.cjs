const {simulate} = require('./trial.cjs');
const {physics, track} = require('./engine.cjs');
const assert = require('node:assert/strict');
const preset = {firstEnd:40, firstAgain:73, early:.7, hairpin:2};
const normal = {delay:2.5};
const table = [
  ['Сразу у батарейки', {delay:0}], ['Задержка 2,0 с', {delay:2}],
  ...[2.2,2.3,2.4,2.5,2.6,2.7,2.8,3].map(delay=>[`Задержка ${delay.toFixed(1)} с`,{delay}]),
  ['За 29 м до зоны', {zone:-29}], ['У самого знака', {zone:0}],
  ['Внутри, уже 10 км/ч', {zone:'inside'}], ['На выходе', {zone:25}]
];
const legs = [
  ['Без толчков', [0,0,1]], ['Без пауз, каждые 0,25 с', [1,0,15]],
  ['4 раза, отдых 2,0 с', [4,15,120]], ['5 раз, отдых 2,4 с', [5,15,144]],
  ['5 раз, отдых 2,5 с', [5,15,150]], ['6 раз, отдых 2,6 с', [6,15,156]],
  ['6 раз, отдых 3,0 с', [6,15,180]]
];
const late = [['Последняя сразу',normal],['После конусов',{...normal,last:1589}],['Пропустить последнюю',{...normal,skipLast:true}]];
const sec=ms=>(ms/1000).toFixed(3);
const clean=a=>!a.bump && !a.crash && !a.cones;
const run=options=>simulate({...preset,...options,replay:true}).summary;
const ref=run(normal);
assert(ref.lap && clean(ref) && ref.batteries.length===14);
console.log(`Гран-при НКЦ, клиент 04xldevtwt8ov.js, физика ${physics.p}, ${physics.A} Гц. Только локальные прогоны.`);
console.log('Не запись игрока: расчётное руление, старт через 0,183 с, одни и те же ориентиры. Проверка повтором нажатий через собственную функцию воспроизведения клиента: время и все 14 отсечек должны совпасть.');
console.log(`База: ${sec(ref.lap)} с. Сектора ${ref.sectors.map(sec).join(' / ')} с. Батарейки ${ref.batteries.length}/14; контакты ${ref.bump}, падения ${ref.crash}, конусы ${ref.cones}.`);
console.log(`Зона ${track.slowZone.from}–${track.slowZone.to} м. У батарейки №13 на 1330 м заряд ${ref.zoneBattery/60} с. Сериями по 5 толчков через 0,25 с с паузой 2,4 с от последнего, в зоне без толчков.`);
function rows(title, configs) {
  console.log('\n'+title);
  console.log('Вариант\tНачало турбо, м\tВход, км/ч\tЗона, с\tS3, с\tКруг, с\tБез сил за круг, с\tБатареи\tКасания/конусы');
  for(const [label,cfg] of configs){
    const a=run(cfg);
    assert(a.lap && a.sectors[0]===ref.sectors[0] && a.sectors[1]===ref.sectors[1]);
    assert.equal(a.zoneBattery,120);
    console.log([label,a.boostAt,a.vin,sec(a.zone),sec(a.sectors[2]),sec(a.lap),a.spent,a.batteries.length,`${a.bump}/${a.cones}`].join('\t'));
  }
}
rows('А. Меняем только момент турбо от подбора батарейки №13.',table);
rows('Б. Меняем только серии на последнем подъёме (с 1288 м); турбо через 2,5 с.',legs.map(([label,finalKicks])=>[label,{...normal,finalKicks}]));
rows('В. Меняем только подбор и использование последней батарейки справа после левого поворота.',late);

// Снимок получен проездом от старта, а не установкой заряда или скорости вручную.
const state=simulate(preset,null,1280);
const finishAt=track.checkpoints[12]+1;
const segment=cfg=>simulate({...preset,...cfg},state,finishAt).summary;
assert.equal(segment(normal).checkpoint13,ref.checkpoint13);
const variants=[{delay:0},{delay:2.5},{zone:-29},{zone:0},{zone:25}];
const groups=variants.map(()=>[]);
let count=0;
for(const turnTicks of [3,4,6]) for(const look of [.29,.32,.35]) for(const line of [-.4,0,.4]){
  for(const gap of [14,15,16]) for(const rest of [138,144,150]){
    const results=variants.map(v=>segment({...v,turnTicks,look,line,finalKicks:[5,gap,rest]}));
    count++;
    if(results.some(s=>!clean(s) || s.zoneBattery!==120 || !s.checkpoint13))continue;
    results.forEach((s,i)=>groups[i].push(s.checkpoint13-results[1].checkpoint13));
  }
}
const valid=groups[0].length;
assert(valid>0);
console.log(`\nГ. Чувствительность. ${count} наборов: шаг руления 3/4/6 кадров, 3 дистанции прицеливания, 3 линии поворота, интервал толчков 14/15/16 кадров и пауза 2,3/2,4/2,5 с. В каждом по 5 вариантов турбо.`);
console.log(`Сравнение на отметке ${track.checkpoints[12]} м, после зоны и до следующей батарейки. Все 5 вариантов без касаний и с тем же зарядом: ${valid}/${count}. Это модель, не статистика игроков.`);
console.log('Разница к турбо через 2,5 с, положительная = медленнее. Медиана [10-й; 90-й процентили], с.');
groups.forEach((g,i)=>{
  g.sort((a,b)=>a-b);
  const q=p=>sec(g[Math.floor((valid-1)*p)]);
  console.log(`${['Сразу','Через 2,5 с','За 29 м','У знака','На выходе'][i]}: ${q(.5)} [${q(.1)}; ${q(.9)}], медленнее в ${g.filter(x=>x>0).length}/${valid}`);
});
