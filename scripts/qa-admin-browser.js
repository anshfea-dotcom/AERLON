"use strict";
/* Admin mobile and desktop visual/interaction smoke with mock APIs; no production changes. */
const assert=require("node:assert/strict");
const http=require("node:http");
const fs=require("node:fs");
const path=require("node:path");
const {chromium}=require("playwright");
const root=path.resolve(__dirname,"../public");
const types={".html":"text/html",".js":"application/javascript",".css":"text/css",".svg":"image/svg+xml",".png":"image/png",".jpg":"image/jpeg"};
const server=http.createServer((req,res)=>{
 const pathname=decodeURIComponent(new URL(req.url,"http://localhost").pathname);
 if(pathname.startsWith("/api/")){
   const reply=data=>{res.writeHead(200,{"Content-Type":"application/json","X-Session-Remaining-Ms":"3600000"});res.end(JSON.stringify(data));};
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

async function checkWorkspaceStartup(browser, base) {
  const context = await browser.newContext({viewport:{width:390,height:760},isMobile:true,hasTouch:true});
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  let probe, sessions = 0, orders = 0, analytics = 0, documents = 0;
  page.on("framenavigated", frame => { if (frame === page.mainFrame()) documents++; });
  await page.route("**/api/admin/me", async route => {
    if (++sessions === 1) { probe = route; return; }
    // The server also includes the verified time in JSON if a proxy drops the header.
    await route.fulfill({json:{authenticated:true, isOwner:true, role:"owner", username:"qa",
      permissions:["orders.view","products.view","analytics.view"], sessionRemainingMs:1800000}});
  });
  await page.route("**/api/admin/login-challenge", route => route.fulfill({json:{token:"a".repeat(64)}}));
  await page.route("**/api/admin/login", route => route.fulfill({json:{ok:true}}));
  await page.route("**/api/admin/analytics", route => { analytics++; return route.fulfill({json:{lowStockVariants:1}}); });
  await page.route("**/api/admin/orders", route => {
    if (++orders === 1) return route.fulfill({status:503,json:{error:"Temporarily unavailable"}});
    return route.fulfill({json:{orders:[{id:"QA-001",items:[],createdAt:new Date().toISOString()}]}});
  });
  await page.route("**/api/admin/products", route => route.fulfill({json:{products:[{id:"shirt",name:"Test shirt",price:799}]}}));
  try {
    await page.goto(base);
    await page.locator("#sessionRestore").waitFor();
    assert.equal(await page.locator("#loginScreen").isVisible(),false);
    await page.tap("#sessionSignIn");
    await page.fill("#username","qa");
    await page.fill("#password","local-test");
    await page.tap("#loginButton");
    await page.locator("#adminRetry").waitFor();
    await page.waitForFunction(() => document.getElementById("statProducts").textContent === "1");
    assert.equal(await page.locator("#statOrders").innerText(),"—");
    assert.equal(orders,1);
    assert.equal(analytics,1);
    assert.ok(probe);
    await probe.fulfill({status:401,json:{error:"No previous session"}});
    await page.tap("#adminRetry");
    await page.waitForFunction(() => document.getElementById("statOrders").textContent === "1");
    assert.equal(await page.locator("#adminLoadNotice").isVisible(),false);
    assert.equal(orders,2);
    assert.equal(documents,1,"Late pre-login 401 reloaded the new session");
    await page.tap("#workspaceMenu");
    await page.tap('#nav [data-section="orders"]');
    await page.locator("#section-orders.active #ordersBody").getByText("QA-001").waitFor();
    await page.tap("#workspaceMenu");
    await page.tap("#adminNavBack");
    await page.locator("#section-overview.active").waitFor();

    // A linked order must not steal navigation once the user has moved on.
    let release;
    const blocked = new Promise(resolve => { release = resolve; });
    await page.route("**/api/admin/orders", async route => {
      await blocked;
      await route.fulfill({json:{orders:[]}});
    });
    await page.goto(base + "?order=QA-001");
    await page.locator("#section-orders.active").waitFor();
    assert.equal(await page.inputValue("#orderSearch"),"QA-001");
    await page.tap("#workspaceMenu");
    await page.tap('#nav [data-section="products"]');
    await page.locator("#section-products.active .productcard").waitFor();
    release();
    await page.waitForFunction(() => document.getElementById("statOrders").textContent === "0");
    assert.ok(await page.locator("#section-products.active").isVisible());
    assert.deepEqual(errors,[]);
    console.log("PASS admin sign-in, delayed session check, shared reads, retry and linked-order navigation");
  } finally {
    await context.close();
  }
}


async function checkSessionRefresh(browser, base) {
  for(const width of [390,1366]){
    const context=await browser.newContext({viewport:{width,height:844},isMobile:width<600,hasTouch:width<600});
    const page=await context.newPage();
    page.setDefaultTimeout(10000);
    let allowSession,allowOrders,allowPhotos;
    const pendingSession=new Promise(resolve=>allowSession=resolve);
    const pendingOrders=new Promise(resolve=>allowOrders=resolve);
    const pendingPhotos=new Promise(resolve=>allowPhotos=resolve);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/api/admin/me',async r=>{
      await pendingSession;
      await r.fulfill({json:{authenticated:true,isOwner:true,role:'owner',username:'test',permissions:['orders.view','orders.update','products.view','analytics.view'],sessionRemainingMs:1800000}});
    });
    await page.route('**/api/admin/orders',async r=>{
      await pendingOrders;
      await r.fulfill({json:{orders:[{id:'QA-RESTORE',customer:{name:'Synthetic customer'},items:[{id:'fixture',name:'Test hoodie',quantity:1}],createdAt:new Date().toISOString(),orderStatus:'received',paymentStatus:'pending',total:700}]}});
    });
    await page.route('**/api/admin/orders/QA-RESTORE/photos',async r=>{
      await pendingPhotos;
      await r.fulfill({json:{photos:[{id:'fixture',image:'/favicon.png'}]}});
    });
    try {
      await page.goto(base+'?order=QA-RESTORE',{waitUntil:'domcontentloaded'});
      await page.locator('#sessionRestore').waitFor();
      assert.equal(await page.locator('#loginScreen').isVisible(),false,'Refresh must not flash a false login screen');
      assert.equal(await page.locator('#app').isVisible(),false,'No admin data before authentication');
      allowSession();
      await page.locator('#section-orders.active').waitFor();
      await page.locator('#ordersLoadState').waitFor();
      assert.match(await page.locator('#ordersLoadState').innerText(),/Loading orders/);
      assert.equal(await page.locator('#ordersTableWrap').isVisible(),false,'No empty desktop table while loading orders');
      allowOrders();
      await page.locator('#ordersTableWrap').getByText('QA-RESTORE').waitFor();
      assert.equal(await page.locator('#ordersLoadState').isVisible(),false);
      assert.equal(await page.locator('#loginScreen').isVisible(),false);
      assert.equal(await page.locator('#sessionRestore').isVisible(),false);
      if(width<600)assert.equal(await page.locator('#ordersTableWrap thead').isVisible(),false);
      await page.locator('.order-line-thumb').getByText('Loading…',{exact:true}).waitFor();
      await page.locator('.statusSelect').selectOption('processing');
      allowPhotos();
      await page.waitForFunction(()=>document.querySelector('.order-line-thumb img')?.naturalWidth>0);
      assert.equal(await page.locator('.statusSelect').inputValue(),'processing','Photo response must not reset unsaved order status selection');
      assert.deepEqual(errors,[]);
      console.log('PASS admin secure refresh, stable order loading and photo at '+width+'px');
    }finally{allowSession();allowOrders();allowPhotos();await context.close();}
  }
  const context=await browser.newContext({viewport:{width:390,height:844}});
  const page=await context.newPage();
  let count=0;
  await page.route('**/api/admin/me',r=>r.fulfill(++count===1?{status:503,json:{error:'Temporary failure'}}:{status:401,json:{error:'Unauthorized'}}));
  try{
    await page.goto(base,{waitUntil:'domcontentloaded'});
    await page.locator('#sessionRetry').waitFor();
    assert.equal(await page.locator('#loginScreen').isVisible(),false);
    assert.match(await page.locator('#sessionRestoreTitle').innerText(),/Unable to verify/);
    await page.locator('#sessionRetry').click();
    await page.locator('#loginScreen').waitFor();
    assert.equal(await page.locator('#app').isVisible(),false);
    console.log('PASS session network retry and genuine unauthenticated login');
  }finally{await context.close();}
}


async function checkDirectory(browser,base){
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:"reduce"});
  page.setDefaultTimeout(10000);
  try{
    let details=0;
    const fixture={id:"fixture",name:"QA Example",phone:"9000000001",email:"qa@example.test",createdAt:"2026-01-01T00:00:00Z",orderCount:1,totalSpent:0};
    await page.route("**/api/admin/customers",r=>r.fulfill({json:{customers:[fixture],next:"fixture"}}));
    await page.route("**/api/admin/customers/search",r=>{
      const {search,after}=r.request().postDataJSON();
      const customers=after==="fixture"||search==="Second"?[{...fixture,id:"next",name:"Second Example"}]:[];
      return r.fulfill({json:{customers,next:null}});
    });
    await page.route("**/api/admin/customers/fixture/orders",r=>{
      details++;
      return r.fulfill({json:{orders:[{id:"ORDER-1",createdAt:fixture.createdAt,orderStatus:"received",total:1,items:[]}],next:null}});
    });
    await page.goto(base,{waitUntil:"domcontentloaded"});
    await page.locator("#app:not(.hidden)").waitFor();
    await page.locator("#workspaceMenu").click();
    await page.locator('#nav button[data-section="customers"]').click();
    const list=page.locator("#customersList");
    await list.locator("summary").waitFor();
    assert.equal(details,0);
    await list.locator("summary").click();
    await list.getByText("ORDER-1",{exact:true}).waitFor();
    await page.locator("#moreCustomers").click();
    await list.getByText("Second Example",{exact:true}).waitFor();
    assert.equal(await list.locator("article").count(),2);
    await page.locator("#customerSearch").fill("Second");
    await page.locator("#customerCount").filter({hasText:/^1 customer$/}).waitFor();
    assert.equal(await list.locator("article").count(),1);
    assert.equal(await list.locator("h3").innerText(),"Second Example");
    assert.equal(details,1);
    console.log("PASS: mobile admin loads history on demand and supports pagination and search");
  }finally{await page.close();}
}

