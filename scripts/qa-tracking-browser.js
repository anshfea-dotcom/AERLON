'use strict';
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root=path.resolve('public');
const fixture={order:{id:'QA-TRACK-001',orderStatus:'shipped',paymentStatus:'pending',paymentMethod:'COD',createdAt:'2026-11-29T10:00:00Z',statusHistory:[{status:'confirmed',at:'2026-11-29T11:00:00Z'},{status:'shipped',at:'2026-11-30T10:00:00Z'}],items:[{name:'Check Shirt',quantity:1,color:'Chocolate',size:'M'}],shipment:{carrier:'Test Courier',trackingNumber:'QA12345'}}};
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css'};
let requests=0;
const server=http.createServer(async(req,res)=>{
 const u=new URL(req.url,'http://localhost');
 if(u.pathname==='/api/orders/track'){
  assert.equal(req.method,'POST');assert.equal(u.search,'');
  let body='';for await(const part of req)body+=part;
  const q=JSON.parse(body);requests++;
  res.setHeader('Content-Type','application/json');
  if(q.orderId==='QA-TRACK-001'&&q.phone==='9999999999')res.end(JSON.stringify(fixture));
  else{res.statusCode=404;res.end('{"error":"Not found"}');}return;
 }
 if(u.pathname.startsWith('/api/')){res.setHeader('Content-Type','application/json');res.end('{}');return;}
 let name=u.pathname==='/'?'index.html':u.pathname.slice(1);
 if(name==='store-header.js')name='assets/js/store-header.js';
 if(name==='store-header.css')name='assets/css/store-header.css';
 const file=path.resolve(root,name);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.statusCode=404;res.end();return;}
 res.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);
});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({headless:true});
 try{
  for(const width of [320,390,768,1440]){
   const page=await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
   const errors=[];page.on('pageerror',error=>errors.push(error.message));
   await page.goto('http://127.0.0.1:'+server.address().port+'/track-order.html');
   await page.locator('[name=orderId]').fill('INVALID');
   await page.locator('[name=phone]').fill('9999999999');
   await page.getByRole('button',{name:'Track order'}).click();
   await page.getByText('No matching order.',{exact:false}).waitFor();
   await page.locator('[name=orderId]').fill('QA-TRACK-001');
   await page.getByRole('button',{name:'Track order'}).click();
   await page.locator('#tracking-result').waitFor({state:'visible'});
   assert.equal(await page.locator('[aria-current=step]').count(),1);
   assert.match(await page.locator('[aria-current=step]').innerText(),/Shipped/);
   assert.match(await page.locator('#tracking-result').innerText(),/QA12345/);
   assert.match(await page.locator('#tracking-result').innerText(),/Not available yet/);
   assert.match(await page.locator('#tracking-result').innerText(),/Check Shirt/);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'Viewport overflow '+width);
   assert.equal(await page.locator('.tracking-status').evaluate(e=>getComputedStyle(e).animationName),'none');
   await page.getByText('Shipment history',{exact:true}).click();
   assert.equal(await page.locator('.tracking-events').evaluate(e=>e.open),true);
   const before=requests;await page.getByRole('button',{name:'Refresh status'}).click();
   await page.waitForFunction(()=>!document.querySelector('.tracking-actions button').disabled);
   assert.equal(requests,before+1);
   assert.equal(errors.length,0,errors.join('\n'));
   await page.close();console.log('PASS tracking viewport '+width);
  }
 }finally{await browser.close();server.close();}
})().catch(error=>{console.error(error);server.close();process.exitCode=1;});