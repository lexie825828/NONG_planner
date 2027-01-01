import {randomBytes,randomInt,createHash} from 'node:crypto';
import {networkInterfaces} from 'node:os';
import {mkdir,readFile,rename,writeFile,unlink} from 'node:fs/promises';
import path from 'node:path';
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status})};
const releases='https://api.github.com/repos/lexie825828/NONG_planner/releases/latest';
export const codeHash=t=>createHash('sha256').update(t).digest('hex');
const addr=()=>Object.values(networkInterfaces()).flat().filter(x=>x.family==='IPv4'&&!x.internal&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(x.address)).map(x=>x.address);
const nameRule=/^nong-(v8|[a-f0-9]{64})\.json$/;
export async function dav(cfg,{method,name,text,etag}){
 const u=new URL(cfg.address);
 if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||!nameRule.test(name)||!['GET','PUT'].includes(method))fail('只支持 HTTPS WebDAV 文件夹');
 if(method==='PUT'&&!etag)fail('缺少版本');
 const headers={Authorization:'Basic '+Buffer.from(cfg.user+':'+cfg.secret).toString('base64')};
 if(method==='GET'&&name==='nong-v8.json'&&etag)headers['If-None-Match']=etag;
 if(method==='PUT'){headers[etag==='*'?'If-None-Match':'If-Match']=etag;headers['Content-Type']='application/octet-stream'}
 const r=await fetch(cfg.address.replace(/\/+$/,'')+'/'+name,{method,headers,body:method==='PUT'?text:undefined,redirect:'error',signal:AbortSignal.timeout(25000)});
 if([401,403].includes(r.status))fail('WebDAV 授权失败，请检查文件夹与应用密码');
 const value=r.ok&&method==='GET'?await r.text():'';
 if(value.length>24000000)fail('云文件过大');
 return {status:r.status,etag:r.headers.get('etag')||'',text:value};
}
export function services(dir,port){
 const folder=path.join(dir,'local-v8');
 let invite,peers=[],ready=false;
 async function get(key){try{return JSON.parse(await readFile(path.join(folder,key+'.json'),'utf8'))}catch(e){if(e.code==='ENOENT')return null;throw e}}
 async function put(key,v){
  await mkdir(folder,{recursive:true});
  const file=path.join(folder,key+'.json');
  if(v==null){await unlink(file).catch(e=>{if(e.code!=='ENOENT')throw e});return}
  const tmp=file+'.'+randomBytes(8).toString('hex');
  await writeFile(tmp,JSON.stringify(v),{mode:0o600});await rename(tmp,file);
 }
 async function init(){if(!ready){peers=await get('peers')||[];ready=true}}
 return {
 async paired(t){await init();return !!t&&peers.some(x=>x.hash===codeHash(t))},
 async redeem(data){
  await init();
  if(!invite||invite.exp<Date.now()||invite.nonce!==data.nonce||++invite.tries>5)fail('二维码已失效，请重新生成',403);
  if(invite.pin!==data.pin)fail('确认码不正确',403);
  invite=null;
  const token=randomBytes(24).toString('hex');
  const id=randomBytes(12).toString('hex');
  peers.push({id,name:String(data.name||'新设备').slice(0,32),at:Date.now(),hash:codeHash(token)});
  await put('peers',peers);
  return {token};
 },
 async run(d){
  await init();
  switch(d.op){
   case 'issue':{
    const hosts=addr().map(x=>'http://'+x+':'+port);
    invite={nonce:randomBytes(24).toString('hex'),exp:Date.now()+180000,pin:String(randomInt(100000,1000000)),tries:0};
    return {...invite,hosts};
   }
   case 'peers':return {list:peers.map(({hash,...v})=>v)};
   case 'revoke':peers=peers.filter(x=>x.id!==d.id);await put('peers',peers);return {ok:true};
   case 'release':{
    const res=await fetch(releases,{redirect:'error',signal:AbortSignal.timeout(15000)});
    if(!res.ok)fail('检查更新失败 '+res.status);
    const {tag_name,body}=await res.json();return {tag_name,body:String(body||'').slice(0,2000)}
   }
   case 'get':case 'put':
    if(!/^(vault|journal|blob-[a-f0-9]{64}|backup-[a-f0-9-]{36})$/.test(d.key))fail('本机文件名无效');
    if(d.op==='get')return {value:await get(d.key)};
    await put(d.key,d.value);return {ok:true};
   case 'dav':return dav(await get('dav'),d);
   case 'unlink':await put('dav',null);return {ok:true};
   case 'link':{
    const config={address:d.address,user:d.user,secret:d.secret};
    const res=await dav(config,{method:'GET',name:'nong-v8.json'});
    if(![200,404].includes(res.status))fail('连接失败 '+res.status);
    await put('dav',config);return {ok:true};
   }
   default:fail('未知设备操作');
  }
 }
 };
}
