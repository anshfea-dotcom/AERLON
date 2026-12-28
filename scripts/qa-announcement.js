"use strict";
/* Admin mobile and desktop visual/interaction smoke with mock APIs; no production changes. */
const assert=require("node:assert/strict");
const http=require("node:http");
const fs=require("node:fs");
const path=require("node:path");
const {chromium}=require("playwright");
const root=path.resolve(__dirname,"../public");
const types={".html":"text/html",".js":"application/javascript",".css":"text/css",".svg":"image/svg+xml",".png":"image/png",".jpg":"image/jpeg"};

// Run the real header handlers against an isolated settings row.
const routes={};
const app=Object.fromEntries(['get','post','put','patch','delete'].map(method=>[method,(path,...handlers)=>{routes[method+' '+path]=handlers}]));
const newsletter=require.resolve('../services/store/newsletter');
require.cache[newsletter]={exports:()=>{}};
let header={brandText:'AERLON',announcement:'Shop our collection'};
const pool={query:async(sql,params)=>{
 assert.equal(params[0],'storefront_header');
 if(sql.includes('INSERT INTO'))header=JSON.parse(params[1]);
 return {rows:[{data:header}]};
}};
const owner=()=>{}, admin=()=>{};
require('../services/store/storefront')(app,{pool,cleanText:require('../services/catalogue/catalogue').cleanText,requireOwner:owner,requireAdmin:admin,audit:async()=>{}});
assert.deepEqual(routes['put /api/admin/storefront/header'].slice(0,2),[admin,owner]);
const server=http.createServer(async(req,res)=>{
 const pathname=decodeURIComponent(new URL(req.url,"http://localhost").pathname);
 if(pathname.startsWith("/api/")){
   const reply=data=>{res.writeHead(200,{"Content-Type":"application/json","X-Session-Remaining-Ms":"3600000"});res.end(JSON.stringify(data));};
   if(['/api/admin/storefront/header','/api/storefront/header'].includes(pathname)){
    let raw='';for await(const chunk of req)raw+=chunk;
    const handler=routes[req.method.toLowerCase()+' '+pathname].at(-1);
    return handler({body:raw?JSON.parse(raw):{},session:{admin:{}}},{json:reply,status:code=>({json:data=>{res.writeHead(code);res.end(JSON.stringify(data))}})},err=>{throw err});
   }
   if(pathname==="/api/admin/me")return reply({authenticated:true,isOwner:true,username:"admin-qa",displayName:"Admin QA",role:"owner",permissions:["orders.view","orders.update","products.view","products.manage","customers.view","analytics.view","audit.view","invoices.issue"]});
   if(pathname==="/api/admin/notifications/deleted")return reply({deletedKeys:[]});
   if(pathname==="/api/admin/orders")return reply({orders:[{id:"QA-001",orderStatus:"processing",paymentStatus:"pending",createdAt:"2026-11-28T12:00:00Z",total:999,customer:{name:"Example Customer",phone:"9999999999",email:"qa@example.test"}}]});
   if(pathname==="/api/admin/inventory/alerts")return reply({alerts:[{id:"stock-1",productId:"test-product",productName:"Sample Shirt",quantity:2,color:"Black",size:"M"}]});
   if(pathname==="/api/admin/automations")return reply({alerts:[]});
   if(pathname==="/api/admin/products")return reply({products:[],categories:["Shirts","Hoodies"]});
   if(pathname==="/api/admin/catalogue/taxonomy")return reply({products:[],categories:[{name:"Shirts",count:2},{name:"Hoodies",count:0}],brands:[]});
   if(pathname==="/api/admin/inventory")return reply({products:[],inventory:[],items:[]});
   return reply({products:[],orders:[],alerts:[],data:[],items:[],banners:[],warehouses:[]});
 }
 let file=pathname==="/" ? path.join(root,"admin.html") : path.resolve(root,"."+pathname);
 if(!file.startsWith(root+path.sep)&&file!==path.join(root,"admin.html")){res.writeHead(403);res.end();return;}
 if(!fs.existsSync(file)||!fs.statSync(file).isFile()){
   const name=pathname.replace(/^[/]+/, "");
   file=["assets/js","assets/css","assets/images"].map(d=>path.join(root,d,name)).find(p=>fs.existsSync(p)&&fs.statSync(p).isFile());
 }
 if(!file){res.writeHead(404);res.end();return;}
 res.writeHead(200,{"Content-Type":types[path.extname(file)]||"application/octet-stream"});
 fs.createReadStream(file).pipe(res);
});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
 try{
 const bad=await fetch(base+'/api/admin/storefront/header',{method:'PUT',body:JSON.stringify({announcement:'Offer',announcementHighlight:{start:-1,end:88}})});
 assert.equal(bad.status,400);
 const put=(body)=>fetch(base+'/api/admin/storefront/header',{method:'PUT',body:JSON.stringify(body)});
 for(const announcementHighlights of [{start:0,end:2},[null],[{start:1,end:2}],[{start:0,end:1}],[{start:2,end:3}]]){
   assert.equal((await put({announcement:'🎁 Sale',announcementHighlights})).status,400);
 }
 const old=await put({announcement:'Old offer',announcementHighlight:{start:4,end:9}});
 assert.equal(old.status,200);
 assert.deepEqual(header.announcementHighlights,[{start:4,end:9}]);
 // Simulate the previously stored single-range settings row, without the new field.
 delete header.announcementHighlights;
 for(const width of [390,320,1366]){
  const page=await browser.newPage({viewport:{width,height:844},isMobile:width<600,hasTouch:width<600});
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const loc=s=>page.locator(s);
  const input=loc('#announcementText');
  const open=async()=>{
    await page.goto(base+'/admin.html');
    await loc('#app:not(.hidden)').waitFor();
    if(!await loc('#settingsNav').isVisible())await loc('#workspaceMenu').click();
    await loc('#settingsNav').click();
    await page.waitForFunction(()=>document.querySelector('#announcementText').value.length>0);
  };
  const save=async()=>{
    const request=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/storefront/header'));
    await loc('#headerSettingsForm button[type=submit]').click();
    assert.ok((await request).ok());
  };
  await open();
  if(width===390)assert.deepEqual(await loc('#announcementPreview .announcement-red').allTextContents(),['offer']);
  const click=async id=>width<600 ? loc(id).tap() : loc(id).click();
  const select=async phrase=>input.evaluate((el,value)=>{
    const start=el.value.indexOf(value);if(start<0)throw Error('Missing selection: '+value);
    el.focus();el.setSelectionRange(start,start+value.length);
  },phrase);
  const marked=()=>loc('#announcementPreview .announcement-red').allTextContents();
  const offer='Free shipping above ₹1,999. Get 10% extra off on ₹2,499.';
  await input.fill(offer);
  // Select in reverse order and check that ranges are rendered in text order.
  await select('10% extra off');await click('#announcementMark');
  await select('Free shipping');await click('#announcementMark');
  assert.deepEqual(await marked(),['Free shipping','10% extra off']);
  await select('Free shipping');await click('#announcementMark');
  assert.deepEqual(await marked(),['Free shipping','10% extra off']);
  await input.fill('✨ '+offer);
  assert.deepEqual(await marked(),['Free shipping','10% extra off']);
  await input.fill('✨ '+offer.replace('10%','15%'));
  assert.deepEqual(await marked(),['Free shipping']);
  await select('15% extra off');await click('#announcementMark');
  await save();await open();
  assert.deepEqual(await marked(),['Free shipping','15% extra off']);
  await page.goto(base+'/index.html');
  const red=loc('#announcementStrip .announce-group').first().locator('.announcement-red');
  await red.first().waitFor();
  assert.deepEqual(await red.allTextContents(),['Free shipping','15% extra off']);
  assert.equal(await loc('#announcementStrip').count(),1);
  assert.equal(await loc('#announcementStrip .announce-group').first().textContent(),'✨ '+offer.replace('10%','15%'));
  await open();
  await select('Free shipping');await click('#announcementRemove');
  assert.deepEqual(await marked(),['15% extra off']);
  await save();await open();
  assert.deepEqual(await marked(),['15% extra off']);
  await click('#announcementClear');
  const text="Hi, today's offer is 10% off";
  await input.fill(text);
  const mark=async()=>{
    await input.press('End');
    for(let n=0;n<7;n++)await input.press('Shift+ArrowLeft');
    const button=loc('#announcementMark');
    if(width<600)await button.tap();else await button.click();
    await loc('#announcementPreview .announcement-red').waitFor();
    assert.equal(await loc('#announcementPreview .announcement-red').textContent(),'10% off');
  };
  await mark();
  assert.equal(await loc('#announcementPreview').textContent(),text);
  await input.fill('  '+text);
  assert.equal(await loc('#announcementPreview .announcement-red').textContent(),'10% off');
  await input.fill(text);
  await page.mouse.move(0,0);
  await input.blur();
  if(process.env.ANN_SHOTS){
    await input.evaluate(el=>el.scrollIntoView({block:'center'}));
    await page.screenshot({path:path.join(process.env.ANN_SHOTS,width+'.png')});
  }
  assert.ok(await loc('.announcement-editor').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await save();
  await open();
  assert.equal(await loc('#announcementPreview .announcement-red').textContent(),'10% off');
  const shop=async()=>{
    await page.goto(base+'/index.html');
    await loc('#announcementStrip .announcement-red').first().waitFor();
    assert.equal(await loc('#announcementStrip').count(),1);
    assert.equal(await loc('#announcementStrip .announce-group').count(),2);
    assert.equal(await loc('#announcementStrip .announcement-red').count(),2);
    assert.equal(await loc('#announcementStrip .announcement-red').first().evaluate(el=>getComputedStyle(el).color),'rgb(255, 98, 98)');
  };
  await shop();
  assert.equal(await loc('#announcementStrip .announce-group').first().textContent(),text);
  await open();
  await input.fill('A different message');
  assert.equal(await loc('#announcementPreview .announcement-red').count(),0);
  await input.fill('🎁 10% off | <b> Sale 10% off');
  await mark();
  await save();
  await shop();
  assert.equal(await loc('#announcementStrip .announce-item').first().locator('.announcement-red').count(),0);
  assert.equal(await loc('#announcementStrip b').count(),0);
  await open();
  await loc('#announcementClear').click();
  await save();
  assert.equal(header.announcementHighlight,undefined);
  assert.equal(header.announcementHighlights,undefined);
  await page.goto(base+'/index.html');
  await loc('#announcementStrip .announcement-copy').first().waitFor();
  assert.equal(await loc('#announcementStrip .announcement-red').count(),0);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS announcement',width);
 }
 }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);server.close();process.exitCode=1});
