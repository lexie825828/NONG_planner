import {hash,qr,scan} from './kit.js';
import {merge,equal,checked,keepBackups,compact,expand,cloudRead,cloudWrite,newer} from './sync-core.js';
import {emptyState} from './chat-core.js';

const collections={tasks:'任务',habits:'习惯',goals:'目标',projects:'项目',sessions:'AI 对话',memories:'AI 记忆',plannerSettings:'计划偏好',notes:'周笔记',checkins:'生活状态',reviews:'复盘',diaries:'日记'};
const fields={title:'标题',note:'备注',date:'日期',due:'截止日期',text:'内容',time:'时间',done:'完成状态',content:'正文',days:'打卡记录',priority:'优先级'};
const $=s=>document.querySelector(s),uuid=()=>crypto.randomUUID(),when=t=>new Date(t).toLocaleString('zh-CN',{hour12:false});
const count=s=>Object.entries(collections).filter(([k])=>s[k]?.length).map(([k,v])=>v+' '+s[k].length).join(' · ')||'空计划本';
const delta=(a,b)=>Object.keys(collections).flatMap(k=>(a[k]||[]).filter(x=>!x.deleted&&!b[k]?.some(y=>y.id===x.id&&!y.deleted)).map(x=>[k,x]));
export function createSpace(host){
 const {api,modal,toast,esc,ios,render,read,replace}=host;
 const mobile=!!window.NongAndroid;
 const local=mobile||['localhost','127.0.0.1','[::1]'].includes(location.hostname);
 const device=d=>api('/api/device',{method:'POST',body:JSON.stringify(d)});
 const get=async key=>(await device({op:'get',key})).value;
 const put=(key,value)=>device({op:'put',key,value});
 const io=async(method,name,text,etag)=>{
  const response=await device({op:'dav',name,method,text,etag});
  if(response.status===429)throw Object.assign(Error('云盘请求过多'),{limited:true});
  return response
 };
 let meta={id:uuid(),name:ios?'iPad':mobile?'Android':'Windows',history:[],blobs:[],auto:true},base,ready=false,queue=Promise.resolve(),error='',cloudStatus='',pulling=false,problem=null,last=0,timer,checking=false;
 const save=()=>put('vault',meta);
 const refresh=()=>{if(host.visible())render()};
 const enqueue=fn=>{const p=queue.then(fn);queue=p.catch(e=>{error='备份未保存 · '+e.message;toast(error)});return p};
 async function pack(s){
  const {tree,files}=compact(s);
  for(const [d,v] of files)if(!meta.blobs.includes(d)){await put('blob-'+d,v);meta.blobs.push(d)}
  return tree;
 }
 const unpack=tree=>expand(tree,d=>get('blob-'+d));
 function backup(reason,s=read(),removed=null){
  if(!ready)return Promise.resolve();
  const copy=structuredClone(s);
  return enqueue(async()=>{
   const row={id:uuid(),at:Date.now(),reason,summary:count(copy)};
   if(removed)row.removed=removed;
   await put('backup-'+row.id,await pack(copy));
   const all=[row,...meta.history],keep=keepBackups(all);
   meta.history=keep;
   await save();
   for(const old of all)if(!keep.includes(old))await put('backup-'+old.id,null);
   error='';
   const badge=$('[data-lastcopy]');if(badge)badge.textContent='最近备份 · '+when(row.at);
  });
 }
 let delayed;
 function changed(before,after){
  if(!ready)return;
  const removed=delta(before,after);
  if(removed.length)backup('回收站',before,removed.map(([k,x])=>[k,x.id])).catch(()=>{});
  clearTimeout(delayed);
  delayed=setTimeout(()=>{backup('自动备份').catch(()=>{});schedule()},2200);
 }
 function schedule(delay=4000){
  clearTimeout(timer);
  if(meta.address&&!problem)timer=setTimeout(()=>cloud(),Math.max(delay,retryAfter-Date.now()+250))
 }
 function setStatus(s){cloudStatus=s;const el=$('[data-cloud-status]');if(el)el.textContent=s}
 async function start(){
  if(!local||ios?.status?.preview)return;
  try{
   if(!mobile&&!host.hasToken())await host.bootstrap();
   const v=await get('vault');if(v?.id)meta=v;
   ready=true;
   if(meta.address&&meta.hasBase)base=await unpack(await get('journal'));
   if(!meta.history.length&&Object.values(read()).some(x=>x.length))await backup('升级前');
   if(meta.auto&&Date.now()-(meta.checked||0)>86400000)setTimeout(()=>updates(false),6500);
   if(meta.address)schedule(3600);
  }catch(e){ready=false;error='本机档案不可用 · '+e.message}
 }
 async function updates(manual){
  if(checking)return;checking=true;
  try{
   const info=await device({op:'release'});
   if(!/^v?\d+\.\d+\.\d+$/.test(info.tag_name))throw Error('暂无可读取的正式版本');
   meta.release={tag:info.tag_name,body:String(info.body||'').slice(0,1600)};meta.checked=Date.now();await save();
   if(manual||newer(info.tag_name))toast(newer(info.tag_name)?'发现 '+info.tag_name+'，请查看更新日志':'已是最新版本');
   refresh();
  }catch(e){if(manual)toast('检查失败 · '+e.message)}finally{checking=false}
 }
 let cached,phase='',phaseAt=0,retryAfter=0;
 function progress(text){
  phase=text;phaseAt=Date.now();setStatus(text)
 }
 function busyButton(){
  const b=$('[data-space=now]');
  if(b){b.disabled=pulling;b.textContent=pulling?'同步中…':'立即云同步'}
 }
 function waitForDevice(){
  if(problem){setStatus('有待确认的修改，请查看并合并');return true}
  if(!navigator.onLine){setStatus('网络已断开 · 联网后重试');return true}
  if(host.blocked()){
   setStatus(host.blockReason()||'等待本机保存');
   if(!problem)schedule(8000);
   return true
  }
  return false
 }
 async function cloud(manual=false){
  if(!ready||!meta.address||pulling)return;
  if(problem){if(manual)toast('请先处理冲突');return}
  if(Date.now()<retryAfter){if(manual)toast('云盘暂时限流，请稍后再试');return}
  clearTimeout(timer);
  if(waitForDevice()){if(manual)toast(cloudStatus);return}
  pulling=true;busyButton();
  const slow=setInterval(()=>{
   const seconds=Math.floor((Date.now()-phaseAt)/1000);
   if(seconds>=5)setStatus(phase+' · 等待响应 '+seconds+' 秒');
  },1000);
  try{
   progress('正在读取云端目录…');
   const localCopy=structuredClone(read());
   const previous=cached;
   const remote=await cloudRead(io,localCopy,{base,previous,progress});
   cached=remote.etag?remote:undefined;
   function outdated(){
    if(waitForDevice())return true;
    if(equal(localCopy,read()))return false;
    setStatus('本机内容有更新 · 即将重新核对');schedule();return true
   }
   if(outdated())return;
   if(!base&&remote.etag&&Object.values(remote.state).some(x=>x.length)&&!equal(localCopy,remote.state)&&Object.values(localCopy).some(x=>x.length)){
    if(!meta.joined){problem={cloud:true,base:emptyState(),remote:remote.state,first:true};setStatus('首次连接 · 请确认合并');refresh();return}
   }
   if(base&&!remote.etag)throw Error('云端索引已消失，请核对云盘地址');
   progress('正在合并变更…');
   const result=merge(base,localCopy,remote.state);
   if(result.conflicts.length){problem={cloud:true,base:base||emptyState(),remote:remote.state};setStatus('请处理云端冲突');refresh();return}
   const next=checked(result.state);
   const heartbeat=remote.index.devices.find(d=>d.id===meta.id)?.at;
   const unchanged=remote===previous&&equal(remote.state,localCopy)&&heartbeat&&Date.now()-heartbeat<86400000;
   if(!equal(next,localCopy)){
    progress('正在备份合并前的记录…');
    await backup('云端合并前',localCopy);
    if(outdated())return
   }
   const published=!unchanged&&await cloudWrite(io,remote,next,{id:meta.id,name:meta.name},Date.now(),progress);
   if(published)cached=undefined;
   if(outdated())return;
   progress('正在保存同步结果…');
   if(!equal(next,read())){replace(next);await host.flush()}
   if(!equal(next,base))await writeBase(next);
   meta.peers=remote.index.devices.filter(x=>x.id!==meta.id);meta.synced=Date.now();await save();
   if(!equal(next,read())){setStatus('本机内容有更新 · 即将重新核对');schedule();return}
   setStatus('已同步 · '+when(meta.synced));
   if(manual)toast('个人云盘同步完成');
  }catch(e){
   if(e.stale){cached=undefined;schedule(6000)}
   if(e.limited){retryAfter=Date.now()+300000;schedule(300500)}
   setStatus('保留本机记录 · '+(e.limited?'云盘请求过多，5 分钟后重试':phase.replace(/正在/,'')+' · '+e.message));if(manual)toast(cloudStatus)
  }finally{clearInterval(slow);last=Date.now();pulling=false;busyButton()}
 }

 async function writeBase(s){await queue;await put('journal',await pack(s));base=structuredClone(s);meta.hasBase=true;await save()}
 function reconcile(p){
  const snapshot=structuredClone(read());
  const {state:combined,conflicts}=merge(p.base,snapshot,p.remote);
  const label=x=>esc(x===undefined?'已删除':typeof x==='object'?JSON.stringify(x,(k,v)=>k==='dataUrl'?'[图片]':v).slice(0,400):String(x).slice(0,400));
  modal(p.first?'确认合并两台设备':'选择要保留的内容','<p>不同记录与不同字段会一起保留。合并前自动备份。</p><p>合并后 · '+esc(count(combined))+'</p>'+conflicts.map((x,i)=>'<fieldset class="np-diff"><legend>'+esc(collections[x.collection]||'记录')+' · '+esc(String(x.record).slice(0,32))+' '+esc(fields[x.field]||'')+'</legend>'+['local','remote'].map(k=>'<label><input required type="radio" name="pick'+i+'" value="'+k+'"><span>'+(k==='local'?'本机':p.cloud?'云端':'另一端')+' · '+label(x[k])+'</span></label>').join('')+'</fieldset>').join(''),async v=>{
   if(!equal(snapshot,read())||problem!==p)throw Error('数据已有变化，请重新打开');
   const choices=Object.fromEntries(conflicts.map((x,i)=>[x.key,v['pick'+i]]));
   const next=checked(merge(p.base,snapshot,p.remote,choices).state);
   await backup('合并前',snapshot);await backup('另一端原稿',p.remote);
   if(!equal(snapshot,read()))throw Error('数据已变化，请重试');
   if(p.cloud){replace(next);await host.flush();await writeBase(p.remote);meta.joined=true;problem=null;schedule();setStatus('等待上传合并结果')}
   else{await p.accept(next);problem=null;setTimeout(host.sync,0)}
   refresh();
  },'备份并合并');
 }
 function panel(){
  if(!local)return '';
  const tag=meta.release?.tag,alert=tag&&newer(tag);
  return '<section class="card settings-card np-space"><div class="settings-heading"><span class="settings-icon">☁</span><div><h2>个人云盘</h2><p>WebDAV · '+(meta.address?esc(meta.address):'未连接，继续使用现有存储')+'</p></div></div>'+
  '<div class="np-state" data-cloud-status role="status">'+esc(cloudStatus||(meta.synced?'上次同步 · '+when(meta.synced):'增量同步计划、日记、对话与 AI 记忆'))+'</div>'+
  '<div class="settings-actions">'+(meta.address?(pulling?'<button type="button" data-space="now" disabled>同步中…</button>':btn('now','立即云同步'))+btn('unlink','断开云盘'):btn('connect','连接云盘'))+btn('devices','我的设备')+(mobile?btn('scan','扫码配对'):btn('issue','生成配对码'))+'</div>'+
  (problem?'<p class="np-warn">有待确认的数据 · '+btn('merge','查看并合并')+'</p>':'')+
  '<details class="settings-help"><summary>哪些内容会同步？</summary><p>包含项目、任务、习惯、日记、聊天图片、已确认记忆和计划偏好。密钥与设备权限不上传。连接电脑后，云端合并结果也会参与电脑同步。只连接同一个人的空间。</p></details></section>'+
  '<section class="card settings-card np-space"><div class="settings-heading"><span class="settings-icon">↶</span><div><h2>历史与恢复</h2><p data-lastcopy>'+esc(error||(meta.history.length?'最近备份 · '+when(meta.history[0].at):'内容变更后自动备份'))+'</p></div></div>'+
  '<div class="settings-actions">'+btn('save','立即备份')+btn('backups','本机历史')+btn('trash','回收站')+(meta.address?btn('cloudhistory','云端历史'):'')+'</div>'+
  '<div class="np-divider"></div><div class="np-version"><b>Nong Planner 0.9.1</b><small>'+esc(alert?'发现 '+tag:meta.checked?'检查于 '+when(meta.checked):'多设备与数据保护')+'</small></div><div class="settings-actions">'+btn('check','检查更新')+btn('log','更新日志')+btn('auto',meta.auto?'自动检查 ✓':'自动检查 · 关')+'</div></section>';
 }
 function btn(k,v){return '<button type="button" data-space="'+k+'">'+v+'</button>'}
 async function history(trash,cloudMode){
  let rows=meta.history.filter(x=>(x.reason==='回收站')===trash);
  if(cloudMode)rows=(await cloudRead(io,read())).index.history;
  if(!rows.length)return toast('暂无对应记录');
  modal(trash?'回收站 · 最近 30 天':cloudMode?'云端历史':'本机历史','<p>选择历史版本，可恢复整本或单条记录。</p>'+rows.map((r,i)=>'<button class="np-row" type="button" data-history="'+i+'"><b>'+esc(r.reason||'云端快照')+' · '+esc(when(r.at))+'</b><small>'+esc(r.summary||r.rows.length+' 条记录')+'</small></button>').join(''),()=>{},'关闭');
  for(const b of document.querySelectorAll('[data-history]'))b.onclick=async()=>{
   try{
    const row=rows[Number(b.dataset.history)];
    const old=cloudMode?(await cloudRead((m,n,...args)=>n==='nong-v8.json'?{status:200,etag:'"history"',text:JSON.stringify({version:8,rows:row.rows,history:[],devices:[]})}:io(m,n,...args),read())).state:await unpack(await get('backup-'+row.id));
    const list=Object.keys(collections).flatMap(k=>old[k].filter(x=>!trash||row.removed?.some(([a,id])=>a===k&&id===x.id)).map(x=>[k,x]));
    const options=list.map(([k,x],i)=>'<option value="'+i+'">'+collections[k]+' · '+esc(String(x.title||x.text||x.date||x.id).slice(0,50))+'</option>').join('');
    $('#modal').close();
    modal('恢复记录','<p>恢复前会保留当前版本。修改将参与后续同步。</p><label>恢复范围<select name="pick" required><option value="">请选择</option>'+(trash?'':'<option value="all">替换整本计划</option>')+options+'</select></label>',async v=>{
     if(host.blocked()||problem||pulling)throw Error('请等待同步完成并处理冲突');
     await backup('恢复前');const next=structuredClone(read());
     if(v.pick==='all')replace(old);else{
      const [k,x]=list[Number(v.pick)],i=next[k].findIndex(y=>y.id===x.id);
      if(i<0)next[k].push(x);else next[k][i]=x;
      replace(checked(next));
     }
     await host.flush();toast('已恢复');schedule();
    },'确认恢复');
   }catch(e){toast(e.message)}
  };
 }
 async function pair(src){
  const img=new Image();img.src=src;await img.decode();
  const c=document.createElement('canvas'),r=Math.min(1,1500/Math.max(img.width,img.height));
  c.width=img.width*r;c.height=img.height*r;const ctx=c.getContext('2d');ctx.drawImage(img,0,0,c.width,c.height);
  const raw=scan(ctx.getImageData(0,0,c.width,c.height).data,c.width,c.height);
  if(!raw)throw Error('未识别二维码，请拍清完整方框或选择截图');
  const {address,nonce}=JSON.parse(raw.data);
  if(!/^http:\/\/(?:10\.\d+|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d+\.\d+:\d+$/.test(address)||!/^[a-f0-9]{48}$/.test(nonce))throw Error('不是有效的局域网配对码');
  $('#modal').close();
  modal('确认连接电脑','<p>请核对电脑地址 '+esc(address)+'</p><label>电脑显示的六位确认码<input name="pin" inputmode="numeric" required pattern="[0-9]{6}"></label>',async v=>{
   if(pulling||host.blocked()||problem)throw Error('请先完成当前同步');
   await backup('扫码配对前');
   await device({op:'redeem',address,nonce,pin:v.pin});
   if(ios){ios.status=await deviceStatus();ios.status.conflict=true}
   window.dispatchEvent(new Event('nong-server-changed'));
  },'确认配对');
 }
 async function deviceStatus(){return ios.refreshStatus()}
 async function action(a){
  if(!ready)throw Error(error||'请稍后再试');
  if(a==='merge'&&problem)return reconcile(problem);
  if(a==='now')return cloud(true);
  if(a==='save'){await backup('手动保留');refresh();return toast('已保存到本机历史')}
  if(['backups','trash','cloudhistory'].includes(a))return history(a==='trash',a==='cloudhistory');
  if(a==='check')return updates(true);
  if(a==='auto'){meta.auto=!meta.auto;await save();return refresh()}
  if(a==='log')return modal('版本更新','<h3>0.9.1 · 云同步提速</h3><p>显示上传、下载和保存进度，复用已核对的记录，减少重复请求。遇到限流时暂缓重试。</p>'+(ios?'<p>iPad 钢笔改用圆形笔尖，随压力和速度平滑变宽，收笔保留真实落点。支持双指轻点撤销、擦完回笔。聊天可用普通话听写，先校对再发送。</p>':'')+'<h3>0.9.0 · 手写与整理</h3><p>iPad 新增本机手写本、日周计划纸、项目随记、PDF 导出和独立备份。确认后的文字可在手机和电脑同步。原始笔迹不随普通备份或同步传输。</p><h3>0.8.0 · 多设备与数据保护</h3><p>新增 WebDAV、逐条合并、回收站、扫码配对和设备撤销。聊天图片按内容去重，保留已确认的 AI 记忆。</p><p>0.7.0 · AI 计划批量确认、对话布局与交互优化。</p><p>官方发布页</p><input readonly value="https://github.com/lexie825828/NONG_planner/releases">'+(meta.release?'<h3>'+esc(meta.release.tag)+'</h3><p class="np-notes">'+esc(meta.release.body)+'</p>':''),()=>{},'关闭');
  if(a==='connect')return modal('连接 WebDAV','<p>请先在个人云盘新建专用空文件夹，所有设备使用同一地址。首次连接会上传本机记录与图片。HTTPS 传输，云端文件未做端到端加密。</p><label>文件夹地址<input type="url" name="address" required placeholder="https://dav.jianguoyun.com/dav/NongPlanner/"></label><label>账号<input name="user" required autocomplete="off"></label><label>应用密码<input name="secret" type="password" required autocomplete="off"></label><p>首次同步前自动备份。需要支持条件写入的 WebDAV 服务。'+(!mobile?'电脑凭据保存在本机 data 目录。':'')+'</p>',async v=>{
   if(host.blocked()||problem||pulling)throw Error(host.blockReason()||'还有待处理的同步，请检查设备同步状态');
   const url=new URL(v.address.trim());if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error('请输入 HTTPS 文件夹地址');
   await backup('连接云盘前');await device({op:'link',address:url.href,user:v.user.trim(),secret:v.secret});
   cached=undefined;retryAfter=0;base=null;meta.address=url.href;meta.hasBase=false;meta.joined=false;
   await save();refresh();setTimeout(()=>cloud(true),250);
  },'备份并连接');
  if(a==='unlink')return modal('断开云盘','<p>清除本机云盘凭据，保留当前计划和云端文件。</p>',async()=>{
   if(pulling)throw Error('正在同步，请稍后再试');
   await device({op:'unlink'});cached=undefined;retryAfter=0;base=null;meta.address='';meta.peers=[];meta.hasBase=false;meta.synced=0;if(problem?.cloud)problem=null;cloudStatus='';await save();refresh()
  },'断开连接');
  if(a==='devices'){
   const peers=mobile?[]:(await device({op:'peers'})).list;
   modal('我的设备','<p>本机 · '+esc(meta.name)+'</p>'+(meta.peers||[]).map(x=>'<p>'+esc(x.name)+' · 云盘 · '+esc(when(x.at))+'</p>').join('')+peers.map(x=>'<p>'+esc(x.name)+' · '+esc(when(x.at))+' <button type="button" data-revoke="'+esc(x.id)+'">撤销配对</button></p>').join('')+'<p>扫码设备可在电脑上撤销。旧版共用密钥的设备无法单独撤销。云盘访问请在云盘管理应用密码。</p>',()=>{},'关闭');
   for(const b of document.querySelectorAll('[data-revoke]'))b.onclick=async()=>{try{await device({op:'revoke',id:b.dataset.revoke});b.parentElement.remove()}catch(e){toast(e.message)}};
  }
  if(a==='issue'){
   const info=await device({op:'issue'});if(!info.hosts.length)throw Error('未检测到局域网，请连接家庭网络');
   modal('添加手机或 iPad','<p>仅限可信局域网。请使用 start-lan 启动，在新设备选择「扫码配对」。3 分钟内有效，仅限一次。</p><select aria-label="电脑地址" id="np-host">'+info.hosts.map(h=>'<option>'+esc(h)+'</option>').join('')+'</select><canvas id="np-qr" width="490" height="490"></canvas><p>确认码　<b>'+esc(info.pin)+'</b></p>',()=>{},'关闭');
   const select=$('#np-host');select.onchange=()=>{const code=qr(0,'M');code.addData(JSON.stringify({address:select.value,nonce:info.nonce}));code.make();
    const c=$('#np-qr'),n=code.getModuleCount(),ctx=c.getContext('2d');c.height=c.width=(n+8)*8;
    ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.fillStyle='black';
    for(let i=0;i<n;i++)for(let j=0;j<n;j++)if(code.isDark(i,j))ctx.fillRect((j+4)*8,(i+4)*8,8,8);
   };select.onchange();
  }
  if(a==='scan'){
   modal('扫码配对','<p>电脑端打开「设置与同步 → 生成配对码」。对准电脑拍照，或选择二维码截图。仅在本机识别。</p><label>拍摄二维码<input type="file" accept="image/*" capture="environment" data-scan></label><label>选择照片<input type="file" accept="image/*" data-scan></label>',()=>{},'关闭');
   for(const input of document.querySelectorAll('[data-scan]'))input.onchange=async()=>{if(!input.files[0])return;const src=URL.createObjectURL(input.files[0]);try{await pair(src)}catch(e){toast(e.message)}finally{URL.revokeObjectURL(src)}};
  }
 }
 document.addEventListener('click',e=>{const a=e.target.closest('[data-space]')?.dataset.space;if(a)action(a).catch(e=>toast(e.message))});
 window.addEventListener('nong-scan',e=>{if($('[data-scan]'))pair(e.detail).catch(e=>toast(e.message))});
 for(const event of ['online','focus','nong-resume'])window.addEventListener(event,()=>{if(Date.now()-last>30000)schedule()});
 setInterval(()=>{if(!document.hidden&&Date.now()-last>=90000)cloud()},95000);
 return {panel,start,backup,changed,cloud,schedule,transferring:()=>pulling,hasConflict:()=>!!problem,lanConflict:p=>{problem=p;refresh()},clear:()=>{if(!problem?.cloud)problem=null}};
}
