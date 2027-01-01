import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {readFileSync,mkdtempSync} from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import https from 'node:https';
import {emptyState} from '../public/chat-core.js';
const {webkit}=createRequire(import.meta.url)('playwright');
const data=new Map(),servers=[],token='test-only';
let revision=0;
const dav=https.createServer({key:readFileSync('tmp/fixture.key'),cert:readFileSync('tmp/fixture.crt')},async(req,res)=>{
 if(req.headers.authorization!=='Basic '+Buffer.from('fixture:'+token).toString('base64')){res.writeHead(401);return res.end()}
 const curr=data.get(req.url);
 if(req.method==='GET'){
  if(!curr){res.writeHead(404);return res.end()}
  res.setHeader('ETag',curr.tag);return res.end(curr.raw)
 }
 if(req.method!=='PUT')throw Error('bad method');
 if(req.headers['if-none-match']==='*'?curr:req.headers['if-match']!==curr?.tag){res.writeHead(412);return res.end()}
 const bytes=[];for await(const c of req)bytes.push(c);
 data.set(req.url,{tag:'"'+(++revision)+'"',raw:Buffer.concat(bytes)});res.writeHead(201);res.end();
});
const browser=await webkit.launch();
const errors=[];
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const next=async p=>{await p.click('#modal .modal-actions .primary');await p.locator('#modal').waitFor({state:'hidden'});await wait(500)};
const click=async(p,k)=>{await p.click('[data-space='+k+']');await wait(400)};
async function start(port){
 const dir=mkdtempSync(path.resolve('tmp/lab-'));
 const s=spawn(process.execPath,['server.mjs'],{env:{...process.env,DATA_DIR:dir,PORT:String(port),NODE_EXTRA_CA_CERTS:path.resolve('tmp/fixture.crt')},stdio:'pipe'});servers.push(s);
 await new Promise((resolve,reject)=>{s.stdout.once('data',resolve);s.once('exit',reject)});
 const p=await browser.newPage({viewport:{width:1000,height:810}});p.setDefaultTimeout(6000);p.on('pageerror',e=>errors.push(e.message));
 await p.goto('http://127.0.0.1:'+port+'/');
 await p.waitForSelector('.overview-grid');await wait(600);
 return p;
}
const nav=async(p,k)=>{await p.click('nav [data-page='+k+']');await wait(440)};
async function add(p,name){
 await nav(p,'today');await p.click('[data-action=add-task]');await p.fill('#modal [name=title]',name);await next(p);
}
async function link(p){
 await nav(p,'settings');await click(p,'connect');
 await p.fill('#modal [name=address]','https://127.0.0.1:24888/demo/');
 await p.fill('#modal [name=user]','fixture');await p.fill('#modal [name=secret]',token);
 await next(p);await wait(1100);console.log('cloud:',await p.innerText('[data-cloud-status]'));
}
const records=p=>p.evaluate(async()=> (await(await fetch('/api/state',{headers:{Authorization:'Bearer '+localStorage.getItem('nong-token')}})).json()).state.tasks.map(t=>t.title));
try{
 await new Promise(r=>dav.listen(24888,'127.0.0.1',r));
 const a=await start(24880),b=await start(24881);
 await add(a,'paper');await link(a);assert(data.has('/demo/nong-v8.json'));
 await a.screenshot({path:'output/080-settings.png'});
 await click(a,'issue');const qr=await a.evaluate(async()=>{const {scan}=await import('/kit.js'),c=document.querySelector('#np-qr');const d=c.getContext('2d').getImageData(0,0,c.width,c.height);return JSON.parse(scan(d.data,c.width,c.height).data)});
 assert(qr.nonce&&!qr.pin&&!qr.token);await next(a);console.log('QR read without secrets');
 await add(b,'wine');await link(b);await click(b,'merge');await next(b);await wait(800);
 assert.deepEqual((await records(b)).sort(),['paper','wine']);await click(b,'now');await wait(1400);await click(a,'now');await wait(1700);
 assert.deepEqual((await records(a)).sort(),['paper','wine']);
 await click(a,'save');await click(a,'backups');await a.click('[data-history="0"]');await a.selectOption('#modal select[name=pick]','0');await next(a);
 await click(a,'cloudhistory');await a.waitForSelector('[data-history]');await next(a);
 await click(a,'unlink');await next(a);assert.equal((await records(a)).length,2);
 assert.deepEqual(errors,[]);console.log('two workspaces over HTTPS: first merge, automatic pull, backup restore, history and unlink passed')
}finally{for(const s of servers)s.kill();dav.close();await browser.close()}

