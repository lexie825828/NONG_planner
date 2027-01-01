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
 await c.click('nav [data-page=settings]');await pause(650);await c.wait("document.querySelector('.version-badge').innerText.includes('0.9.1')");
}
const click=async s=>{await c.wait('!!document.querySelector('+JSON.stringify(s)+')');await c.click(s);await pause(330)};
try{
 const installed=shell('dumpsys','package','com.nongplanner.app').match(/versionName=([0-9.]+)/)?.[1];
 if(installed==='0.9.0') console.log(adb(['install','--no-incremental','-r','output/android/Nong-Planner-0.9.0-emulator-test.apk']));
 else if(installed==='0.9.1') console.log(adb(['install','--no-incremental','-r','output/android/Nong-Planner-0.9.1-emulator-test.apk']));
 else throw Error('Test expects existing emulator 0.9.0 or 0.9.1');
 report.previous=installed;
 const before=read();report.count=Object.values(before).reduce((n,x)=>n+x.length,0);
 console.log(adb(['install','--no-incremental','-r','output/android/Nong-Planner-0.9.1-emulator-test.apk']));
 await open();check(before,read());mark(installed+' in-place upgrade preserves earlier records');
 assert.equal(await c.evaluate("!!document.querySelector('[data-ink]')"),false);
 await settings();screenshot('091-settings');assert(await c.evaluate("document.documentElement.scrollWidth<=innerWidth+1"));
 await click('[data-space=save]');await click('[data-space=backups]');await click('[data-history]');await c.wait("document.querySelector('#modal select[name=pick]')?.options.length>2");
 screenshot('091-history');await click('#modal [data-close]');mark('native backup and per-record restore list');
 await click('[data-space=log]');await c.wait("document.querySelector('#modal h3')?.textContent.includes('0.9.1')");await click('#modal [data-close]');
 await click('[data-space=scan]');await c.wait('document.querySelectorAll("[data-scan]").length===2');await click('#modal [data-close]');
 await click('[data-space=connect]');await c.wait("!!document.querySelector('#modal [name=secret]')");await click('#modal [data-close]');mark('release notes, QR scanner, WebDAV configuration');
 await c.evaluate('('+installTestCloud.toString()+')()');
 await click('[data-space=connect]');await c.fill('#modal [name=address]','https://mock.invalid/demo/');await c.fill('#modal [name=user]','test');await c.fill('#modal [name=secret]','test');
 await click('#modal .modal-actions .primary');
 await c.wait("document.querySelector('[data-cloud-status]').innerText.includes('正在上传')");
 assert(await c.evaluate("document.querySelector('[data-space=now]').disabled"));
 screenshot('091-progress');await c.wait("document.querySelector('[data-cloud-status]').innerText.startsWith('已同步')",30000);
 assert.equal(await c.evaluate('window.davTest.peak'),3);
 await click('[data-space=now]');await c.wait("document.querySelector('[data-cloud-status]').innerText.startsWith('已同步')");
 await click('[data-space=now]');await c.wait("window.davTest.hits>0");
 await c.wait("document.querySelector('[data-cloud-status]').innerText.startsWith('已同步')");
 mark('in-memory DAV: progress, 3 parallel files, conditional refresh and completed status');
 await c.evaluate("window.davTest.fail=429");await click('[data-space=now]');await c.wait("document.querySelector('[data-cloud-status]').innerText.includes('请求过多')");
 screenshot('091-limit');mark('HTTP 429 rate-limit feedback');await click('[data-space=unlink]');await click('#modal .modal-actions .primary');
 c.close();await open();check(before,read());mark('all earlier records still present after restart');
 c.close();console.log(adb(['install','--no-incremental','-r','output/android/Nong-Planner-0.9.1.apk']));launch();await pause(3500);screenshot('091-release');mark('signed release install and cold start');report.passed=true;
}finally{c?.close();writeFileSync(out+'/091-checks.json',JSON.stringify(report,null,2))}

// No traffic leaves the emulator. Return test responses only for device WebDAV calls.
function installTestCloud(){
 const orig=window.fetch;let current=0,rev=0;const db=new Map();
 const track=window.davTest={peak:0,hits:0};
 window.fetch=async(url,options={})=>{
  if(url!=='/api/device')return orig(url,options);
  const d=JSON.parse(options.body);
  const result=obj=>new Response(JSON.stringify(obj));
  if(['link','unlink'].includes(d.op))return result({ok:true});
  if(d.op!=='dav')return orig(url,options);
  track.peak=Math.max(track.peak,++current);
  await new Promise(r=>setTimeout(r,110));current--;
  if(track.fail)return result({status:track.fail});
  const prev=db.get(d.name);
  if(d.method==='GET'){
   if(prev&&prev.etag===d.etag){track.hits++;return result({status:304})}
   return result(prev||{status:404});
  }
  if(d.etag==='*'?!!prev:d.etag!==prev?.etag)return result({status:412});
  db.set(d.name,{status:200,text:d.text,etag:'"'+(++rev)+'"'});
  return result({status:201});
 }
}
