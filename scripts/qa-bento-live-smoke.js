"use strict";
/* Post-release read-only AERLON live homepage smoke test; no purchases or mutations. */
const assert=require("node:assert/strict");
const {chromium}=require("playwright");
(async()=>{
 const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
 try{
  for(const width of [390,1280]){
   const context=await browser.newContext({viewport:{width,height:844},reducedMotion:"reduce"});
   const page=await context.newPage(),errors=[];
   page.on("pageerror",e=>errors.push(e.message));
   await page.addInitScript(()=>sessionStorage.setItem("aerlon-puzzle-entry-v1","1"));
   const response=await page.goto("https://aerlon.in/",{waitUntil:"domcontentloaded",timeout:120000});
   assert.ok(response && response.status()<400,"Homepage HTTP status not healthy");
   await page.waitForFunction(()=>document.querySelectorAll("#products .product-card-clickable").length>0,
     null,{timeout:120000}).catch(async()=>{throw new Error("Live products did not load: "+(await page.locator("#products").innerText()).slice(0,300));});
   await page.locator("#shop").scrollIntoViewIfNeeded();
   const result=await page.evaluate(()=>{
    const cards=[...document.querySelectorAll("#products .product-card-clickable")];
    const issues=[],boxes=cards.map(tile=>({tile,r:tile.getBoundingClientRect(),caption:tile.querySelector(".pinfo")}));
    for(let i=0;i<boxes.length;i++){
     const a=boxes[i],cap=a.caption,cr=cap&&cap.getBoundingClientRect();
     if(!cap||!cr||cr.bottom>a.r.bottom+1||cap.scrollHeight>cap.clientHeight+1)issues.push("caption clipped "+i);
     if(!a.tile.querySelector(".price"))issues.push("price absent "+i);
     for(let j=i+1;j<boxes.length;j++){
      const b=boxes[j].r;
      if(Math.min(a.r.right,b.right)-Math.max(a.r.left,b.left)>1&&
         Math.min(a.r.bottom,b.bottom)-Math.max(a.r.top,b.top)>1)issues.push("overlap "+i+"/"+j);
     }
    }
    const tops=[...new Set(boxes.map(o=>Math.round(o.r.top)))].sort((a,b)=>a-b);
    for(let i=1;i<tops.length;i++){
      const bottoms=boxes.filter(o=>Math.abs(o.r.top-tops[i-1])<=1).map(o=>o.r.bottom);
      if(tops[i]-Math.max(...bottoms)>20)issues.push("gap "+Math.round(tops[i]-Math.max(...bottoms)));
    }
    if(document.documentElement.scrollWidth>innerWidth+2)issues.push("horizontal scroll");
    const a=document.querySelector("#category").getBoundingClientRect(),b=document.querySelector("#sort").getBoundingClientRect();
    if(a.width<40||b.width<40||Math.abs(a.top-b.top)>2)issues.push("filter/sort not in one row");
    const groups=document.querySelectorAll("#products .bento-group");
    if(groups.length!==Math.floor(cards.length/6))issues.push("wrong Bento group count");
    if(!document.querySelector("#bagBtn")||!document.querySelector("#menuBtn")||!document.querySelector("#aerlonHeaderSearchInput"))issues.push("header hooks missing");
    return {issues,count:cards.length,groups:groups.length,viewport:innerWidth};
   });
   assert.ok(result.count>0,"No real products loaded");
   assert.deepEqual(result.issues,[],"Live Bento "+width+"px: "+JSON.stringify(result));
   assert.deepEqual(errors,[],"Live JavaScript exceptions at "+width+"px");
   console.log("PASS live "+width+"px: "+result.count+" real products; no overlap, clipped captions, gaps or sideways scroll; controls visible");
   await context.close();
  }
 }finally{await browser.close();}
})().catch(e=>{console.error("FAIL LIVE BENTO POST-DEPLOY",e.stack||e);process.exitCode=1;});