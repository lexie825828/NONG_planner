import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {mkdir, readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import path from 'node:path';
import {mkdtempSync} from 'node:fs';
import {cloudRead,cloudWrite,checked,merge,equal} from '../public/sync-core.js';
import {emptyState} from '../public/chat-core.js';
const {webkit}=createRequire(import.meta.url)('playwright');
const browser=await webkit.launch();
const output='output/ios/';
await mkdir(output,{recursive:true});
const errors=[];
const pages=[{key:'free',id:'a',paper:0,title:'咖啡与阅读',count:2,at:Date.now()},{key:'week:2026-12-28',id:'b',paper:2,title:'学习计划',count:1,at:Date.now()},{key:'project:p1',id:'c',paper:3,title:'研究项目',count:1,at:Date.now()}];
let lastKey,example='阅读一课\n记下三个要点';
const status={remote:'',calendar:false,notificationPermission:false,notifications:false};
let snapshot={revision:0,state:emptyState()},theme,zoom,calls=0;
snapshot.state.projects.push({id:'p1',planningType:'medium',title:'研究项目'});
const context=await browser.newContext({hasTouch:true,isMobile:true,locale:'zh-CN',timezoneId:'Asia/Shanghai',viewport:{width:1210,height:834},userAgent:'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1'});
try{
await context.exposeFunction('testNative',async raw=>{
 const {action,body}=JSON.parse(raw);
 let out={ok:true};
 if(action==='startup')out={snapshot,status,theme,zoom};
 if(action==='snapshot')snapshot=body;

 if(action==='theme')theme=body;
 if(action==='zoom')zoom=body.zoom;
 if(action==='ink'){
   if(body.op==='open'){
    const page=pages.find(p=>p.id===body.id);
    const key=page?.key||body.key;
    lastKey=key;
    out={convert:true,text:example,key,title:page?.title||body.title,page:1};
   }
   if(body.op==='list')out={pages};
   if(body.op==='archive')pages.find(x=>x.id===body.id).archived=body.archived;
  }
  if(action==='api'){
  if(body.path==='/api/settings')out={ai:{url:'',model:'',hasKey:false},calendarPath:'/calendar.ics'};
  if(body.path==='/api/state')out=snapshot;
  if(body.path==='/api/coach')calls++;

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
if(process.env.EMBEDDED!=='0'){
 const source=await readFile(new URL('../ios/NongPlanner.swiftpm/PlannerPage.swift',import.meta.url),'utf8');
 const html=source.replace(/\r\n/g,'\n').split('####"""\n')[1].split('\n"""####')[0];
 await page.route('https://planner.test/',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:html}));
 await page.goto('https://planner.test/');
} else await page.goto(new URL('../ios/NongPlanner.swiftpm/Web/index.html',import.meta.url).href);
await page.waitForSelector('.native-ios .overview-grid');

const dialog=async()=>{await page.waitForSelector('#modal textarea[name=copy]')};
const accept=async(target,field)=>{
 await dialog();
 await page.selectOption('#modal select[name=target]',target);
 await tap('#modal .modal-actions .primary');
 await page.waitForSelector('#modal [name='+field+']');
};
const save=async()=>{await submit();await wait(330)};
await tap('[data-ink=day]');await dialog();
const day=lastKey.slice(4);
assert.equal(lastKey.slice(0,4),'day:');assert.equal(snapshot.state.tasks.length,0);
await tap('#modal [data-close]');assert.equal(snapshot.state.tasks.length,0);
await tap('[data-ink=day]');await accept('day','title');
assert.equal(await page.inputValue('#modal [name=title]'),'阅读一课');
assert.equal(await page.inputValue('#modal [name=note]'),'记下三个要点');
assert.equal(snapshot.state.tasks.length,0);
await page.fill('#modal [name=title]','复习第二课');await save();
assert.equal(snapshot.state.tasks[0].date,day);assert(snapshot.state.tasks[0].fromInk);
assert.equal(snapshot.state.tasks[0].title,'复习第二课');
await nav('week');await tap('[data-week="1"]');await tap('[data-ink=week]');await accept('week','title');
const week=lastKey.slice(5);assert(await page.isChecked('#modal [name=weekly]'));await save();
assert.equal(snapshot.state.tasks.at(-1).week,week);assert.equal(snapshot.state.tasks.at(-1).date,'');
await tap('[data-ink=week]');await accept('note','text');await save();
assert.equal(snapshot.state.notes[0].text,example);assert.equal(snapshot.state.notes[0].date,week);
await nav('projects');await tap('[data-ink=project]');await accept('day','title');
assert.equal(await page.inputValue('#modal [name=project]'),'p1');await save();
assert.equal(snapshot.state.tasks.at(-1).project,'p1');
await nav('ink');await page.waitForSelector('.ink-cover');await wait(350);await shot('090-shelf');
await page.fill('#ink-search','咖啡');assert.equal(await page.locator('.ink-cover').count(),1);
await tap('[data-ink=archive]');await wait(250);assert.equal(await page.locator('.ink-cover').count(),0);
await page.selectOption('#ink-kind','archive');await tap('[data-ink=restore]');await wait(250);
assert(!pages[0].archived);
await page.selectOption('#ink-kind','all');
await tap('[data-ink=open]');await accept('diary','content');await save();
assert.equal(snapshot.state.diaries[0].content,example);assert(snapshot.state.diaries[0].fromInk);
assert(!JSON.stringify(snapshot).includes('咖啡与阅读'));
assert.equal(calls,0);
const same=checked(snapshot.state);
const files=new Map();
const io=async(method,name,raw,etag)=>{
 if(method==='GET')return files.get(name)||{status:404};
 assert.equal(etag,'*');
 assert(!raw.includes('咖啡与阅读'));
 files.set(name,{text:raw,etag:'"1"',status:200});return {status:201};
};
await cloudWrite(io,await cloudRead(io,emptyState()),same,{id:'ipad',name:'iPad'});
const received=(await cloudRead(io,emptyState())).state;
assert(equal(same,received));
assert(equal(merge(emptyState(),emptyState(),received).state,same));
assert.equal(received.tasks.filter(x=>x.fromInk).length,3);
assert(received.diaries[0].fromInk&&received.notes[0].fromInk);
console.log('PASS: cloud serialization roundtrip of confirmed text only');
const dir=mkdtempSync(path.resolve('tmp/ink-sync-')),url='http://127.0.0.1:24976';
const proc=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:'24976',DATA_DIR:dir,HOST:'127.0.0.1'},stdio:'pipe'});
try{
 await new Promise((r,j)=>{proc.stdout.once('data',r);proc.once('exit',j)});
 const token=(await(await fetch(url+'/api/bootstrap')).json()).token;
 const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
 const result=await fetch(url+'/api/state',{headers,method:'PUT',body:JSON.stringify({state:same,revision:0})});
 assert.equal(result.status,200);
 const desktop=await browser.newPage({viewport:{width:1300,height:840}});desktop.setDefaultTimeout(6000);
 await desktop.goto(url);await desktop.waitForSelector('.task .ink-badge');
 assert.equal(await desktop.locator('[data-ink]').count(),0);
 assert.match(await desktop.innerText('body'),/复习第二课/);
 await desktop.click('nav [data-page=review]');await desktop.waitForSelector('.diary-entry .ink-badge');
 await desktop.click('nav [data-page=week]');await desktop.click('[data-week="1"]');
 await desktop.waitForSelector('.ink-badge');
 assert.match(await desktop.innerText('body'),/记下三个要点/);
 await desktop.close();
 console.log('PASS: isolated LAN server to desktop, badges, week and diary text, no native canvas');
}finally{proc.kill()}

example='';await tap('[data-ink=free]');await dialog();await tap('#modal .modal-actions .primary');assert(await page.isVisible('#modal [name=copy]'));
await tap('#modal [data-close]');await page.fill('#ink-search','');
await page.reload();await page.waitForSelector('.ink-badge');
for(const [width,height] of [[1210,834],[834,1210],[1376,1032],[1032,1376],[640,834],[390,834]]){
 await page.setViewportSize({width,height});await nav('ink');await wait(350);
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'ink layout '+width);
 if(width===834)await shot('090-shelf-portrait');
}
assert.deepEqual(errors,[]);
console.log('PASS: mock conversion, cancel, review, selected dates, next week, note, project, diary, archive, search, no raw data in snapshot, no model calls, reload and six sizes');
}catch(e){console.log((await page.locator('body').innerText()).slice(-680));throw e;}
}finally{await browser.close()}
