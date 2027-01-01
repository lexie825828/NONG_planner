import {hash} from './kit.js';
import {emptyState,validState,migrateState,isImage} from './chat-core.js';
export const equal=(a,b)=>a===b||!!a&&!!b&&typeof a==='object'&&typeof b==='object'&&Array.isArray(a)===Array.isArray(b)&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>Object.hasOwn(b,k)&&equal(a[k],b[k]));
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
export function checked(s){
 if(!object(s)||!validState(s))throw Error('计划数据不完整，已停止替换');
 for(const k of Object.keys(emptyState()))if(s[k]&&new Set(s[k].map(x=>x.id)).size!==s[k].length)throw Error('存在重复编号，请先备份并检查数据');
 return migrateState(structuredClone(s));
}
// Three-way reconciliation. Absence is a deletion only relative to a known ancestor.
export function merge(base,local,remote,choices={}){
 const conflicts=[];
 function reconcile(b,l,r,path,record){
  if(equal(l,r)||equal(b,r))return l;
  if(equal(b,l))return r;
  const field=path.at(-1);
  if(['updatedAt','modifiedAt'].includes(field)&&typeof l==='string'&&typeof r==='string')return l>r?l:r;
  if(Array.isArray(l)&&Array.isArray(r)&&(!b||Array.isArray(b))){
   const all=[...(b||[]),...l,...r];
   if(field==='days'&&all.every(x=>typeof x==='string'))return [...new Set([...l,...r])].filter(x=>!b?.includes(x)||l.includes(x)&&r.includes(x)).sort();
   if(all.every(x=>typeof x?.id==='string')){
    const maps=[b||[],l,r].map(list=>{const m=new Map(list.map(x=>[x.id,x]));if(m.size!==list.length)throw Error('重复记录，无法自动合并');return m});
    return [...new Set([...maps[1].keys(),...maps[2].keys()])].map(id=>reconcile(maps[0].get(id),maps[1].get(id),maps[2].get(id),[...path,id],maps[1].get(id)||maps[2].get(id))).filter(x=>x!==undefined);
   }
  }
  const deleteEdit=object(b)&&object(l)&&object(r)&&['deleted','canceled'].some(k=>!!l[k]!==!!r[k]&&(l[k]||r[k]));
  if(!deleteEdit&&object(l)&&object(r)&&(!b||object(b))){
   const pairs=[];
   for(const k of new Set([...Object.keys(l),...Object.keys(r)])){
    if(['__proto__','constructor','prototype'].includes(k))throw Error('异常字段');
    const val=reconcile(b?.[k],l[k],r[k],[...path,k],record);
    if(val!==undefined)pairs.push([k,val]);
   }
   return Object.fromEntries(pairs);
  }
  const key=JSON.stringify(path);
  if(choices[key]==='remote')return r;
  if(choices[key]!=='local')conflicts.push({key,collection:path[0],field,record:record?.title||record?.date||record?.text||'',local:l,remote:r});
  return l;
 }
 const state=reconcile(base||emptyState(),local,remote,[],null);
 return {state,conflicts};
}
export function compact(state){
 const files=new Map();
 const tree=JSON.parse(JSON.stringify(state,(k,v)=>{
  if(k==='dataUrl'&&isImage({dataUrl:v})){
   const digest=hash(v);files.set(digest,v);return 'nong-image:'+digest;
  }return v;
 }));
 return {tree,files};
}
export async function expand(tree,read){
 const copy=structuredClone(tree),cache=new Map();
 for(const session of copy.sessions||[])for(const msg of session.messages||[])for(const img of msg.images||[]){
  if(!/^nong-image:[a-f0-9]{64}$/.test(img.dataUrl))continue;
  const digest=img.dataUrl.slice(11);
  if(!cache.has(digest)){
   const data=await read(digest);if(typeof data!=='string'||hash(data)!==digest||!isImage({dataUrl:data}))throw Error('图片缺失或已损坏，已保留本机数据');
   cache.set(digest,data);
  }
  img.dataUrl=cache.get(digest);
 }
 return checked(copy);
}
export function keepBackups(rows,now=Date.now()){
 const slots=new Set();
 return [...rows].sort((a,b)=>b.at-a.at).filter((r,i)=>{
  if(r.reason==='回收站')return now-r.at<30*86400000;
  if(r.reason==='手动保留')return true;
  const d=new Date(r.at),age=(now-r.at)/86400000;
  const bucket=age<7?'d'+d.toDateString():age<35?'w'+Math.floor((r.at/86400000+3)/7):age<366?'m'+d.getFullYear()+'-'+d.getMonth():null;
  const keep=i<10||bucket&&!slots.has(bucket);
  if(bucket)slots.add(bucket);
  return keep;
 });
}
// Native JSON encoders can reorder dictionary keys between launches.
function stable(value){return JSON.stringify(value,(_,v)=>object(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)}
const indexName='nong-v8.json';
// Transfer immutable objects concurrently. Wait for in-flight requests on failure;
// publish the conditional index only after every object has passed verification.
async function transfer(items,limit,label,progress,work){
 if(!items.length)return;
 let cursor=0,completed=0,failure;
 const report=()=>progress?.(label+' · '+completed+' / '+items.length);
 report();
 async function run(){
  while(!failure&&cursor<items.length){
   const item=items[cursor++];
   try{await work(item);completed++;report()}
   catch(e){failure??=e}
  }
 }
 await Promise.all(Array.from({length:Math.min(limit,items.length)},run));
 if(failure)throw failure;
}
async function fetchObject(io,digest){
 const obj=await io('GET','nong-'+digest+'.json');
 if(obj.status!==200)throw Error('读取云端文件失败 · HTTP '+obj.status);
 if(hash(obj.text)!==digest)throw Error('云端记录不完整，已停止覆盖');
 return obj.text
}
export async function cloudRead(io,local,{base,progress,previous}={}){
 const res=await io('GET',indexName,undefined,previous?.etag);
 if(res.status===304&&previous)return previous;
 if(res.status===404)return {etag:'',state:emptyState(),index:{version:8,rows:[],devices:[],history:[]}};
 if(res.status!==200)throw Error('读取云端目录失败 · HTTP '+res.status);
 if(!res.etag||res.etag.startsWith('W/'))throw Error('云盘未提供强 ETag，已暂停写入以保护数据');
 const index=JSON.parse(res.text);
 if(previous&&res.etag===previous.etag&&equal(previous.index,index))return previous;
 if(index.version!==8||!Array.isArray(index.rows)||!Array.isArray(index.history)||!Array.isArray(index.devices))throw Error('云端索引不兼容');
 const state=emptyState(),needed=new Set(),known=new Map(),files=new Map();
 for(const [k,digest] of index.rows){
  if(!Object.hasOwn(state,k)||!/^[a-f0-9]{64}$/.test(digest))throw Error('无效的云端索引');
  needed.add(digest)
 }
 // The last successful snapshot already contains most of the cloud's old values.
 for(const source of [base,local]){
  if(!source)continue;
  const pack=compact(source);
  for(const [id,data] of pack.files)files.set(id,data);
  for(const rows of Object.values(pack.tree))for(const row of rows){
   const digest=hash(stable(row));
   if(needed.delete(digest))known.set(digest,row)
  }
  if(!needed.size)break
 }
 await transfer([...needed],3,'正在下载记录',progress,async digest=>{
  known.set(digest,JSON.parse(await fetchObject(io,digest)))
 });
 for(const [k,digest] of index.rows)state[k].push(known.get(digest));
 const missing=new Set();
 for(const session of state.sessions)for(const m of session.messages||[])for(const img of m.images||[]){
  if(/^nong-image:[a-f0-9]{64}$/.test(img.dataUrl)&&!files.has(img.dataUrl.slice(11)))missing.add(img.dataUrl.slice(11))
 }
 await transfer([...missing],2,'正在下载图片',progress,async digest=>{
  files.set(digest,await fetchObject(io,digest))
 });
 const full=await expand(state,async d=>files.get(d));
 return {etag:res.etag,index,state:full};
}
export async function cloudWrite(io,remote,next,device,now=Date.now(),progress){
 const {files,tree}=compact(checked(next)),rows=[],known=new Set(remote.index.rows.map(x=>x[1]));
 const old=compact(remote.state);
 for(const d of old.files.keys())known.add(d);
 for(const [k,list] of Object.entries(tree).sort(([a],[b])=>a.localeCompare(b))){
  if(!Object.hasOwn(emptyState(),k))throw Error('云同步暂不支持该数据类型');
  for(const row of list){
   const raw=stable(row),digest=hash(raw);
   files.set(digest,raw);rows.push([k,digest]);
  }
 }
 const peers=remote.index.devices.filter(d=>d.id!==device.id);
 const me=remote.index.devices.find(d=>d.id===device.id);
 if(remote.etag&&equal(rows,remote.index.rows)&&me&&now-me.at<86400000)return;
 const pending=[...files].filter(([digest])=>!known.has(digest));
 await transfer(pending,3,'正在上传记录与图片',progress,async ([digest,raw])=>{
  const r=await io('PUT','nong-'+digest+'.json',raw,'*');
  if(r.status===412){
   const old=await io('GET','nong-'+digest+'.json');if(old.status!==200||hash(old.text)!==digest)throw Error('附件校验失败');
  }else if(![200,201,204].includes(r.status))throw Error('记录上传失败 '+r.status);
 });
 progress?.('正在提交云端版本…');
 const history=remote.index.history.slice();
 if(remote.etag&&!equal(rows,remote.index.rows))history.push({at:remote.index.at||now,rows:remote.index.rows});
 const data={version:8,at:now,rows,history:keepBackups(history,now),devices:[{...device,at:now},...peers].slice(0,32)};
 const r=await io('PUT',indexName,JSON.stringify(data),remote.etag||'*');
 if(r.status===412)throw Object.assign(Error('另一台设备刚完成同步，稍后自动重试'),{stale:true});
 if(![200,201,204].includes(r.status))throw Error('未更新云端索引 '+r.status);
 return true;
}
export function newer(tag){
 const v=/^v?(\d+)\.(\d+)\.(\d+)$/.exec(tag);
 if(!v)return false;
 for(let i=0;i<3;i++){const diff=Number(v[i+1])-[0,9,1][i];if(diff)return diff>0}
 return false;
}
