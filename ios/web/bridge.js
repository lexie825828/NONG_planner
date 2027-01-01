import {alertsFor} from './reminders.js';
// The embedded page uses the same planner API as Android. Only the local
// document can talk to Swift. No web server or external site runs in the view.
async function prepareIOS() {
  const channel=window.webkit.messageHandlers.nong;
  const call=async (action,body={})=>{
    const result=JSON.parse(await channel.postMessage(JSON.stringify({action,body})));
    if(result.error)throw Object.assign(new Error(result.error),{status:result.nativeStatus||500});
    return result;
  };
  const initial=await call('startup');
  const notify=err=>window.dispatchEvent(new CustomEvent('nong-error',{detail:err.message}));
  const ios=window.NongIOS={
    ink:body=>call('ink',body),
    voice:initial.status.preview?null:()=>call('voice'),
    status:initial.status,snapshot:initial.snapshot,refreshStatus:()=>call('status'),
    async write(snapshot){await call('snapshot',snapshot);ios.failed=false;},
    async resolveConflict(){await call('resolve');ios.status.conflict=false;},
    connect({modal,esc,busy}){
      modal('连接个人空间',`<p>不连接电脑也可以独立使用。切换到电脑后，需先选择保留哪一端的记录。断开时保留 iPad 当前数据。</p>
        <label>电脑服务地址<input type="url" name="address" placeholder="https://… 或 http://192.168.1.2:4173" value="${esc(ios.status.remote||'')}" autocapitalize="none" required></label>
        <label>电脑设置中的配对密钥<input name="secret" type="password" required autocomplete="off"></label>
        <p>建议使用 HTTPS。局域网 HTTP 未加密，只在信任的私人网络中使用。</p>
        ${ios.status.remote?'<label class="inline"><input type="checkbox" name="disconnect">断开连接，改为本机独立使用</label>':''}`,
        async v=>{
          if(busy())throw Error('正在保存或对话中，请稍后再试');
          ios.switching=true;
          try{ios.status=await call('connect',{address:v.disconnect?'':v.address.trim(),secret:v.disconnect?'':v.secret.trim()});}
          finally{ios.switching=false;}
          window.dispatchEvent(new Event('nong-server-changed'));
        },'确认切换');
      const f=document.getElementById('dialog-form');
      f.elements.disconnect?.addEventListener('change',e=>{f.elements.address.disabled=f.elements.secret.disabled=e.target.checked;});
    }
  };
  const refresh=async action=>{
    try{ios.status=await call(action);window.dispatchEvent(new Event('nong-device-ready'));}
    catch(e){notify(e);}
  };
  window.addEventListener('nong-resume',()=>refresh('status'));
  // The name is shared for compatibility with the v0.7.0 device hooks.
  window.NongAndroid={
    async request(id,path,method,raw){
      try{
        let data=JSON.parse(raw);
        if(path==='/api/coach'){
          if(ios.status.remote)delete data.modelMessages;
          else data={modelMessages:data.modelMessages,sessionId:data.sessionId};
        }
        const result=await call('api',{path,method,data});
        window.__nongNativeResult(id,200,JSON.stringify(result));
      }catch(e){window.__nongNativeResult(id,e.status||500,JSON.stringify({error:e.message}));}
    },
    ready(){call('ready').catch(notify);},
    saveFile(name,text,type){return call('export',{name,text,type});},
    deviceStatus:()=>JSON.stringify(ios.status),
    configureCalendar:()=>refresh('calendar'),
    enableReminders:()=>refresh('habits'),
    enableReviewReminders:()=>refresh('reviews'),
    getTheme:()=>JSON.stringify(initial.theme||{}),
    saveTheme:raw=>call('theme',JSON.parse(raw)).catch(notify),
    getWeekZoom:()=>initial.zoom||'',
    setWeekZoom:zoom=>call('zoom',{zoom}).catch(notify),
    haptic:kind=>call('feedback',{kind:kind||'arm'}).catch(()=>{}),
    syncPlanner:raw=>{const data=JSON.parse(raw);call('planner',{tasks:data.tasks,alerts:alertsFor(data,ios.status)}).catch(notify);},
  };
}
function showFailure(error){
  window.webkit.messageHandlers.nong.postMessage(JSON.stringify({
    action:'startupFailure',body:{message:'无法打开本机计划本。'+String(error.message||error).slice(0,180)}
  })).catch(()=>{});
  const root=document.getElementById('app');
  root.textContent='';
  const panel=document.createElement('section');
  panel.className='card startup-error';
  const text=document.createElement('p');text.textContent='未能打开本机计划本。'+error.message;
  const retry=document.createElement('button');retry.textContent='重新打开';retry.onclick=()=>location.reload();
  panel.append(text,retry);root.append(panel);
}