async function checkStaffChallengeRecovery(browser,base){
  for(const [width,mode] of [[390,'recover'],[1366,'wrong'],[390,'blocked']]){
    const ctx=await browser.newContext({viewport:{width,height:844},isMobile:width<600,hasTouch:width<600});
    const page=await ctx.newPage();let authenticated=false,issued=0,attempts=0;
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/api/admin/me',r=>r.fulfill(authenticated
      ?{json:{authenticated:true,isOwner:false,role:'manager',username:'qa-manager',displayName:'Manager',permissions:['dashboard.view','orders.view'],sessionRemainingMs:1800000}}
      :{status:401,json:{error:'Please sign in.'}}));
    await page.route('**/api/admin/login-challenge',r=>r.fulfill({json:{token:String(++issued).repeat(64)}}));
    await page.route('**/api/admin/login',r=>{
      attempts++;assert.equal(r.request().headers()['x-admin-login-token'],String(issued).repeat(64));
      assert.equal(r.request().postDataJSON().username,'qa-manager');assert.equal(r.request().postDataJSON().password,'synthetic-only');
      if(mode==='wrong')return r.fulfill({status:401,json:{error:'Incorrect username or password.'}});
      if(mode==='blocked'||attempts===1)return r.fulfill({status:403,json:{error:'Sign-in request expired. Please try again.',reason:'admin_challenge_expired'}});
      authenticated=true;return r.fulfill({json:{ok:true}});
    });
    try{
      await page.goto(base,{waitUntil:'domcontentloaded'});
      await page.locator('#loginScreen').waitFor();
      await page.fill('#username','qa-manager');await page.fill('#password','synthetic-only');
      await page.locator('#loginButton').click();
      if(mode==='recover'){
        await page.locator('#app:not(.hidden)').waitFor();
        assert.equal(await page.locator('#sideRole').textContent(),'manager');
        assert.ok(await page.locator('#staffNav').evaluate(e=>e.classList.contains('hidden')));
        assert.equal(attempts,2);assert.equal(issued,2);
      }else{
        await page.waitForFunction(()=>document.querySelector('#loginError').textContent.length>0&&!document.querySelector('#loginButton').disabled);
        assert.equal(await page.locator('#app').isVisible(),false);
        if(mode==='wrong'){assert.equal(attempts,1);assert.equal(issued,1);assert.match(await page.locator('#loginError').innerText(),/Incorrect/);}
        else{assert.equal(attempts,2);assert.equal(issued,2);assert.match(await page.locator('#loginError').innerText(),/Allow cookies/);}
      }
      assert.deepEqual(errors,[]);
      console.log('PASS staff challenge '+mode+' at '+width+'px');
    }finally{await ctx.close();}
  }
}

