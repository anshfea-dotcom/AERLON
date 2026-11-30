"use strict";
/* Read-only verification of the already-deployed AERLON RACK. Never buys or modifies the live backend. */
const assert=require("node:assert/strict"),{chromium}=require("playwright");
const base="https://aerlon.in/";
async function audit(page,width){
 const value=await page.evaluate(()=>{
  const cards=[...document.querySelectorAll("#products .product-card-clickable")],issues=[];
  const rects=cards.map(t=>({t,rect:t.getBoundingClientRect(),cap:t.querySelector(".pinfo")}));
  for(let i=0;i<rects.length;i++){
   const a=rects[i],c=a.cap,r=c?.getBoundingClientRect();
   if(!c||!r||r.bottom>a.rect.bottom+1||c.scrollHeight>c.clientHeight+1)issues.push("caption clipped "+i);
   const img=a.t.querySelector("img");
   if(!img||getComputedStyle(img).objectFit!=="contain")issues.push("cropped photo "+i);
   const price=a.t.querySelector(".aerlon-price");
   if(!price||!price.querySelector(".aerlon-price-tag"))issues.push("price missing "+i);
   for(let j=i+1;j<rects.length;j++){
    const b=rects[j].rect;
    if(Math.min(a.rect.right,b.right)-Math.max(a.rect.left,b.left)>1&&
       Math.min(a.rect.bottom,b.bottom)-Math.max(a.rect.top,b.top)>1)issues.push("tile overlap "+i+"/"+j);
   }
  }
  const groups=[...document.querySelectorAll("#products .rack-section")];
  for(const g of groups){
   const rail=g.querySelector(".rack-rail"),items=[...g.querySelectorAll(".rack-item")];
   if(items[0]&&items[0].getBoundingClientRect().top-rail.getBoundingClientRect().bottom>40)issues.push("excessive rail gap");
   const rows=new Map();
   for(const item of items){
    const card=item.querySelector(".card"),r=card.getBoundingClientRect(),key=Math.round(r.top);
    if(!rows.has(key))rows.set(key,[]);
    rows.get(key).push(card);
   }
   for(const row of rows.values()){
    const bottoms=row.map(c=>c.getBoundingClientRect().bottom),prices=row.map(c=>c.querySelector(".aerlon-price").getBoundingClientRect().bottom);
    if(Math.max(...bottoms)-Math.min(...bottoms)>1.1)issues.push("card bottoms differ");
    if(Math.max(...prices)-Math.min(...prices)>2.1)issues.push("price bottoms differ");
   }
  }
  if(document.documentElement.scrollWidth>innerWidth+2)issues.push("horizontal scroll");
  const cat=document.getElementById("category").getBoundingClientRect(),sort=document.getElementById("sort").getBoundingClientRect();
  if(cat.width<40||sort.width<40||Math.abs(cat.top-sort.top)>2)issues.push("missing or unpaired selects");
  const feature=document.querySelectorAll("#products .rack-feature").length;
  const eyebrows=document.querySelectorAll("#products .rack-eyebrow").length;
  if(feature!==1||eyebrows!==1)issues.push("wrong feature count");
  for(const id of ["menuBtn","bagBtn","aerlonHeaderSearchInput"])if(!document.getElementById(id))issues.push("missing header "+id);
  return {count:cards.length,racks:groups.length,feature,issues};
 });
 assert.ok(value.count>0,"No live catalogue products loaded");
 assert.deepEqual(value.issues,[],"Live layout "+width+"px: "+JSON.stringify(value));
 console.log("PASS live homepage RACK "+width+"px, "+value.count+" real products, "+value.racks+" category rails");
 return value;
}
(async()=>{
 const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
 try{
  for(const width of [390,1280]){
   const context=await browser.newContext({viewport:{width,height:850},reducedMotion:"reduce"});
   const page=await context.newPage(),errors=[];
   page.on("pageerror",error=>errors.push(error.message));
   await page.addInitScript(()=>sessionStorage.setItem("aerlon-puzzle-entry-v1","1"));
   const response=await page.goto(base,{waitUntil:"domcontentloaded",timeout:120000});
   assert.ok(response&&response.status()<400,"Live homepage HTTP error");
   await page.waitForFunction(()=>document.querySelectorAll("#products .product-card-clickable").length>0,null,{timeout:120000});
   await audit(page,width);
   // A search uses the existing storefront input and keeps the real product order.
   const unique=await page.evaluate(()=>{
    const names=[...document.querySelectorAll("#products .card h3")].map(n=>n.textContent.trim());
    return names.find(name=>names.filter(n=>n.toLowerCase().includes(name.toLowerCase())).length===1)||names[0];
   });
   await page.locator("#aerlonHeaderSearchInput").fill(unique);
   assert.ok(await page.locator("#products .rack-section[data-rack-category='Results']").count(),"Search did not render results rack");
   assert.ok(await page.locator("#products .rack-item").count()>0,"Search found no real product");
   await page.locator("#aerlonHeaderSearchInput").fill("");
   await audit(page,width);
   // Recently viewed, cart and checkout-summary prices must match the same tag renderer.
   await page.locator("#products .rack-item .card").first().click();
   await page.locator("#detailPrice .aerlon-price-tag").first().waitFor();
   await page.locator("#recentProducts .aerlon-price-tag").first().waitFor();
   await page.evaluate(()=>{add(products[0].id,"Black","M");renderCheckoutItems();});
   await page.locator("#cartItems .aerlon-price-tag").first().waitFor();
   await page.locator("#checkoutItems .aerlon-price-tag").first().waitFor();
   const styles=await page.evaluate(()=>{
    return ["#products .rack-item .aerlon-price","#recentProducts .aerlon-price","#detailPrice .aerlon-price","#cartItems .aerlon-price","#checkoutItems .aerlon-price"].map(sel=>{
      const root=document.querySelector(sel),tag=root?.querySelector(".aerlon-price-tag"),discount=root?.querySelector(".sale-discount");
      return tag?{bg:getComputedStyle(tag).backgroundColor,color:getComputedStyle(tag).color,
        discountColor:discount?getComputedStyle(discount).color:null,
        discountBg:discount?getComputedStyle(discount).backgroundColor:null}:null;
    });
   });
   assert.ok(styles.every(Boolean),"One of the five live price surfaces lacks a tag");
   assert.ok(styles.every(s=>s.bg===styles[0].bg&&s.color===styles[0].color),"Inconsistent live price tags: "+JSON.stringify(styles));
   const discounts=styles.filter(s=>s.discountColor);
   if(discounts.length>1)assert.ok(discounts.every(s=>s.discountColor===discounts[0].discountColor && s.discountBg==="rgba(0, 0, 0, 0)"),"Inconsistent live discount badges: "+JSON.stringify(styles));
   assert.deepEqual(errors,[],"Live runtime exceptions at "+width+"px");
   console.log("PASS live recently-viewed, search, detail, cart and checkout product-price styling at "+width+"px");
   // Wishlist is verified using browser-local saved IDs; no live backend writes.
   await page.evaluate(()=>localStorage.setItem("aerlon_wishlist_v1",JSON.stringify([products[0].id])));
   await page.goto(base+"wishlist.html",{waitUntil:"domcontentloaded",timeout:120000});
   await page.locator(".pricing .aerlon-price-tag").first().waitFor({timeout:30000});
   assert.equal(await page.locator(".photo img").first().evaluate(el=>getComputedStyle(el).objectFit),"contain");
   console.log("PASS live wishlist price and uncropped product photo "+width+"px");
   await context.close();
  }
 }finally{await browser.close()}
 console.log("PASS LIVE post-deployment AERLON RACK and price smoke at 390px and 1280px");
})().catch(e=>{console.error("FAIL LIVE RACK QA:",e.stack||e);process.exitCode=1;});