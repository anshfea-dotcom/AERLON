'use strict';
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const root=path.resolve('public');
const fixture={order:{id:'QA-TRACK-001',orderStatus:'shipped',paymentStatus:'pending',paymentMethod:'COD',createdAt:'2026-11-29T10:00:00Z',statusHistory:[{status:'confirmed',at:'2026-11-29T11:00:00Z'},{status:'shipped',at:'2026-11-30T10:00:00Z'}],items:[{name:'Check Shirt',quantity:1,color:'Chocolate',size:'M'}],shipment:{carrier:'Test Courier',trackingNumber:'QA12345'}}};
const express = require('express');
const { sendSafeError } = require('../services/store/safe-errors');
const app = express();
app.use(express.json());
let requests = 0;
app.use('/api/orders/track', (req, res, next) => {
  if (req.method === 'POST') {
    assert.equal(req.originalUrl, '/api/orders/track');
    requests++;
  }
  next();
});
const phone = '9999999999';
require('../services/store/customers')(app, {
  getOrder: async id => {
    if (id === 'QA-ERROR') throw Error('synthetic private failure');
    if (id !== fixture.order.id) return null;
    return { ...fixture.order, customer: { phone: fixture.phone || phone }, internalNote: 'private' };
  }
});
app.use((error, req, res, next) => sendSafeError(req, res, error));
app.use(express.static(root));
app.use(express.static(path.join(root, 'assets/js')));
app.use(express.static(path.join(root, 'assets/css')));
const server = http.createServer(app);
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({headless:true});
 try{
  for(const width of [320,390,430,768,1024,1440]){
   const page=await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
   const errors=[];page.on('pageerror',error=>errors.push(error.message));
   await page.goto('http://127.0.0.1:'+server.address().port+'/track-order.html');
   await page.locator('[name=orderId]').fill('INVALID');
   await page.locator('[name=phone]').fill('9999999999');
   await page.locator('#tracking-form button').click();
   await page.getByText('No matching order.',{exact:false}).waitFor();
   if (width===390) { fixture.phone='+449999999999'; await page.locator('[name=countryCode]').selectOption('+44'); }
   await page.locator('[name=orderId]').fill('QA-TRACK-001');
   await page.locator('#tracking-form button').click();
   await page.locator('#tracking-result').waitFor({state:'visible'});
   assert.equal(await page.locator('[name=countryCode]').inputValue(),width===390?'+44':'+91');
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
   if (width === 1440) {
     await page.emulateMedia({ reducedMotion: 'no-preference' });
     assert.equal(await page.locator('.current .tracking-dot').evaluate(e => getComputedStyle(e).animationName), 'tracking-pop');
     for (const status of ['cancelled', 'delivered']) {
       fixture.order.orderStatus = status;
       await page.getByRole('button', { name: 'Refresh status' }).click();
       await page.locator('.tracking-status h2', { hasText: new RegExp(status, 'i') }).waitFor();
     }
     const api = '/api/orders/track';
     const post = (orderId, number = phone) => page.request.post(new URL(api, page.url()).href, {data:{orderId,phone:number,countryCode:'+91'}});
     const valid = await post(fixture.order.id);
     assert.match(valid.headers()['cache-control'], /no-store/);
     assert.deepEqual(Object.keys((await valid.json()).order).sort(), Object.keys(fixture.order).sort());
     const wrongPhone = await post(fixture.order.id, '9999999998');
     const missing = await post('QA-MISSING');
     assert.equal(wrongPhone.status(), 404);
     assert.deepEqual(await wrongPhone.json(), await missing.json());
     assert.equal((await post(fixture.order.id, phone + '1')).status(), 400);
     const failure = await post('QA-ERROR');
     assert.equal(failure.status(), 500);
     assert.equal((await failure.json()).error, 'Internal server error');
     assert.equal((await page.request.get(new URL(api, page.url()).href)).status(), 404);
     assert.equal(requests, 25);
     assert.equal((await post(fixture.order.id)).status(), 429);
   }
   delete fixture.phone;
   await page.close();console.log('PASS tracking viewport '+width);
  }
  await require('./qa-store-theme-browser')(browser);
  require('node:child_process').execFileSync(process.execPath,['scripts/qa-storefront-polish.js'],{stdio:'inherit'});
 }finally{await browser.close();server.close();}
})().catch(error=>{console.error(error);server.close();process.exitCode=1;});