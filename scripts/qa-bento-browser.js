"use strict";
/* Temporary staging-only Bento layout browser check; never contacts the live store. */
const fs=require("node:fs"),path=require("node:path"),http=require("node:http"),assert=require("node:assert/strict");
const {chromium,firefox,webkit}=require("playwright");
const root=path.resolve(__dirname,"../public");
const types={".html":"text/html",".css":"text/css",".js":"application/javascript",".png":"image/png",".json":"application/json",".svg":"image/svg+xml"};
const all=Array.from({length:13},(_,i)=>({
  id:"qa-product-"+(i+1),
  name:i===3?"Storm Eagle Oversized Midnight Grey Hoodie":i%2?"AERLON Fine Cotton Navy and White Shirt Regular Fit":"AERLON Forest Green Ultra Comfortable Daily Wear Hoodie",
  category:i%2?"Shirts":"Hoodies",price:1000+i*73,salePrice:750+i*53,
  image:"/favicon.png",images:["/favicon.png"],active:true,stock:10,
  sizes:["M","L"],colors:["Black"]
}));
let count=13;
const server=http.createServer((req,res)=>{
  const url=new URL(req.url,"http://127.0.0.1"),pathname=decodeURIComponent(url.pathname);
  if(pathname.startsWith("/api/")){
    const body=pathname==="/api/products"?{products:all.slice(0,count)}:
      pathname==="/api/auth/me"?{authenticated:false,user:null}:
      {ok:true,products:[],settings:{},banners:[],items:[],reviews:[],summary:{}};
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
  res.writeHead(200,{"Content-Type":types[path.extname(file)]||"application/octet-stream","Cache-Control":"no-store"});
  fs.createReadStream(file).pipe(res);
});
async function audit(page,n,width){
 const output=await page.evaluate(()=>{
  const tiles=[...document.querySelectorAll("#products .card")];
  const issues=[],rects=tiles.map(t=>({tile:t,rect:t.getBoundingClientRect(),cap:t.querySelector(".pinfo")}));
  for(let i=0;i<rects.length;i++){
    const a=rects[i],c=a.cap,r=c.getBoundingClientRect();
    if(r.bottom>a.rect.bottom+1||c.scrollHeight>c.clientHeight+1)issues.push("caption clipped #"+i);
    if(!a.tile.querySelector(".price"))issues.push("price missing #"+i);
    if(!a.tile.querySelector(".sale-original-price"))issues.push("old price missing #"+i);
    for(let j=i+1;j<rects.length;j++){
      const b=rects[j].rect;
      if(Math.min(a.rect.right,b.right)-Math.max(a.rect.left,b.left)>1&&
         Math.min(a.rect.bottom,b.bottom)-Math.max(a.rect.top,b.top)>1)issues.push("overlap "+i+"/"+j);
    }
  }
  const tops=[...new Set(rects.map(o=>Math.round(o.rect.top)))].sort((a,b)=>a-b);
  for(let k=1;k<tops.length;k++){
    const previous=rects.filter(o=>Math.abs(o.rect.top-tops[k-1])<=1);
    const bottom=Math.max(...previous.map(o=>o.rect.bottom));
    if(tops[k]-bottom>20)issues.push("row gap "+Math.round(tops[k]-bottom));
  }
  const groups=[...document.querySelectorAll("#products .bento-group")];
  for(const [i,g] of groups.entries()){
    if(g.querySelectorAll(".card").length!==6||g.querySelectorAll(".bento-ending .card").length!==3)issues.push("empty cell in group "+i);
  }
  if(document.documentElement.scrollWidth>innerWidth+2)issues.push("horizontal scrolling");
  const category=document.querySelector("#category").getBoundingClientRect(),
        sort=document.querySelector("#sort").getBoundingClientRect();
  if(category.width<40||sort.width<40||Math.abs(category.top-sort.top)>2)issues.push("missing/unpaired dropdowns");
  return {issues,count:tiles.length,groups:groups.length,eyebrows:[...document.querySelectorAll("#products .bento-eyebrow")].map(e=>e.textContent.trim()),rects:rects.map(o=>[o.rect.x,o.rect.y,o.rect.width,o.rect.height])};
 });
 assert.equal(output.count,n,"Rendered product count at "+width+": "+JSON.stringify(output));
 assert.deepEqual(output.issues,[],"Bento layout at "+width+"px with "+n+" products: "+JSON.stringify(output.issues));
 assert.equal(output.groups,Math.floor(n/6));
 assert.equal(output.eyebrows.filter(x=>x==="Pick of the week").length,n>=6?1:0);
 if(n>=12)assert.ok(output.eyebrows[1] && output.eyebrows[1]!=="Pick of the week");
 console.log("PASS Bento "+width+"px / "+n+" products: no overlaps, clipping, gaps, empty cells or sideways scroll");
}
(async()=>{
 await new Promise(r=>server.listen(0,"127.0.0.1",r));
 const base="http://127.0.0.1:"+server.address().port+"/";
 let browser;
 try{
  browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
  for(const width of [320,360,390,430,768,1024,1280,1440]){
   for(const n of [1,5,7,13]){
    count=n;
    const context=await browser.newContext({viewport:{width,height:840},reducedMotion:"reduce"});
    const page=await context.newPage(),errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.addInitScript(()=>sessionStorage.setItem("aerlon-puzzle-entry-v1","1"));
    await page.goto(base,{waitUntil:"domcontentloaded"});
    await page.waitForFunction(expected=>document.querySelectorAll("#products .card").length===expected,n,{timeout:30000});
    await audit(page,n,width);
    assert.deepEqual(errors,[],"JavaScript errors at "+width+"px");
    if(width===390&&n===13){
      for(const label of ["Hoodies","Shirts"]){
       await page.selectOption("#category",{label});
       await page.waitForTimeout(50);
       assert.ok((await page.locator("#products .card").count())>0);
       const z=await page.locator("#products .card").count();
       await audit(page,z,width);
      }
      await page.selectOption("#category",{label:"All Categories"});
      for(const sort of ["featured","low","high"]){
       await page.selectOption("#sort",sort);
       await audit(page,13,width);
      }
      await page.locator("#aerlonHeaderSearchInput").fill("does-not-exist");
      assert.match(await page.locator("#products .empty").innerText(),/No products found/i);
    }
    await context.close();
   }
  }
  count=13;
  for(const [w,h] of [[844,390],[390,844]]){
   const context=await browser.newContext({viewport:{width:w,height:h},reducedMotion:"reduce"});
   const page=await context.newPage();
   await page.addInitScript(()=>sessionStorage.setItem("aerlon-puzzle-entry-v1","1"));
   await page.goto(base,{waitUntil:"domcontentloaded"});
   await page.waitForFunction(()=>document.querySelectorAll("#products .card").length===13);
   await audit(page,13,w);
   await context.close();
  }
  // Slow product image delivery must not shift tile geometry.
  for(const width of [390,1280]){
   const context=await browser.newContext({viewport:{width,height:840},reducedMotion:"reduce"});
   const page=await context.newPage();
   await page.route("**/favicon.png",async route=>{await new Promise(r=>setTimeout(r,600));await route.continue();});
   await page.addInitScript(()=>sessionStorage.setItem("aerlon-puzzle-entry-v1","1"));
   await page.goto(base,{waitUntil:"domcontentloaded"});
   await page.waitForFunction(()=>document.querySelectorAll("#products .card").length===13);
   const boxes=()=>page.locator("#products .card").evaluateAll(cards=>cards.map(t=>{const r=t.getBoundingClientRect();return [r.top,r.left,r.width,r.height]}));
   const before=await boxes();
   await page.waitForFunction(()=>[...document.querySelectorAll("#products img")].every(img=>img.complete));
   const after=await boxes();
   assert.ok(before.every((b,i)=>b.every((n,j)=>Math.abs(n-after[i][j])<=2)),"Layout shift on delayed image load at "+width);
   await audit(page,13,width);
   console.log("PASS slow image load "+width+"px");
   await context.close();
  }
  // Cross-engine smoke: Firefox and WebKit cover browser-specific grid/flex behavior.
  for(const [name,engine] of [["Firefox",firefox],["WebKit",webkit]]){
   const alternate=await engine.launch({headless:true});
   try{
    for(const width of [390,1280]){
     const ctx=await alternate.newContext({viewport:{width,height:840},reducedMotion:"reduce"});
     const pg=await ctx.newPage();
     await pg.addInitScript(()=>sessionStorage.setItem("aerlon-puzzle-entry-v1","1"));
     await pg.goto(base,{waitUntil:"domcontentloaded"});
     await pg.waitForFunction(()=>document.querySelectorAll("#products .card").length===13);
     await audit(pg,13,width);
     console.log("PASS "+name+" "+width+"px");
     await ctx.close();
    }
   }finally{await alternate.close();}
  }
  console.log("PASS staging cross-engine Bento matrix: all widths, counts, filters, sorts, empty state, rotation, slow images, Firefox and WebKit");
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e.stack||e);process.exitCode=1;});