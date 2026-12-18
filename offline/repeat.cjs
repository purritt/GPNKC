const {refine}=require('./polish.cjs');
const {count,restore,verify}=require('./laps.cjs');
const assert=require('node:assert/strict');
const source=require('./results/polish.json').clean;
const anchor=restore(source[0].sections.slice(0,7));
const clean=[];
for(const regular of [false,true]){
  const hill1=refine(anchor,source[0].sections[7],7,3600,regular);
  assert(hill1);
  for(const [k,{sections:s}] of source.entries()){
    const hill2=refine(hill1,s[8],8,1850,regular);
    if(!hill2)continue;
    for(const bank of (k?[false,true]:[false])){
      const p=bank?{...s[9],boosts:[1328,1328,1376,1450]}:s[9];
      const sign=refine(hill2,p,9,1300,regular);if(!sign)continue;
      const end=refine(sign,s[10],10,900,regular);if(!end)continue;
      const lap=verify(end);
      if(bank)assert(lap.events.some(([action,,p,,q])=>action==='pickup' && p>1328 && p<1332 && q===240));
      const option=bank?'double':k?'early hill':'after pickup';
      clean.push({option,regular,...lap});
      console.error(regular?'4 Hz':'variable',option,lap.lap,lap.sectors,lap.minGap,lap.corrections);
    }
  }
}
clean.sort((a,b)=>a.lap-b.lap);assert(clean.length);
console.log(JSON.stringify({version:11,count:count(),clean},null,2));
