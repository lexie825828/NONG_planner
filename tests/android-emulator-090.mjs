import {connectWebView} from './emulator-cdp.mjs';
import {adb,shell,pause,launch,out,screenshot} from './emulator-control.mjs';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const read=()=>JSON.parse(shell('run-as','com.nongplanner.app','cat','files/planner.json')).state;
const check=(old,next)=>{for(const [k,rows] of Object.entries(old))for(const row of rows){const curr=next[k].find(x=>x.id===row.id);assert.ok(curr,'missing '+k);if(k!=='plannerSettings')assert.ok(JSON.stringify(curr)===JSON.stringify(row),'changed '+k)}};
const report={sdk:shell('getprop','ro.build.version.sdk').trim(),checks:[]};
const mark=s=>{report.checks.push(s);console.log(s)};
let c;
async function open(){
 launch();await pause(1200);c=await connectWebView();
 await c.wait("document.querySelector('.overview-grid') && document.querySelector('#sync-status')?.textContent==='已同步至个人空间'");
 if(await c.evaluate("!!document.querySelector('dialog[open]')"))await c.click('[data-close]');
}
async function settings(){
 await c.click('nav [data-page=settings]');await pause(650);await c.wait("document.querySelector('.version-badge').innerText.includes('0.9.0')");
}
const click=async s=>{await c.wait('!!document.querySelector('+JSON.stringify(s)+')');await c.click(s);await pause(330)};
try{
 const installed=shell('dumpsys','package','com.nongplanner.app').match(/versionName=([0-9.]+)/)?.[1];
 if(installed==='0.8.0') console.log(adb(['install','--no-incremental','-r','output/android/Nong-Planner-0.8.0-emulator-test.apk']));
 else if(installed==='0.9.0') console.log(adb(['install','--no-incremental','-r','output/android/Nong-Planner-0.9.0-emulator-test.apk']));
 else throw Error('Test expects existing emulator 0.8 or 0.9');
 report.previous=installed;
 const before=read();report.count=Object.values(before).reduce((n,x)=>n+x.length,0);
 console.log(adb(['install','--no-incremental','-r','output/android/Nong-Planner-0.9.0-emulator-test.apk']));
 await open();check(before,read());mark(installed+' in-place upgrade preserves earlier records');
 assert.equal(await c.evaluate("!!document.querySelector('[data-ink]')"),false);
 await settings();screenshot('090-settings');assert(await c.evaluate("document.documentElement.scrollWidth<=innerWidth+1"));
 await click('[data-space=save]');await click('[data-space=backups]');await click('[data-history]');await c.wait("document.querySelector('#modal select[name=pick]')?.options.length>2");
 screenshot('090-history');await click('#modal [data-close]');mark('native backup and per-record restore list');
 await click('[data-space=log]');await c.wait("document.querySelector('#modal h3')?.textContent.includes('0.9.0')");await click('#modal [data-close]');
 await click('[data-space=scan]');await c.wait('document.querySelectorAll("[data-scan]").length===2');await click('#modal [data-close]');
 await click('[data-space=connect]');await c.wait("!!document.querySelector('#modal [name=secret]')");await click('#modal [data-close]');mark('release notes, QR scanner, WebDAV configuration');
 await click('nav [data-page=today]');await click('[data-action=add-task]');const name='阅读笔记 · '+Date.now();await c.fill('#modal [name=title]',name);await click('#modal .modal-actions .primary');
 await pause(3200);assert(read().tasks.some(x=>x.title===name));await settings();await click('[data-space=backups]');await c.wait("document.querySelector('[data-history]')?.innerText.includes('自动备份')");
 await click('#modal [data-close]');c.close();await open();check(before,read());assert(read().tasks.some(x=>x.title===name));mark('task creation, automatic backup and persistence across restart');
 screenshot('090-today');
 const result=await c.evaluate(`(async()=>{
   const token=(await (await fetch('/api/bootstrap')).json()).token;
   const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
   const data=await (await fetch('/api/state',{headers})).json();
   const item=data.state.tasks.find(x=>x.title===${JSON.stringify(name)});
   item.fromInk=true;
   const res=await fetch('/api/state',{method:'PUT',headers,body:JSON.stringify({revision:data.revision,state:data.state})});
   return res.status;
 })()`);
 assert.equal(result,200);c.close();await open();
 await c.wait("document.querySelector('.ink-badge')?.innerText==='手写整理'");
 screenshot('090-ink');mark('confirmed task with handwriting origin displayed, raw ink stays off phone');c.close();console.log(adb(['install','--no-incremental','-r','output/android/Nong-Planner-0.9.0.apk']));launch();await pause(3500);screenshot('090-release');mark('signed release install and cold start');report.passed=true;
}finally{c?.close();writeFileSync(out+'/090-checks.json',JSON.stringify(report,null,2))}
