"use strict";
/* Isolated staging-only RACK QA. Uses mock products; does not create real orders. */
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),http=require("node:http");
const {chromium,firefox,webkit}=require("playwright");
const root=path.resolve(__dirname,"../public");
const type={".html":"text/html",".css":"text/css",".js":"application/javascript",".png":"image/png",".svg":"image/svg+xml",".json":"application/json"};
const mk=(category,n,i)=>({
 id:"qa-"+category.toLowerCase()+"-"+i,
 name:"AERLON "+category+" Collection Garment "+i+" "+(category==="Shirts"&&i<=5?"FindFive":i===2?"An Extra Long Name That Must Never Truncate":"Everyday Essential"),
 category,price:1000+i*85,salePrice:750+i*45,active:true,stock:12,
 image:"/favicon.png",images:["/favicon.png"],sizesByColor:{Black:["M","L"]},colors:["Black"],
 inventoryVariants:[{color:"Black",size:"M",quantity:10},{color:"Black",size:"L",quantity:10}]
});
const all=[...Array.from({length:8},(_,i)=>mk("Hoodies",8,i+1)),
 ...Array.from({length:7},(_,i)=>mk("Shirts",7,i+1)),
 ...Array.from({length:7},(_,i)=>mk("Kurtis",7,i+1)),
 ...Array.from({length:3},(_,i)=>mk("Jackets",3,i+1))];
