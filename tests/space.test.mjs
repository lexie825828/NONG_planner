import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyState} from '../public/chat-core.js';
import {merge,checked,keepBackups,compact,expand,cloudRead,cloudWrite,newer} from '../public/sync-core.js';
import {services} from '../services.mjs';
import {mkdtemp} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const image='data:image/png;base64,AAAA';
function demo(){
 const s=emptyState();
 s.tasks=[{id:'t',title:'论文',note:'旧',date:'2026-10-26'}];s.habits=[{id:'h',days:['1']}];
 s.sessions=[{id:'s',messages:[{id:'m',text:'测试',role:'user',images:[{dataUrl:image}]}]}];
 s.memories=[{id:'m',text:'偏好早起'}];return checked(s)
}
test('two offline edits, habit check-ins, AI memory and parallel messages',()=>{
 const b=demo(),a=demo(),r=demo();
 a.tasks[0].note='新';r.tasks[0].date='2026-11-01';a.habits[0].days.push('2');r.habits[0].days.push('3');
 a.sessions[0].messages.push({id:'a',role:'user',text:'1'});r.sessions[0].messages.push({id:'b',role:'assistant',text:'2'});
 r.memories.push({id:'r',text:'新记忆'});const m=merge(b,a,r);
 assert.equal(m.conflicts.length,0);assert.equal(m.state.tasks[0].note,'新');assert.equal(m.state.tasks[0].date,'2026-11-01');assert.equal(m.state.memories.length,2);assert.equal(m.state.sessions[0].messages.length,3);assert.deepEqual(m.state.habits[0].days,['1','2','3'])
});
test('same field and delete vs edit wait for manual decision',()=>{
 const b=demo(),a=demo(),r=demo();a.tasks[0].title='a';r.tasks[0].title='r';
 for(const kind of ['title','soft','hard']){
  if(kind==='soft')a.tasks[0].deleted=true;if(kind==='hard')a.tasks=[];
  const cs=merge(b,a,r).conflicts;assert.equal(cs.length,1);
  assert.equal(merge(b,a,r,{[cs[0].key]:'remote'}).state.tasks[0].title,'r')
 }
 assert.equal(merge(b,a,b).state.tasks.length,0)
});
test('deduplicated attachments, corrupted record and old-schema defaults',async()=>{
 const a=demo();a.sessions[0].messages[0].images.push({dataUrl:image});
 const {tree,files}=compact(a);assert.equal(files.size,1);assert(!JSON.stringify(tree).includes(image));assert.deepEqual(await expand(tree,d=>files.get(d)),a);
 await assert.rejects(()=>expand(tree,()=>null));assert.throws(()=>checked({}));
});
test('conditional WebDAV upload, changed objects only, stale writer, sync history and read integrity',async()=>{
 const db=new Map(),writes=[];
 let rev=0;
 const io=async(method,name,text,tag)=>{
  const old=db.get(name);
  if(method==='GET')return old||{status:404};
  if(tag==='*'?!!old:tag!==old?.etag)return {status:412};
  db.set(name,{status:200,etag:'"'+(++rev)+'"',text});writes.push(name);return {status:201}
 };
 const a=demo(),me={id:'a',name:'phone'};
 await cloudWrite(io,await cloudRead(io,a),a,me);
 const r=await cloudRead(io,emptyState());assert.deepEqual(r.state,a);
 writes.length=0;a.tasks[0].note='new';await cloudWrite(io,r,a,me);assert.equal(writes.length,2);
 const other=demo();other.tasks[0].note='b';await assert.rejects(()=>cloudWrite(io,r,other,{id:'b'}),/稍后/);
 const curr=await cloudRead(io,emptyState());assert.deepEqual(curr.state,a);assert.equal(curr.index.history.length,1);
 db.get('nong-'+curr.index.rows[0][1]+'.json').text='bad';await assert.rejects(()=>cloudRead(io,emptyState()),/不完整/);
 await assert.rejects(()=>cloudRead(async()=>({status:200}),a),/ETag/);
});
test('QR expires on first use, private token revocable, no secrets in device listing',async()=>{
 const s=services(await mkdtemp(path.join(os.tmpdir(),'npqr-')),4173);
 const info=await s.run({op:'issue'});await assert.rejects(()=>s.redeem({...info,pin:'0'}));
 const {token}=await s.redeem(info);assert(await s.paired(token));await assert.rejects(()=>s.redeem(info));
 const {list}=await s.run({op:'peers'});assert(!JSON.stringify(list).includes(token));await s.run({op:'revoke',id:list[0].id});assert(!await s.paired(token));
});
test('backup rotation and stable updates',()=>{
 const now=Date.now(),rows=Array.from({length:500},(_,i)=>({at:now-i*86400000}));
 rows.push({at:0,reason:'手动保留'});const kept=keepBackups(rows,now);
 assert(kept.length<32);assert(kept.includes(rows.at(-1)));assert(newer('v0.10.0'));assert(!newer('v0.8.0'));assert(!newer('v0.9.0-beta'));assert(!newer('v0.9.0'));assert(!newer('v0.9.1'));assert(newer('v0.9.2'))
})
