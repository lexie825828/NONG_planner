import {addDays} from '../../public/planner-core.js';
// Notifications are one-shot, recomputed on edits, permission changes and foreground.
export function alertsFor({preferences:p,reviewItems},status,now=Date.now()){
 const today=new Date(now+28800000).toISOString().slice(0,10);
 const at=(date,time)=>Date.parse(date+'T'+time+':00+08:00');
 const quiet=time=>p.quietFrom!==p.quietTo&&(p.quietFrom<p.quietTo?time>=p.quietFrom&&time<p.quietTo:time>=p.quietFrom||time<p.quietTo);
 const rows=[],groups=new Map();
 function plan(date,time,kind,title,body){
   if(quiet(time)){
     if(p.quietFrom>p.quietTo&&time>=p.quietFrom)date=addDays(date,1);
     time=p.quietTo;
   }
   const when=at(date,time);
   if(!Number.isFinite(when)||when<=now||(kind!=='habits'&&when<(Date.parse(p.snoozedUntil)||0)))return;
   const id=kind+'-'+date;
   if(!rows.some(x=>x.id===id))rows.push({id,when:when/1000,title,body});
 }
 if(status.notifications){
   for(const item of reviewItems.filter(x=>x.category==='循环习惯到期')){
     let day=item.eligibleOn<today?today:item.eligibleOn;if(at(day,p.dailyTime)<=now)day=addDays(day,1);
     groups.set(day,(groups.get(day)||0)+1);
   }
   for(const [day,count] of groups){
     const date=day;
     plan(date,p.dailyTime,'habits','循环习惯到期',count+' 项习惯等待打卡，点开查看。');
   }
 }
 if(status.notificationPermission&&p.reviewEnabled){
   for(let i=0;i<35;i++){
     const date=addDays(today,i);
     const count=new Set(reviewItems.filter(x=>x.eligibleOn<=date&&(!status.notifications||x.category!=='循环习惯到期')).map(x=>x.title)).size;
     if(count)plan(date,p.dailyTime,'daily','今日梳理',count+' 件重要任务、项目或习惯值得回看。');
     if(new Date(date+'T12:00Z').getUTCDay()===Number(p.weeklyDay))plan(date,p.weeklyTime,'weekly','周末复盘','回看本周的进展，为下周选出最重要的一步。');
   }
 }
 return rows.sort((a,b)=>a.when-b.when).slice(0,60);
}
