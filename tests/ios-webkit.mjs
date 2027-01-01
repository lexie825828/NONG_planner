import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {mkdir, readFile} from 'node:fs/promises';
import {emptyState} from '../public/chat-core.js';
const {webkit}=createRequire(import.meta.url)('playwright');
const browser=await webkit.launch();
const output='output/ios/';
await mkdir(output,{recursive:true});
const errors=[];
const status={remote:'',calendar:false,notificationPermission:false,notifications:false};
let cancelExport=false;const emptyRemote={state:emptyState(),revision:8};let snapshot={revision:0,state:emptyState()}, exported,planner,theme,zoom,calls=0;
// Exercise the iPad bridge without real credentials, data or external requests.
const vault=new Map(),cloud=new Map(),network=[];
let inFlight=0,peak=0,limit=false;
async function device(d){
 if(d.op==='put'){vault.set(d.key,d.value);return {}}
 if(d.op==='get')return {value:vault.get(d.key)};
 if(d.op!=='dav')return {};
 const {method,name,text,etag}=d;
 network.push({method,name,etag});
 peak=Math.max(peak,++inFlight);
 await new Promise(r=>setTimeout(r,55));
 inFlight--;
 if(limit)return {status:429};
 const old=cloud.get(name);
 if(method==='GET')return old&&old.etag===etag?{status:304}:old||{status:404};
 if(etag==='*'?!!old:etag!==old?.etag)return {status:412};
 cloud.set(name,{status:200,text,etag:'"'+network.length+'"'});
 return {status:201};
}
let voiceResult={text:""},dictations=0;
const context=await browser.newContext({hasTouch:true,isMobile:true,locale:'zh-CN',timezoneId:'Asia/Shanghai',viewport:{width:1210,height:834},userAgent:'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1'});
try{
await context.exposeFunction('testNative',async raw=>{
 const {action,body}=JSON.parse(raw);
 let out={ok:true};
 if(action==='startup')out={snapshot,status,theme,zoom};
 if(action==='voice'){dictations++;out=voiceResult;}
 if(action==='snapshot')snapshot=body;
 if(action==='planner')planner=body;
 if(action==='theme')theme=body;
 if(action==='zoom')zoom=body.zoom;
 if(action==='export'){if(cancelExport)return JSON.stringify({error:'已取消保存，原数据未替换'});exported=body;}
 if(action==='connect'){status.remote=body.address;status.conflict=!!body.address;out=status;}
 if(action==='resolve')status.conflict=false;
 if(action==='status')out=status;
 if(action==='calendar'){status.calendar=!status.calendar;out=status;}
 if(action==='habits'){status.notifications=!status.notifications;status.notificationPermission=true;out=status;}
 if(action==='api'){
  if(body.path==='/api/device')out=await device(body.data);
  if(body.path==='/api/settings')out={ai:{url:'',model:'',hasKey:false},calendarPath:'/calendar.ics'};
  if(body.path==='/api/state')out=status.remote?emptyRemote:snapshot;
  if(body.path==='/api/coach'){
   calls++;
   assert(body.data.modelMessages.length>1&&body.data.sessionId&&!body.data.state);
   out={rawContent:JSON.stringify({reply:'一起确认这两项安排吧。',proposals:(calls===1?['阅读一课','提炼三个问题']:['准备周末复盘','散步二十分钟']).map(title=>({kind:'task',operation:'create',data:{title,planningType:'short',date:snapshot.state.tasks[0].date}}))})};
  }
 }
 return JSON.stringify(out);
});
await context.addInitScript(()=>Object.defineProperty(window,'webkit',{configurable:true,value:{messageHandlers:{nong:{postMessage:raw=>window.testNative(raw)}}}}));
const page=await context.newPage();
page.setDefaultTimeout(5500);
page.on('pageerror',e=>{errors.push(e.message);console.log(e.message)});
page.on('console',m=>{if(m.type()==='error'){console.log(m.text().slice(0,85),m.location());if(process.env.NO_SHOTS)errors.push(m.text())}});
const tap=async selector=>page.locator(selector).first().tap();
const nav=id=>tap('.nav-item[data-page='+id+']');
const shot=name=>process.env.NO_SHOTS ? Promise.resolve() : page.screenshot({path:output+name+'.png',animations:'allow',caret:'initial'});
const wait=ms=>page.waitForTimeout(ms);
const submit=async()=>{await tap('#modal .modal-actions .primary');await page.locator('#modal').waitFor({state:'hidden'});};
try {
if(process.env.EMBEDDED){
 const source=await readFile(new URL('../ios/NongPlanner.swiftpm/PlannerPage.swift',import.meta.url),'utf8');
 const html=source.replace(/\r\n/g,'\n').split('####"""\n')[1].split('\n"""####')[0];
 await page.route('https://planner.test/',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:html}));
 await page.goto('https://planner.test/');
} else await page.goto(new URL('../ios/NongPlanner.swiftpm/Web/index.html',import.meta.url).href);
await page.waitForSelector('.native-ios .overview-grid');
await tap('[data-action=add-task]');
await page.fill('#modal [name=title]','整理本周的阅读笔记');
await page.fill('#modal [name=time]','18:30');
await submit();await wait(300);
assert.equal(snapshot.state.tasks.length,1);
assert.equal(planner.tasks[0].time,'18:30');
await nav('settings');await tap('[data-theme-preset=green]');
await tap('[data-action=native-calendar]');await page.waitForSelector('[data-action=native-calendar][aria-checked=true]');
await tap('[data-action=native-reminders]');await page.waitForSelector('[data-action=native-reminders][aria-checked=true]');
await tap('[data-action=export]');await wait(120);assert.equal(JSON.parse(exported.text).state.tasks[0].time,'18:30');
await tap('.settings-help:has([data-action=download-calendar]) summary');
await tap('[data-action=download-calendar]');await wait(220);assert.match(exported.text,/BEGIN:VEVENT/);
await nav('coach');await tap('[data-chat-action=new]');
await page.locator('[data-chat-files]').first().setInputFiles('public/icon-192.png');
await page.waitForSelector('.chat-draft-images img');
const composer=page.locator('[data-chat-draft]').first();
await composer.fill('本周安排');
for(const reply of [{text:''},{error:'未授权'},{text:'周五整理读书笔记'}]){
 voiceResult=reply;
 await tap('[data-chat-action=voice]');
 await wait(160);
 assert.equal(await composer.inputValue(),'本周安排'+(reply.text?'\n'+reply.text:''));
 assert.equal(await page.locator('.chat-draft-images img').count(),1);
 assert.equal(calls,0);
}
assert.equal(dictations,3);
await shot('091-voice');
console.log('voice draft: cancel, unavailable and append preserved text/images, no auto-send');
await page.locator('[data-chat-draft]').first().fill('安排两项学习计划');
await page.locator('[data-chat-draft]').first().press('Meta+Enter');
await tap('[data-chat-action=batch-select]');
assert.equal(snapshot.state.sessions[0].messages[0].images.length,1);
assert.equal(await page.locator('[data-batch-pick]:checked').count(),0);
await tap('[data-batch-pick]');await submit();await wait(200);
assert.equal(snapshot.state.tasks.length,2);
assert.equal(snapshot.state.sessions[0].messages.at(-1).proposals[1].status,'pending');
await page.locator('[data-chat-draft]').first().fill('再安排两项');
await tap('.chat-compose .primary');await tap('[data-chat-action=batch-all]');
assert.equal(await page.locator('[data-batch-pick]:checked').count(),2);
await wait(300);await shot('batch-review');await submit();await wait(200);
assert.equal(snapshot.state.tasks.length,4);assert.equal(calls,2);
await nav('week');await tap('[data-week-zoom=fit]');
await page.locator('[data-week-task]').first().press('Meta+Enter');await page.waitForSelector('.week-task.done');await wait(500);await tap('.week-task.done');await wait(200);assert(!snapshot.state.tasks[0].done);
await page.reload();await page.waitForSelector('.native-ios .overview-grid');
assert.equal(await page.locator('[data-toggle]').count(),4);
assert.equal(await page.locator('html').getAttribute('data-paper'),'green');
await tap('.date-stamp');assert.equal(await page.locator('[data-calendar-date]').count(),42);await submit();
for(const [width,height] of [[1210,834],[834,1210],[1376,1032],[1032,1376],[640,834],[390,834]]){
 await page.setViewportSize({width,height});
 for(const id of ['today','projects','life','review','settings','coach','week']){
  await nav(id);
  if(id==='week'){if(width>=1200){await tap('[data-week-zoom=normal]');assert.ok(await page.locator('.week-scroll').evaluate(e=>e.scrollWidth<=e.clientWidth+2),'week normal '+width);}
   await tap('[data-week-zoom=fit]');
   assert.ok(await page.locator('.week-scroll').evaluate(e=>e.scrollWidth<=e.clientWidth+2),'week fit '+width);
  }
  await wait(90);
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
  if(overflow>2)errors.push(id+' '+width+' overflow '+overflow);
  if(id==='coach'&&width>=1200)assert.ok(await page.locator('.chat-compose .primary').first().evaluate(b=>b.getBoundingClientRect().bottom<=innerHeight),'chat input offscreen'); 
  if([834,1210].includes(width)&&['today','coach','week'].includes(id)){await wait(230);await shot(id+'-'+width);}
 }
 console.log(width,height,'7 views');
}
await page.setViewportSize({width:1210,height:834});
if(process.env.EMBEDDED){
 const records=structuredClone(snapshot.state.tasks);
 const old=vault.get('vault');
 vault.set('vault',{...old,auto:false,address:'https://mock.invalid/planner/'});
 await page.reload();await page.waitForSelector('.native-ios .overview-grid');
 await nav('settings');
 async function sync(label='已同步'){
  const start=network.length;
  await tap('[data-space=now]');
  await page.waitForFunction(label=>!document.querySelector('[data-space=now]').disabled&&document.querySelector('[data-cloud-status]').innerText.includes(label),label);
  return network.slice(start);
 }
 const first=await sync();
 assert.equal(first.at(-1).name,'nong-v8.json');
 assert.equal(first.at(-1).method,'PUT');
 assert.equal(peak,3);
 assert.equal((await sync()).length,1);
 assert.deepEqual(await sync(),[{name:'nong-v8.json',method:'GET',etag:cloud.get('nong-v8.json').etag}]);
 limit=true;
 assert.equal((await sync('5 分钟后重试')).length,1);
 assert.equal((await sync('5 分钟后重试')).length,0);
 assert.deepEqual(snapshot.state.tasks,records);
 console.log('WebDAV mock: peak 3, unchanged 1 conditional GET, rate limit preserved tasks + suppressed repeated sync');
 vault.set('vault',old);
 await page.reload();await page.waitForSelector('.native-ios .overview-grid');
}
await nav('settings');await tap('[data-action=android-server]');
await page.fill('#modal [name=address]','https://example.test');await page.fill('#modal [name=secret]','example');await submit();
await page.waitForSelector('[data-action=remote]');await page.reload();await page.waitForSelector('.native-ios .overview-grid');
await nav('settings');await tap('[data-action=remote]');cancelExport=true;await tap('#modal .modal-actions .primary');await page.waitForSelector('.ios-error');
assert.equal(snapshot.state.tasks.length,4);assert(status.conflict);
cancelExport=false;await submit();await wait(300);assert.equal(snapshot.state.tasks.length,0);assert.equal(snapshot.revision,8);assert(!status.conflict);
assert.equal(JSON.parse(exported.text).state.tasks.length,4);
assert.deepEqual(errors,[]);
console.log('offline bundle · mock iOS bridge · create, export, permissions, AI batch selection/all, persistence, calendar and 42 layout checks passed');
}catch(err){console.log((await page.locator('body').innerText()).slice(-580));await shot('test-error');throw err;}
}finally{await browser.close()}
