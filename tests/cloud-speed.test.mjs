import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {emptyState} from '../public/chat-core.js';
import {checked,cloudRead,cloudWrite} from '../public/sync-core.js';

const device={id:'phone',name:'Android'};
function fixture(n){
 const state=emptyState();
 state.tasks=Array.from({length:n},(_,i)=>({id:'t'+i,title:'计划 '+i}));
 return checked(state)
}
function disk(){
 const db=new Map(),activity={peak:0,count:0,pending:0,requests:[],index:0};
 const io=async(method,name,text,etag)=>{
  activity.requests.push([method,name]);
  activity.peak=Math.max(activity.peak,++activity.pending);
  const seq=++activity.count;
  await sleep(seq%4+2);
  activity.pending--;
  if(seq===activity.interrupt)throw Error('断网');
  const old=db.get(name);
  if(method==='GET'){
   if(old&&etag===old.etag)return {status:304};
   return old||{status:404}
  }
  if(etag==='*'?!!old:etag!==old?.etag)return {status:412};
  if(name==='nong-v8.json'){activity.index++;assert.equal(activity.pending,0)}
  db.set(name,{status:200,etag:'"'+seq+'"',text});return {status:201}
 };
 return {io,activity}
}
test('bounded requests, progress, ordered output, unchanged cloud and locally edited records',async()=>{
 const {io,activity:a}=disk(),s=fixture(25),messages=[];
 const progress=x=>messages.push(x);
 await cloudWrite(io,await cloudRead(io,s),s,device,Date.now(),progress);
 assert.equal(a.peak,3);assert.equal(a.index,1);
 assert(messages.includes('正在上传记录与图片 · 25 / 25'));
 const previous=await cloudRead(io,emptyState(),{progress});assert.deepEqual(previous.state,s);
 assert(messages.includes('正在下载记录 · 25 / 25'));
 const local=structuredClone(s);local.tasks[2].title='changed locally';
 a.requests=[];
 assert.equal(await cloudRead(io,local,{previous}),previous);
 const fresh=await cloudRead(io,local,{base:s});assert.deepEqual(fresh.state,s);
 assert.deepEqual(a.requests,[['GET','nong-v8.json'],['GET','nong-v8.json']]);
 await cloudWrite(io,fresh,local,device);
 assert.equal(a.requests.length,4);
 const updated=await cloudRead(io,s,{previous});
 assert.deepEqual(updated.state,local);
});
test('a failed upload drains active operations, never publishes an incomplete index and can resume safely',async()=>{
 const {io,activity:a}=disk(),s=fixture(19),remote=await cloudRead(io,s);
 a.interrupt=5;
 await assert.rejects(cloudWrite(io,remote,s,device),/断网/);
 assert.equal(a.index,0);assert.equal(a.pending,0);
 await cloudWrite(io,remote,s,device);
 assert.deepEqual((await cloudRead(io,emptyState())).state,s);
 assert.equal(a.index,1)
});
test('failed downloads preserve the previous snapshot',async()=>{
 const {io,activity:a}=disk(),s=fixture(20);
 await cloudWrite(io,await cloudRead(io,s),s,device);
 const local=fixture(1);a.interrupt=a.count+3;
 await assert.rejects(cloudRead(io,local),/断网/);
 assert.deepEqual(local,fixture(1));assert.equal(a.pending,0);
 assert.deepEqual((await cloudRead(io,local)).state,s)
});
