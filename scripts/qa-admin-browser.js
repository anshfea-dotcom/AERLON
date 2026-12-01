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
(async()=>{
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const base="http://127.0.0.1:"+server.address().port+"/admin.html";
 let browser;
 try{
   browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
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
       await form.locator('#productAddColor').click();
       await form.getByRole('textbox',{name:'Colour name'}).fill('Coffee Brown');
       await form.getByRole('textbox',{name:'Colour name'}).press('Tab');
       await form.locator('input[type="color"]').fill('#6f4e37');
       await form.locator('input[type="color"]').dispatchEvent('change');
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
       assert.deepEqual(posted.colors,["Coffee Brown"]);
       assert.equal(posted.colorHexes["Coffee Brown"],"#6f4e37");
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
     if(width===390||width===1366){
       await page.evaluate(()=>navigate("settings"));
       const hex=page.locator("#customAdminColor");
       await hex.fill("#F53");
       assert.equal(await page.evaluate(()=>document.documentElement.style.getPropertyValue("--accent")),"#FF5533");
       await hex.fill("#FFFFFF");
       assert.equal(await page.evaluate(()=>document.documentElement.style.getPropertyValue("--accent-on")),"#000000");
       await hex.fill("#12345");
       assert.equal(await hex.getAttribute("aria-invalid"),"true");
       assert.equal(await page.evaluate(()=>document.documentElement.style.getPropertyValue("--accent")),"#FFFFFF");
       await page.reload({waitUntil:"domcontentloaded"});
       await page.locator("#app:not(.hidden)").waitFor();
       await page.evaluate(()=>navigate("settings"));
       assert.equal(await hex.inputValue(),"#FFFFFF");
       await page.locator("#resetAdminColor").click();
       assert.equal(await hex.inputValue(),"");
       assert.equal(await page.evaluate(()=>localStorage.getItem("aerlon-admin-accent")),null);
       let quantity=2,acknowledged=false,resetRequests=[];
       const product={id:"test-product",name:"Sample Shirt",category:"Shirts",stock:0,price:999,active:true};
       const inventory=()=>({alerts:[{id:"stock-1",productId:product.id,productName:product.name,color:"Black",size:"M",quantity,updatedAt:new Date().toISOString()}]});
       await page.route("**/api/admin/inventory/alerts",route=>route.fulfill({json:inventory()}));
       await page.route("**/api/admin/products",route=>route.request().method()==="GET"?route.fulfill({json:{products:[product],categories:["Shirts"]}}):route.continue());
       await page.route("**/api/admin/automations",route=>route.fulfill({json:{rules:[],alerts:quantity===0?[{id:"alert-1",rule_type:"low_stock",rule_name:"Out Of Stocks",product_id:product.id,product_name:product.name,detail:"0",quantity:0,created_at:"2026-12-01T00:00:00Z",acknowledged}]:[]}}));
       await page.route("**/api/admin/automations/alerts/alert-1",route=>{assert.equal(route.request().method(),"PATCH");acknowledged=true;return route.fulfill({json:{ok:true}});});
       await page.route("**/api/admin/staff",route=>route.fulfill({json:{staff:[{id:"staff-test",displayName:"Test Staff",username:"staff-qa",role:"staff",active:true},{id:"manager-test",displayName:"Test Manager",username:"manager-qa",role:"manager",active:true}]}}));
       await page.route("**/api/admin/staff/*",route=>{assert.equal(route.request().method(),"PATCH");resetRequests.push({id:route.request().url().split("/").at(-1),body:route.request().postDataJSON()});return route.fulfill({json:{ok:true}});});
       // A simulated stock change is picked up by the automatic bell refresh.
       await page.locator("#adminNotificationToggle").click();
       await page.locator("#adminNotificationItems").getByText("Low stock: Sample Shirt",{exact:true}).first().waitFor({timeout:12000});
       quantity=0;
       await page.locator("#adminNotificationItems").getByText("Out of Stock: Sample Shirt",{exact:true}).first().waitFor({timeout:40000});
       await page.locator("#adminNotificationItems .admin-notification-item").filter({hasText:"Out of Stock: Sample Shirt"}).first().getByRole("button",{name:"View Out of Stock: Sample Shirt",exact:true}).click();
       await page.locator('#productsGrid [data-product-id="test-product"]').waitFor({state:"visible"});
       await page.evaluate(()=>navigate("automations"));
       const card=page.locator("#advAlertList > div").filter({hasText:"Out of Stock: Sample Shirt"});
       await card.waitFor();
       assert.ok((await card.innerText()).includes("Current quantity: 0"));
       assert.ok((await card.innerText()).includes("New"));
       assert.ok((await card.innerText()).includes("Dec"));
       const ack=card.getByRole("button",{name:"Acknowledge",exact:true});
       const fits=await ack.evaluate(b=>b.scrollWidth<=b.clientWidth+1);
       assert.ok(fits,"Acknowledge button must not overflow");
       await card.getByRole("button",{name:"View Product",exact:true}).click();
       await page.locator('#productsGrid [data-product-id="test-product"]').waitFor({state:"visible"});
       await page.evaluate(()=>navigate("automations"));
       await card.getByRole("button",{name:"Acknowledge",exact:true}).click();
       await card.getByText("Acknowledged",{exact:true}).waitFor();
       await page.evaluate(()=>navigate("staff"));
       for(const id of ["staff-test","manager-test"]){
         await page.locator('[data-password="'+id+'"]').click();
         await page.locator("#newStaffPassword").fill("QA-password-1234");
         await page.locator("#staffPasswordForm button[type=submit]").click();
         await page.locator("#staffPasswordForm").waitFor({state:"detached"});
       }
       assert.deepEqual(resetRequests,[{id:"staff-test",body:{password:"QA-password-1234"}},{id:"manager-test",body:{password:"QA-password-1234"}}]);
       console.log("PASS custom HEX persistence/reset, zero-stock notification, product links, acknowledgement and both reset dialogs at "+width+"px");
     }
     assert.deepEqual(errors,[],"Browser runtime errors at "+width+"px");
     await context.close();
     console.log("PASS admin browser: bell, refresh, visibility, menu and dashboard navigation at "+width+"px");
   }
 }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error("Admin browser QA failed:",error.stack||error);process.exitCode=1;});
