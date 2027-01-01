import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {webkit,chromium}=createRequire(import.meta.url)('playwright');
for(const engine of [chromium,webkit]){
 const browser=await engine.launch(engine===chromium?{channel:'msedge'}:{});
 try{
 const p=await browser.newPage({viewport:{width:1420,height:940}});
 p.setDefaultTimeout(4500);
 const errors=[];
 p.on('pageerror',e=>{errors.push(e.message);console.log(e.message)});
 p.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,200))});
 p.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())});
 await p.goto(new URL('../output/ios/Nong-Planner-iPad-Preview.html',import.meta.url).href);
 const f=p.frameLocator('iframe');
 // Map a physical click onto the scaled sandboxed device screen.
 async function tap(selector){
   const b=f.locator(selector).first();
   await b.scrollIntoViewIfNeeded();
   await p.waitForTimeout(320);
   const point=await b.evaluate(e=>{const r=e.getBoundingClientRect();return [(r.left+r.width/2)/innerWidth,(r.top+r.height/2)/innerHeight]});
   const box=await p.locator('iframe').boundingBox();
   await p.mouse.click(box.x+box.width*point[0],box.y+box.height*point[1]);
 }
 await f.locator('.overview-grid').waitFor();
 await tap('[data-action=add-task]');
 await f.locator('#modal [name=title]').fill('测试新增');
 await tap('#modal .modal-actions .primary');
 await f.getByText('测试新增',{exact:true}).first().waitFor();
 await p.click('#rotate');await p.selectOption('#model','13');
 await tap('.nav-item[data-page=week]');
 await tap('[data-week-zoom=fit]');
 assert.equal(await f.locator('.week-day').count(),7);
 assert.equal(await f.locator('body').evaluate(e=>e.clientWidth),1032);
 await p.click('#rotate');
 await tap('.nav-item[data-page=coach]');
 await tap('[data-chat-action=new]');
 await f.locator('[data-chat-draft]').first().fill('试试模拟计划');
 await tap('.chat-compose .primary');
 await tap('[data-chat-action=batch-all]');
 assert.equal(await f.locator('[data-batch-pick]:checked').count(),2);
 await tap('#modal .modal-actions .primary');
 await tap('.nav-item[data-page=today]');
 await f.getByText('写三行阅读感受',{exact:true}).first().waitFor();
 await p.reload();await f.locator('.overview-grid').waitFor();
 assert.equal(await f.getByText('测试新增',{exact:true}).count(),0);
 assert.deepEqual(errors,[]);
 console.log(engine.name(),'offline preview, switch sizes, create, weekly, AI demo, reset passed');
 }finally{await browser.close()}
}
