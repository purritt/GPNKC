// Личный изолированный Chrome только для локального тренажёра. Один канал для расчёта, без TCP и профиля игрока.
const {spawn,execFileSync}=require('node:child_process'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const assert=require('node:assert/strict'),lines=require('node:readline'),{trainer}=require('./trainer.cjs');
const check=process.argv.includes('--check'),url=require('node:url').pathToFileURL(__dirname+'/window.html').href;
const release=require('../results/strategy-v18.json');
// Старый адрес удалён. В проверенном клиенте v20 есть отдельная физика повторов v18.
const bundle=require('../results/strategy-v20.json');
const source=execFileSync('/usr/bin/curl',['-q','-fsS','--connect-timeout','4','--max-time','12','--compressed',release.source+bundle.source],{maxBuffer:2**21,timeout:15000});
assert.equal(require('node:crypto').createHash('sha256').update(source).digest('hex'),bundle.sha256,'Изменился клиент с моделью v18');
const solver=spawn(process.execPath,['--permission','--allow-fs-read=.','soft/soft.cjs'],{cwd:path.resolve(__dirname,'..'),stdio:['pipe','pipe','inherit','pipe']});
solver.stdin.end(source);
let chrome,id=0,sessionId,buffer='',closed=false,requests=new Map(),steps=0,ready=false;
const guard=setTimeout(()=>stop(Error('Таймаут старта')),45000);
function stop(err){if(closed)return;closed=true;clearTimeout(guard);if(err){console.error(err);process.exitCode=1}solver.stdio[3].end();chrome?.kill()}
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>stop());
process.on('uncaughtException',stop);process.on('unhandledRejection',stop);
solver.on('exit',code=>{if(!closed)stop(Error('Расчёт остановился: '+code))});
function send(method,params={}){return new Promise((ok,no)=>{const i=++id;requests.set(i,{ok,no});chrome.stdio[3].write(JSON.stringify({id:i,method,params,sessionId})+'\0')})}
async function ev(expression){const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value}
function read(d){buffer+=d;let i;while((i=buffer.indexOf('\0'))>=0){const r=JSON.parse(buffer.slice(0,i));buffer=buffer.slice(i+1);
 if(requests.has(r.id)){const a=requests.get(r.id);requests.delete(r.id);if(r.error)a.no(r.error);else a.ok(r.result);continue}
 if(r.sessionId!==sessionId)continue;
 if(r.method==='Runtime.bindingCalled'&&r.params.name==='localStep'){steps++;solver.stdio[3].write(r.params.payload+'\n')}
 if(r.method==='Runtime.exceptionThrown')stop(Error(r.params.exceptionDetails.exception?.description||r.params.exceptionDetails.text));
 if(r.method==='Page.frameNavigated'&&ready&&r.params.frame.url!==url)stop();
 if(r.method==='Inspector.detached')stop();
}}
async function open(plan){
 let page=trainer(plan);
 if(check)page=page.replace('reset(first);showMap();requestAnimationFrame(frame);',`window.testSoft=async()=>{
  const i=line.findIndex(p=>p?.kick&&p.turbo&&p.progress>720);
  reset(i);draw();const badge=$('remaining'),before=$('left').textContent;
  if(badge.hidden||Number(before)<2||$('guide').className!=='combo')throw Error('missing combo '+i+' '+before);
  const fit=()=>{for(const id of ['action','legs','remaining']){const el=$(id);if(el.scrollWidth>el.clientWidth+1&&el.clientWidth)throw Error('overflow '+id+' '+el.innerText)}};
  fit();tap=log[i];await advance();draw();fit();
  if(badge.hidden||Number($('left').textContent)!==Number(before)-1)throw Error('remaining after kick');
  reset(i);draw();if($('left').textContent!==before)throw Error('remaining reset');
  jump(4);draw();if(!badge.hidden)throw Error('early count');
  for(let n=0;n<16;n++){tap=m.$;await advance()}draw();
  const pos=rider.progress;if(!(pos>line[origin].progress&&spirit.progress>line[origin].progress))throw Error('drive');
  reset(last-5);while(mode!=='finished'){tap=log[world.step-world.lightsOut];await advance()}draw();
  if(rider.lapMs!==plan.lap||finishMs!==goalMs)throw Error('finish');
  return {before,after:Number(before)-1,pos,ms:rider.lapMs};
 };reset(first);showMap();requestAnimationFrame(frame);`);
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'bz-soft-offline-'));
 chrome=spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',[...(check?['--headless=new']:[]),'--remote-debugging-pipe','--user-data-dir='+profile,'--disable-background-networking','--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND','--disable-sync','--disable-extensions','--no-default-browser-check','--no-first-run','--window-size=1360,820','--app='+url],{stdio:['ignore','ignore','ignore','pipe','pipe']});
 chrome.on('exit',code=>stop(!ready&&!closed?Error('Chrome '+code):null));
 chrome.stdio[4].setEncoding('utf8');chrome.stdio[4].on('data',read);
 const target=(await send('Target.getTargets')).targetInfos.find(t=>t.type==='page');assert(target,'Нет окна тренировки');
 ({sessionId}=await send('Target.attachToTarget',{targetId:target.targetId,flatten:true}));
 for(const c of ['Runtime.enable','Page.enable','Network.enable'])await send(c);
 await send('Network.setBlockedURLs',{urls:['http://*','https://*','ws://*','wss://*']});
 await send('Runtime.addBinding',{name:'localStep'});
 if(await ev('location.href')!==url)await send('Page.navigate',{url});
 const frameId=(await send('Page.getFrameTree')).frameTree.frame.id;
 assert.equal(await ev('location.href'),url);
 await send('Page.setDocumentContent',{frameId,html:page});
 const state=await ev(`new Promise(ok=>{function check(){const status=document.querySelector('#status');if(status&&!status.textContent.includes('Загружаю'))ok([document.title,document.querySelectorAll('#parts button').length,status.innerText]);else requestAnimationFrame(check)}check()})`);
 assert(state[0].includes('Soft v18')&&state[0].includes('2:15,473')&&state[1]===10&&state[2].includes('На позиции'),JSON.stringify(state));
 if(check){for(const width of [1360,640]){await send('Emulation.setDeviceMetricsOverride',{width,height:710,deviceScaleFactor:1,mobile:false});console.log('QA',width,await ev('testSoft()'))}assert(steps>=40)}
 ready=true;clearTimeout(guard);console.log('Soft ready:',state, 'offline; PID',chrome.pid);
 if(check)stop();
}
let initial=true;
lines.createInterface({input:solver.stdout}).on('line',line=>{
 if(initial){initial=false;open(JSON.parse(line));return}
 if(!closed)ev('window.receiveLocal('+JSON.stringify(JSON.parse(line))+')');
});
