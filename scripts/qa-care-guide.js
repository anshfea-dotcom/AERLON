'use strict';
// Offline customer-care checks. External links are inspected without sending messages.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../public');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
 try{
 for(const width of [320,360,390,430,1366]){
  const page=await browser.newPage({viewport:{width,height:800},reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.setDefaultTimeout(4000);
  await page.route('**/*',route=>{
   const url=new URL(route.request().url());
   if(url.origin!=='https://shop.test')return route.abort();
   if(url.pathname.startsWith('/api/'))return route.fulfill({json:{}});
   let file=path.resolve(root,'.'+url.pathname);
   if(!file.startsWith(root+path.sep))return route.abort();
   if(!fs.existsSync(file))file=path.join(root,'assets',path.extname(file).slice(1),path.basename(file));
   if(!fs.existsSync(file)){errors.push(file);return route.abort()}
   return route.fulfill({path:file});
  });
  for(const theme of ['light','dark']){
   await page.goto('https://shop.test/customer-care.html');await page.evaluate(t=>localStorage.setItem('aerlon_theme_v1',JSON.stringify(t)),theme);
   await page.goto('https://shop.test/customer-care.html');
   assert.equal(await page.locator('html').getAttribute('data-aerlon-theme'),theme);
   const field=page.locator('#help-search');
   await field.fill('COD');
   assert.ok(await page.locator('[href="#payment"]').isVisible());
   await field.fill('zzzznoresults');
   await page.locator('#empty-topics button').click();
   assert.equal(await page.locator('#help-topics a:visible').count(),8);
   for(const id of ['shipping','size','payment','about','privacy','terms','contact']){
    await page.locator('#help-topics [href="#'+id+'"]').click();
    assert.ok(await page.locator('#'+id).evaluate(el=>el.getBoundingClientRect().top>=document.body.firstElementChild.getBoundingClientRect().bottom-1),id);
   }
   for(const file of ['customer-care','return-refund-policy']){
    await page.goto('https://shop.test/'+file+'.html');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),file+' '+width);
    assert.equal(await page.locator('a[href^="mailto:"]').count(),1);
    assert.match(await page.locator('main').innerText(),/3 days/);
    assert.ok(await page.locator('a[href^="https://wa.me/"]').count());
    assert.deepEqual(await page.evaluate(()=>Array.from(document.querySelectorAll('a[href^="#"]')).filter(a=>!document.getElementById(a.hash.slice(1))).map(a=>a.hash)),[]);
    if(process.env.CARE_SHOTS&&width===390)await page.screenshot({path:path.join(process.env.CARE_SHOTS,file+theme+'.png')});
   }
   assert.deepEqual(errors,[]);
   console.log('PASS care, policy, search, anchors',width,theme);
  }
  await page.close();
 }
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