(async()=>{
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const base="http://127.0.0.1:"+server.address().port+"/admin.html";
 let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true,args:["--no-sandbox"]});
   await checkWorkspaceStartup(browser, base);
   await checkSessionRefresh(browser, base);
   await checkStaffChallengeRecovery(browser, base);
   await checkDirectory(browser, base);
   for(const width of [320,390,768,1366]){
     const mobile=width<=768;
     const context=await browser.newContext({viewport:{width,height:844},isMobile:mobile,hasTouch:mobile,reducedMotion:"reduce"});
     const page=await context.newPage(),errors=[];
     page.on("pageerror",e=>errors.push(e.message));
     await page.goto(base,{waitUntil:"domcontentloaded"});
     await page.locator("#app:not(.hidden)").waitFor({timeout:15000});
     const bell=page.locator("#adminNotificationToggle");
     await bell.click();
     await page.waitForFunction(()=>document.getElementById("adminNotificationPanel").hidden===false);
     const info=await page.evaluate(()=>{
       const panel=document.getElementById("adminNotificationPanel");
       const rect=panel.getBoundingClientRect();
       const top=Math.max(0,rect.top), bottom=Math.min(innerHeight,rect.bottom);
       const hit=document.elementFromPoint(rect.left+Math.min(rect.width/2,80),Math.min(bottom-10,top+50));
       return {width:innerWidth,left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,visibleArea:bottom-top,hitInside:panel.contains(hit),expanded:document.getElementById("adminNotificationToggle").getAttribute("aria-expanded")};
     });
     assert.equal(info.expanded,"true","Bell should expand on "+width+"px");
     assert.ok(info.left>=0&&info.right<=info.width+2&&info.visibleArea>50&&info.hitInside,
       "Notification panel must be visible, in viewport and tappable: "+JSON.stringify(info));
     await page.locator("#adminNotificationItems").getByText(/Order QA-001|Payment needs attention|Low stock/).first().waitFor({timeout:12000});
     await page.locator("#adminNotificationRefresh").click();
     await page.locator("#adminNotificationItems").getByText(/Order QA-001|Payment needs attention|Low stock/).first().waitFor({timeout:12000});
     if(mobile&&width<=700){
       await page.locator("#workspaceMenu").click();
       await page.locator("#adminNavBack").waitFor({state:"visible"});
       assert.equal(await page.locator("#workspaceMenu").getAttribute("aria-label"),"Close navigation menu");
       const headings=await page.locator("#nav .nav-group h2").allTextContents();
       assert.ok(headings.includes("Commerce")&&headings.includes("Catalogue"));
       assert.ok(await page.locator('#nav button[data-section="orders"] .ico svg').isVisible());
       await page.locator('#nav button[data-section="orders"]').click();
       assert.equal((await page.locator("#pageTitle").innerText()).trim(),"Orders");
       await page.locator("#workspaceMenu").click();
       const back=page.locator("#adminNavBack");
       assert.ok(await back.isVisible());
       const geometry=await back.boundingBox();
       assert.ok(geometry && geometry.x<width/2,"Dashboard back action should be left aligned");
       await back.click();
       assert.equal((await page.locator("#pageTitle").innerText()).trim(),"Store overview");
       assert.equal(await page.locator("#workspaceMenu").getAttribute("aria-expanded"),"false");
     }

     // Product creation UI and size-wise quantities at both compact and wide widths.
     if(width===390||width===1366){
       let posted=null;
       await page.route("**/api/admin/products",async route=>{
         if(route.request().method()==="POST"){
           posted=route.request().postDataJSON();
           await route.fulfill({status:201,contentType:"application/json",body:JSON.stringify({ok:true,product:{...posted,id:"test-new"}})});
         }else await route.continue();
       });
       await page.evaluate(()=>navigate("products"));
       await page.locator("#addProductTop").click();
       const form=page.locator("#productForm");
       await form.waitFor({state:"visible"});
       await form.locator('input[name="name"]').fill("AERLON browser stock test");
       await form.locator('input[name="price"]').fill("999");
       await form.locator('#styleFabric').fill('Cotton blend');
       await form.locator('#style-fabricGsm').fill('210');
       await form.locator('#style-neckline').fill('Classic collar');
       await form.locator('#style-weave').fill('Twill');
       await form.locator('#style-closure').fill('Buttons');
       await form.locator('#style-sleeve').fill('Short sleeves');
       await form.locator('#style-construction').fill('Chest pocket');
       assert.ok(await form.locator('.garment-editor').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
       await form.locator('#productAddColor').click();
       await form.getByRole('textbox',{name:'Colour name'}).fill('Coffee Brown');
       await form.getByRole('textbox',{name:'Colour name'}).press('Tab');
       // Manual HEX entry is the only shade input; photo detection is intentionally absent.
       assert.equal(await form.locator('#productColorPhoto').count(),0);
       assert.equal(await page.locator('script[src*="admin-color-detect"]').count(),0);
       await form.locator('.product-hex-input').fill('#abc');
       await form.locator('.product-hex-input').dispatchEvent('change');
       assert.equal(await form.locator('.product-hex-input').inputValue(),'#AABBCC');
       await form.locator('.product-hex-input').fill('#6f4e37');
       await form.locator('.product-hex-input').dispatchEvent('change');
       await form.locator('input[type="checkbox"][name="size_Coffee Brown"][value="XS"]').check();
       await form.locator('input[type="checkbox"][name="size_Coffee Brown"][value="M"]').check();
       await form.locator('input[data-stock-units][data-color="Coffee Brown"][data-size="XS"]').fill("3");
       await form.locator('input[data-stock-units][data-color="Coffee Brown"][data-size="M"]').fill("8");
       assert.equal(await form.locator('input[name="stock"]').inputValue(),"11");
       const dialog=await page.locator("#modalHost .modal").boundingBox();
       assert.ok(dialog && dialog.y>=0 && dialog.y+dialog.height<=844+2,"Product editor must stay within viewport");
       await form.locator('button[type="submit"]').click();
       await page.waitForFunction(()=>!document.querySelector("#productForm"),{timeout:10000});
       assert.deepEqual(posted.stockGrid.map(({color,size,quantity})=>({color,size,quantity})),[{color:"Coffee Brown",size:"XS",quantity:3},{color:"Coffee Brown",size:"M",quantity:8}]);
       assert.equal(posted.stock,11);
       for(const [name,value] of Object.entries({fabric:'Cotton blend',fabricGsm:'210',neckline:'Classic collar',weave:'Twill',closure:'Buttons',sleeve:'Short sleeves',construction:'Chest pocket'})){
         assert.equal(posted[name],value);
       }
       assert.deepEqual(posted.colors,["Coffee Brown"]);
       assert.equal(posted.colorHexes["Coffee Brown"],"#6F4E37");
       console.log("PASS admin product browser: Coffee Brown XS=3, M=8, responsive editor and atomic save payload at "+width+"px");
     }

     if(width===390||width===1366){
       let categories=[{name:"Shirts",count:2},{name:"Hoodies",count:0}],deleteRequests=0;
       await page.route("**/api/admin/catalogue/taxonomy",route=>route.fulfill({json:{products:[],categories,brands:[]}}));
       await page.route("**/api/admin/catalogue/categories",async route=>{
         const body=route.request().postDataJSON(),method=route.request().method();
         if(method==="POST")categories.push({name:body.name,count:0});
         if(method==="PATCH")categories.find(c=>c.name===body.from).name=body.to;
         if(method==="DELETE"){deleteRequests++;categories=categories.filter(c=>c.name!==body.name);}
         await route.fulfill({status:method==="POST"?201:200,json:{ok:true,updated:method==="PATCH"?2:0}});
       });
       await page.evaluate(()=>navigate("categories"));
       await page.getByRole("button",{name:"Category actions for Shirts"}).click();
       await page.locator('[data-rename-category="0"]').click();
       assert.equal(await page.locator('#v3CategoryRename input[name="to"]').inputValue(),"Shirts");
       await page.locator('#v3CategoryRename input[name="to"]').fill("Premium Shirts");
       await page.locator('#v3CategoryRename button[type="submit"]').click();
       await page.getByRole("button",{name:"Category actions for Premium Shirts"}).waitFor();
       await page.getByRole("button",{name:"Category actions for Premium Shirts"}).click();
       await page.locator('[data-remove-category="0"]').click();
       assert.equal(deleteRequests,0,"Occupied categories must not send a deletion request");
       await page.locator('#v3CategoryAdd input[name="name"]').fill("Kurtis");
       await page.locator('#v3CategoryAdd button[type="submit"]').click();
       await page.getByRole("button",{name:"Category actions for Kurtis"}).waitFor();
       await page.getByRole("button",{name:"Category actions for Hoodies"}).click();
       page.once("dialog",dialog=>dialog.accept());
       await page.locator('[data-remove-category="1"]').click();
       await page.getByRole("button",{name:"Category actions for Hoodies"}).waitFor({state:"detached"});
       assert.equal(deleteRequests,1,"Empty category must allow confirmed deletion");
       assert.equal(categories.find(c=>c.name==="Premium Shirts").count,2);
       console.log("PASS category create, rename, occupied deletion guard and confirmed empty deletion at "+width+"px");
     }
     assert.deepEqual(errors,[],"Browser runtime errors at "+width+"px");
     await context.close();
     console.log("PASS admin browser: bell, refresh, visibility, menu and dashboard navigation at "+width+"px");
   }
 }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error("Admin browser QA failed:",error.stack||error);process.exitCode=1;});
