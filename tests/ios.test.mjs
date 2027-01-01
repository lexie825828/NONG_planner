import test from 'node:test';
import assert from 'node:assert/strict';
import {alertsFor} from '../ios/web/reminders.js';
import {emptyState} from '../public/chat-core.js';
import {defaultPreferences,reviewScheduleItems} from '../public/planner-core.js';
const date='2026-10-23',now=Date.parse(date+'T07:00+08:00');
const status={notificationPermission:true,notifications:true};
const data=(s,extra={})=>({preferences:{...defaultPreferences(date),...extra},reviewItems:reviewScheduleItems(s,date)});
test('iPad schedules cycle from latest check-in and does not double-count it in review',()=>{
 const s=emptyState();s.habits.push({id:'a',title:'换床单',intervalUnit:'months',intervalCount:2,startedOn:'2026-08-23'});
 let list=alertsFor(data(s),status,now);
 assert.equal(list[0].id,'habits-'+date);assert.equal(list[0].when,now/1000+7200);
 assert(!list.some(x=>x.id.startsWith('daily')));
 s.habits[0].days=[date];list=alertsFor(data(s),status,now);
 assert.equal(list.find(x=>x.id.startsWith('habits')).id,'habits-2026-12-23');
 assert(!list.some(x=>x.body.includes('床单')));
});
test('iPad respects quiet time across midnight, snooze, pause and notification permission',()=>{
 const s=emptyState();s.tasks.push({id:'t',title:'个人事项',priority:'high'});
 const list=alertsFor(data(s,{dailyTime:'23:00'}),status,now);
 assert.equal(list[0].when,Date.parse('2026-10-24T08:00+08:00')/1000);
 assert(list.some(x=>x.id==='weekly-2026-10-25'));
 assert(!alertsFor(data(s,{reviewEnabled:false}),status,now).length);
 assert(!alertsFor(data(s),{},now).length);
 assert(!alertsFor(data(s,{snoozedUntil:'2026-10-25T00:00:00Z'}),status,now).some(x=>x.when<Date.parse('2026-10-25T00:00:00Z')/1000));
});
test('iPad calendar and review queue follow separate execution dates and DDL',()=>{
 const s=emptyState();s.tasks.push({id:'a',title:'学习',due:'2026-10-31',planningType:'medium',updatedAt:'2026-10-23'});
 const list=alertsFor(data(s),status,now);
 assert.equal(list.find(x=>x.id.startsWith('daily')).id,'daily-2026-10-30');
 assert.equal(list.find(x=>x.id==='daily-2026-10-31').body[0],'1');
 s.tasks[0].done=true;
 assert(!alertsFor(data(s),status,now).some(x=>x.id.startsWith('daily')));
});