let products=all;
const server=http.createServer((req,res)=>{
 const pathname=decodeURIComponent(new URL(req.url,"http://127.0.0.1").pathname);
 if(pathname.startsWith("/api/")){
  const body=pathname==="/api/products"?{products}:
  pathname==="/api/auth/me"?{authenticated:false,user:null}:
  pathname==="/api/config"?{razorpayEnabled:false}:{ok:true,products:[],settings:{},wishlist:[],banners:[],items:[],reviews:[],summary:{}};
  res.writeHead(200,{"Content-Type":"application/json","Cache-Control":"no-store"});res.end(JSON.stringify(body));return;
 }
 let file=pathname==="/"?path.join(root,"index.html"):path.resolve(root,"."+pathname);
 if(!file.startsWith(root+path.sep)&&file!==path.join(root,"index.html")){res.writeHead(403);res.end();return;}
 if(pathname.startsWith("/storefront-images/"))file=path.join(root,"favicon.png");
 if(!fs.existsSync(file)||!fs.statSync(file).isFile()){
  const name=pathname.replace(/^\/+/, "");
  file=["assets/js","assets/css","assets/images"].map(d=>path.join(root,d,name)).find(f=>fs.existsSync(f)&&fs.statSync(f).isFile());
 }
 if(!file){res.writeHead(404);res.end("Not found");return;}
 res.writeHead(200,{"Content-Type":type[path.extname(file)]||"application/octet-stream","Cache-Control":"no-store"});
 fs.createReadStream(file).pipe(res);
});
const onePx=1.01;
async function audit(page,label,expected){
 const value=await page.evaluate(()=>{
  const tiles=[...document.querySelectorAll("#products .product-card-clickable")],issues=[];
  const rects=tiles.map(t=>({t,r:t.getBoundingClientRect(),caption:t.querySelector(".pinfo"),price:t.querySelector(".aerlon-price")}));
  for(let i=0;i<rects.length;i++){
    const a=rects[i],c=a.caption,cr=c?.getBoundingClientRect();
    if(!c||!cr||cr.bottom>a.r.bottom+1||c.scrollHeight>c.clientHeight+1)issues.push("caption clipped "+i);
    if(!a.price||!a.price.querySelector(".aerlon-price-tag"))issues.push("missing tag "+i);
    if(!a.price?.querySelector(".sale-original-price")||!a.price?.querySelector(".sale-discount"))issues.push("old/discount missing "+i);
    if(a.t.querySelector("img")&&getComputedStyle(a.t.querySelector("img")).objectFit!=="contain")issues.push("cropped image "+i);
    if(a.t.querySelector("img")&&(!a.t.querySelector("img").width||!a.t.querySelector("img").height))issues.push("image dimensions "+i);
    if(getComputedStyle(a.t).transform!=="none")issues.push("transformed card "+i);
    for(let j=i+1;j<rects.length;j++){
      const b=rects[j].r;
      if(Math.min(a.r.right,b.right)-Math.max(a.r.left,b.left)>1&&
         Math.min(a.r.bottom,b.bottom)-Math.max(a.r.top,b.top)>1)issues.push("overlap "+i+"/"+j);
    }
  }
  for(const rack of document.querySelectorAll("#products .rack-section")){
    const rail=rack.querySelector(".rack-rail"),grid=rack.querySelector(".rack-grid"),items=[...grid.querySelectorAll(".rack-item")];
    if(items.length&&items[0].getBoundingClientRect().top-rail.getBoundingClientRect().bottom>40)issues.push("large rail gap");
    const rows=new Map();
    for(const item of items){
      const card=item.querySelector(".card"),box=card.getBoundingClientRect();
      const group=Math.round(box.top);
      if(!rows.has(group))rows.set(group,[]);
      rows.get(group).push(card);
    }
    const firstWidth=items[0]?.getBoundingClientRect().width||0;
    const colCount=getComputedStyle(grid).gridTemplateColumns.split(" ").length;
    let index=0;
    for(const row of [...rows.values()]){
      const bounds=row.map(c=>c.getBoundingClientRect());
      const prices=row.map(c=>c.querySelector(".aerlon-price").getBoundingClientRect());
      if(Math.max(...bounds.map(b=>b.bottom))-Math.min(...bounds.map(b=>b.bottom))>1.01)issues.push("unequal card bottoms");
      if(Math.max(...prices.map(b=>b.bottom))-Math.min(...prices.map(b=>b.bottom))>2.01)issues.push("unequal price baselines");
      if(row.length<colCount&&index+row.length!==items.length)issues.push("empty middle column");
      index+=row.length;
    }
    if(firstWidth<30)issues.push("zero width rack item");
  }
  const racks=[...document.querySelectorAll("#products .rack-section")];
  for(let i=1;i<racks.length;i++)if(racks[i].getBoundingClientRect().top-racks[i-1].getBoundingClientRect().bottom>40)issues.push("rack spacing");
  if(document.documentElement.scrollWidth>innerWidth+2)issues.push("horizontal document scroll");
  const selects=[document.querySelector("#category"),document.querySelector("#sort")];
  if(selects.some(el=>!el||el.getBoundingClientRect().width<40)||Math.abs(selects[0].getBoundingClientRect().top-selects[1].getBoundingClientRect().top)>2)issues.push("controls not visible in one row");
  const offer=rects[0]?.price;
  const labels=[...document.querySelectorAll("#products .rack-eyebrow")].map(el=>el.textContent.trim());
  const modes=[...document.querySelectorAll("#products .rack-section")].map(s=>s.dataset.rackCategory);
  return {issues,count:tiles.length,labels,modes};
 });
 assert.equal(value.count,expected,label+" card count "+JSON.stringify(value));
 assert.deepEqual(value.issues,[],label+" "+JSON.stringify(value));
 assert.ok(value.labels.length<=1,label+" repeated feature labels");
 console.log("PASS "+label+" / "+expected+" products / "+value.modes.join(","));
}
async function newPage(browser,url,width,height=850,delayed=false){
 const context=await browser.newContext({viewport:{width,height},reducedMotion:"reduce"});
 const page=await context.newPage(),errors=[];
 page.on("pageerror",e=>errors.push(e.message));
 await page.addInitScript(()=>sessionStorage.setItem("aerlon-puzzle-entry-v1","1"));
 if(delayed)await page.route("**/favicon.png",async route=>{await new Promise(r=>setTimeout(r,650));await route.continue();});
 await page.goto(url,{waitUntil:"domcontentloaded",timeout:60000});
 if(products.length)await page.waitForFunction(n=>document.querySelectorAll("#products .product-card-clickable").length===n,products.length,{timeout:30000});
 return {page,context,errors};
}
(async()=>{
 await new Promise(r=>server.listen(0,"127.0.0.1",r));
 const url="http://127.0.0.1:"+server.address().port+"/";
 let browser;
 try{
  browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
  for(const width of [320,360,390,430,768,1024,1280,1440,1920]){
    products=all;
    const {page,context,errors}=await newPage(browser,url,width);
    await audit(page,"Chromium "+width+"px default",all.length);
    assert.equal(await page.locator("#products .rack-feature").count(),1,"Exactly one featured product");
    assert.equal(await page.locator("#products .rack-eyebrow").count(),1,"One Pick of the Week");
    const order=await page.locator('#products [data-rack-category="Hoodies"] .rack-item h3').allTextContents();
    assert.deepEqual(order,all.filter(p=>p.category==="Hoodies").slice(1).map(p=>p.name));
    assert.deepEqual(errors,[],"Runtime errors "+width+"px");
    await context.close();
  }
  products=all;
  {
   const {page,context}=await newPage(browser,url,390);
   await page.selectOption("#category",{label:"Shirts"});
   await audit(page,"Shirts category filter",7);
   assert.equal(await page.locator(".rack-feature").count(),0);
   await page.locator('.rack-chip[data-category="Kurtis"]').click();
   await audit(page,"Kurtis category chip",7);
   await page.selectOption("#category",{label:"All Categories"});
   for(const sort of ["low","high","featured"]){
    await page.selectOption("#sort",sort);
    await audit(page,"Sort "+sort,all.length);
    if(sort!=="featured")assert.deepEqual(await page.locator(".rack-section").count(),1);
   }
   await page.locator("#aerlonHeaderSearchInput").fill("FindFive");
   await audit(page,"Search five matches",5);
   await page.locator("#aerlonHeaderSearchInput").fill("Garment 8");
   await audit(page,"Search one match",1);
   await page.locator("#aerlonHeaderSearchInput").fill("Extra Long Name");
   const count=await page.locator("#products .card").count();
   await audit(page,"Search specific matches",count);
   await page.locator("#aerlonHeaderSearchInput").fill("unfindable-zzzz");
   assert.match(await page.locator("#products .empty").innerText(),/No products found/i);
   await page.locator("#products .rack-clear").click();
   await audit(page,"Clear filter",all.length);
   await page.locator("#products .rack-item .card").first().click();
   assert.ok(await page.locator("#detailPrice .aerlon-price-tag").count());
   assert.ok(await page.locator("#recentProducts .aerlon-price-tag").count());
   await page.evaluate(()=>{add("qa-hoodies-1","Black","M");renderCheckoutItems();});
   assert.ok(await page.locator("#cartItems .aerlon-price-tag").count());
   assert.ok(await page.locator("#checkoutItems .aerlon-price-tag").count());
   assert.equal(await page.locator("#checkoutItems .sale-discount").count(),1);
   const style=await page.evaluate(()=>{
     const selectors=["#products .rack-item .aerlon-price","#recentProducts .aerlon-price","#detailPrice .aerlon-price","#cartItems .aerlon-price","#checkoutItems .aerlon-price"];
     return selectors.map(q=>{
       const el=document.querySelector(q);
       if(!el)return null;
       const tag=el.querySelector(".aerlon-price-tag"),discount=el.querySelector(".sale-discount");
       return {tagBackground:getComputedStyle(tag).backgroundColor,tagColor:getComputedStyle(tag).color,
               discountBackground:getComputedStyle(discount).backgroundColor,
               discountColor:getComputedStyle(discount).color,oldColor:getComputedStyle(el.querySelector('.sale-original-price')).color};
     });
   });
   assert.ok(style.every(Boolean),"Missing price surface "+JSON.stringify(style));
   assert.ok(style.every(x=>x.tagBackground===style[0].tagBackground && x.tagColor===style[0].tagColor && x.oldColor===style[0].oldColor && x.discountColor===style[0].discountColor),"Inconsistent tag style "+JSON.stringify(style));
   assert.ok(style.every(x=>x.discountBackground==="rgba(0, 0, 0, 0)"),"Legacy tan discount badge remains "+JSON.stringify(style));
   console.log("PASS price parity: grid, recent, detail, cart, checkout");

   await context.close();
  }
  for(const n of [1,2,3,5,7]){
   products=all.filter(p=>p.category==="Shirts").slice(0,n);
   const {page,context}=await newPage(browser,url,390);
   await page.selectOption("#category",{label:"Shirts"});
   await audit(page,"Rack with "+n+" pieces",n);
   assert.equal(await page.locator(".rack-feature").count(),0);
   await context.close();
  }
  products=all;
  for(const width of [390,1280]){
   const {page,context}=await newPage(browser,url,width,800,true);
   const before=await page.locator("#products .card").evaluateAll(cards=>cards.map(el=>{const r=el.getBoundingClientRect();return [r.x,r.y,r.width,r.height]}));
   await page.waitForFunction(()=>[...document.querySelectorAll("#products .card img")].slice(0,4).every(img=>img.complete),null,{timeout:30000});
   const after=await page.locator("#products .card").evaluateAll(cards=>cards.map(el=>{const r=el.getBoundingClientRect();return [r.x,r.y,r.width,r.height]}));
   assert.ok(before.every((row,i)=>row.every((n,j)=>Math.abs(n-after[i][j])<=2)),"Layout shifted while images loaded "+width);
   await audit(page,"Slow image load "+width,all.length);
   await context.close();
  }
  products=all;
  for(const [label,width,height] of [["landscape",844,390],["portrait",390,844],["125% zoom approximation",1024,850],["150% zoom approximation",853,850]]){
   const {page,context}=await newPage(browser,url,width,height);
   await audit(page,label,all.length);
   await context.close();
  }
  products=all;
  for(const [name,engine] of [["Firefox",firefox],["WebKit",webkit]]){
   const alternate=await engine.launch({headless:true});
   try{
    for(const width of [390,1280]){
     const {page,context,errors}=await newPage(alternate,url,width);
     await audit(page,name+" "+width,all.length);
     assert.deepEqual(errors,[],"Runtime errors "+name);
     await context.close();
    }
   }finally{await alternate.close()}
  }
  // Wishlist uses the same shared markup, not an independent price badge.
  {
   const {page,context}=await newPage(browser,url,390);
   await page.evaluate(()=>localStorage.setItem("aerlon_wishlist_v1",JSON.stringify(["qa-hoodies-1"])));
   await page.goto(url+"wishlist.html",{waitUntil:"domcontentloaded"});
   await page.locator(".pricing .aerlon-price-tag").first().waitFor({timeout:30000});
   assert.ok(await page.locator(".pricing .sale-discount").count());
   assert.equal(await page.locator(".photo img").first().evaluate(el=>getComputedStyle(el).objectFit),"contain");
   console.log("PASS wishlist shared price and full-product image");
   await context.close();
  }
  console.log("PASS staging RACK matrix: responsive, search, sort, filters, 1/2/3/5/7 racks, delayed images, zoom approximations, Firefox/WebKit and price reuse");
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error("RACK QA failed",e.stack||e);process.exitCode=1;});