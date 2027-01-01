// Offline interaction preview. No app server, production records or external requests.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {emptyState} from '../public/chat-core.js';
const read=name=>readFileSync(new URL('./NongPlanner.swiftpm/Web/'+name,import.meta.url),'utf8');
function mockDevice(seed){
  const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  const later=n=>new Date(Date.parse(today)+86400000*n).toISOString().slice(0,10);
  seed.projects=[{id:'books',title:'春日读书计划',planningType:'medium',area:'爱好',due:later(28),why:'读完一本喜欢的书，写下自己的想法。'}];
  seed.tasks=[
    {id:'a',title:'读完第一章，标出喜欢的句子',time:'09:30',date:today,priority:'high',duration:30,project:'books'},
    {id:'b',title:'午后去公园散步',date:today,time:'15:00',duration:25},
    {id:'c',title:'整理本周的读书笔记',date:today,time:'20:00',project:'books',duration:20},
    {id:'d',title:'选一本新书',date:later(1),time:'11:00'}
  ].map(x=>({planningType:'short',done:false,...x}));
  seed.habits=[{id:'water',title:'起床喝一杯水',days:[today]},{id:'stretch',title:'晚间拉伸',days:[]},{id:'plants',title:'给绿植浇水',days:[],startedOn:later(-5),intervalCount:1,intervalUnit:'weeks'}];
  const status={remote:'',calendar:false,notifications:false,notificationPermission:false};
  let snapshot={revision:0,state:seed};
  const channel={async postMessage(raw){
    const {action,body}=JSON.parse(raw);
    let out={ok:true};
    switch(action){
      case 'startup':out={status,snapshot,theme:{paper:'blue',surface:'blue',accent:'blue'}};break;
      case 'snapshot':snapshot=body;break;
      case 'status':out=status;break;
      case 'connect':case 'habits':case 'calendar':case 'reviews':case 'export':
        out={error:'预览不连接设备或写入真实文件'};break;
      case 'api':
        if(body.path==='/api/settings'){
          out=body.method==='GET'?{ai:{url:'',model:'示例回复',hasKey:false},calendarPath:'/calendar.ics'}:{error:'预览不保存模型设置'};
        }else if(body.path==='/api/state')out=snapshot;
        else if(body.path==='/api/coach'){
          const proposals=['写三行阅读感受','整理明天要读的章节'].map((title,i)=>({kind:'task',operation:'create',data:{title,date:today,planningType:'short',time:i?'21:20':'21:00',duration:15,project:'books'}}));
          out={rawContent:JSON.stringify({reply:'这是本机模拟回复。试试勾选下面两项中的一项，确认后回到今日总览查看。',proposals})};
        }else out={error:'仅供界面预览'};
    }
    return JSON.stringify(out);
  }};
  Object.defineProperty(window,'webkit',{configurable:true,value:{messageHandlers:{nong:channel}}});
  // Do not invite real credentials or imports in an ephemeral demo.
  new MutationObserver(()=>{
    for(const el of document.querySelectorAll('#settings-form input,#settings-form button,[data-action="android-server"],[data-action="import"],[data-action="export"],[data-action="download-calendar"],[data-action="calendar-url"]')){
      el.disabled=true;el.title='预览模式不读取或保存真实资料';
    }
  }).observe(document.getElementById('app'),{childList:true,subtree:true});
}
const script=read('planner.js'),css=read('planner.css');
if(/<\/script/i.test(script)||/<\/style/i.test(css))throw Error('Unexpected embedded end tag');
const inner=read('index.html').replace(/<meta http-equiv="Content-Security-Policy"[^>]+>/,`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; base-uri 'none'; form-action 'none'">`)
.replace('<link rel="stylesheet" href="planner.css">',()=>'<style>'+css+'</style>')
.replace('<script src="planner.js"></script>',()=>'<script>('+mockDevice.toString()+')('+JSON.stringify(emptyState())+');\n'+script+'</script>');
const html=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Nong Planner · iPad Pro 预览</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
*{box-sizing:border-box}body{background:#e6ecf3;color:#263c54;font:14px/1.55 "Microsoft YaHei",sans-serif;margin:0;display:flex;flex-direction:column;height:100dvh}
header{display:flex;align-items:center;gap:12px;justify-content:space-between;flex-wrap:wrap;background:#fff;padding:12px 22px;border-bottom:1px solid #d4dee8}strong{font:600 20px Georgia;color:#385979}small{margin-left:10px;font-size:13px}nav{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
select,button{border:1px solid #cedae5;border-radius:9px;padding:8px 14px;color:inherit;background:#fff;font:inherit;cursor:pointer}button:hover{background:#edf4fa}#rotate{background:#385979;color:white}
main{flex:1;min-height:0;overflow:auto;display:flex;padding:16px}#space{position:relative;flex:none;margin:auto}iframe{border:0;background:#fbfcff;transform-origin:top left;position:absolute;left:0;top:0;border-radius:19px;box-shadow:0 0 0 7px #182028,0 8px 32px #20456749}footer{padding:4px 12px 10px;text-align:center;font-size:13px}#size{font-variant-numeric:tabular-nums;color:#4e6682}
</style></head><body>
<header><div><strong>Nong Planner</strong><small>iPad Pro 界面预览</small></div>
<nav><span id="size"></span><select id="model" aria-label="选择尺寸"><option value="11">11 英寸</option><option value="13">13 英寸</option></select><button id="rotate">切换竖屏</button><button id="scale">原始大小</button><button id="reset">重置示例</button></nav></header>
<main><div id="space"><iframe title="计划本试用" sandbox="allow-scripts allow-modals allow-forms"></iframe></div></main>
<footer>仅本机预览 · 刷新即清空 · AI 使用示例回复 · 日历和通知不连接系统 · 请使用虚构资料</footer>
<script>
const el=id=>document.getElementById(id),frame=document.querySelector('iframe'),area=document.querySelector('main');
let portrait=false,actual=false;
function resize(){
 let [w,h]=el('model').value==='11'?[1210,834]:[1376,1032];if(portrait)[w,h]=[h,w];
 const ratio=actual?1:Math.max(.1,Math.min(1,(area.clientWidth-36)/w,(area.clientHeight-36)/h));
 frame.width=w;frame.height=h;frame.style.transform='scale('+ratio+')';
 el('space').style.width=w*ratio+'px';el('space').style.height=h*ratio+'px';
 el('size').textContent=w+' × '+h+' · '+Math.round(ratio*100)+'%';
 el('rotate').textContent=portrait?'切换横屏':'切换竖屏';
 el('scale').textContent=actual?'适应窗口':'原始大小';
}
el('model').onchange=resize;
el('rotate').onclick=()=>{portrait=!portrait;resize()};
el('scale').onclick=()=>{actual=!actual;resize()};
el('reset').onclick=()=>{if(confirm('清空本次试用记录，恢复初始示例？'))location.reload()};
new ResizeObserver(resize).observe(area);resize();
frame.srcdoc=decodeURIComponent(escape(atob('${Buffer.from(inner).toString('base64')}')));
</script></body></html>`;
const output=new URL('../output/ios/',import.meta.url);
mkdirSync(output,{recursive:true});
writeFileSync(new URL('Nong-Planner-iPad-Preview.html',output),html);
