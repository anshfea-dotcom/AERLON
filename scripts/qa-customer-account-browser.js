"use strict";
const assert=require("node:assert/strict");
const express=require("express");
const path=require("node:path");
const {chromium}=require("playwright");
const app=express(),root=path.resolve(__dirname,"..");
app.get("/account",(_,res)=>res.sendFile(path.join(root,"views/customer-account.html")));
app.use(express.static(path.join(root,"public/assets/js")));app.use(express.static(path.join(root,"public/assets/css")));app.use(express.static(path.join(root,"public")));
(async()=>{const server=app.listen(0,"127.0.0.1");await new Promise(r=>server.once("listening",r));let browser;
try{
browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:["--no-sandbox"]});
for(const width of [360,1280]){
 const page=await browser.newPage({viewport:{width,height:840}});
 let signedIn=true, user={id:"qa",name:"QA Buyer",email:"qa@example.test",phone:"9876543210",size:"",theme:null,avatar:"",marketing:false},addresses=[];
 const errors=[];page.on("pageerror",e=>errors.push(e.message));page.on("dialog",d=>d.accept());
 await page.route("**/api/**",async route=>{const req=route.request(),url=new URL(req.url()),p=url.pathname,m=req.method();let status=200,data={};
 const payload=req.postDataJSON()||{};
 if(p==="/api/customer/profile"){if(!signedIn){status=401;data={error:"Sign in"}}else{if(m==="PATCH")user={...user,...payload};data={user}}}
 else if(p==="/api/customer/addresses"){if(m==="POST"){const a={...payload,id:payload.id||"test-address",isDefault:false};addresses=[a,...addresses.filter(x=>x.id!==a.id)];data={address:a}}else data={addresses}}
 else if(p.includes("/addresses/")&&m==="PATCH"){addresses.forEach(a=>a.isDefault=true);data={ok:true}}
 else if(p.includes("/addresses/")&&m==="DELETE"){addresses=[];data={ok:true}}
 else if(p==="/api/customer/orders")data={orders:[{id:"QA-100",orderStatus:"delivered",paymentStatus:"paid",total:899,history:[{status:"delivered",at:"2026-12-12T14:00:00Z"}],items:[{productId:"qa-shirt",name:"Shirt",color:"Black",size:"M",quantity:1},{productId:"cancelled",name:"Other",size:"S",quantity:1,cancelledQuantity:1}],invoice:true}]};
 else if(p==="/api/customer/notifications"){user.marketing=payload.marketing;data={marketing:user.marketing}}
 else if(p==="/api/auth/logout"){signedIn=false;data={ok:true}}
 else if(p==="/api/auth/me")data={authenticated:signedIn,user:signedIn?user:null};
 else if(p==="/api/products")data={products:[]};
 else if(p==="/api/wishlist")data={wishlist:[]};
 await route.fulfill({status,json:data});
 });
 const base="http://127.0.0.1:"+server.address().port;
 await page.goto(base+"/account");await page.locator("#ac-content").waitFor({state:"visible"});
 assert.ok(await page.getByRole("heading",{name:"QA Buyer"}).isVisible());
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
 assert.equal(await page.locator(".ac-card > svg.ac-card-icon").count(),9);
 assert.equal(await page.locator(".ac-card > svg.ac-card-arrow").count(),9);
 const glyphs=await page.locator(".ac-card > svg.ac-card-icon path").evaluateAll(els=>els.map(el=>el.getAttribute("d")));
 assert.equal(new Set(glyphs).size,9,"All nine account icons must have distinct vector paths");
 assert.equal(await page.locator(".ac-card > svg.ac-card-icon[aria-hidden=true]").count(),9);
 assert.equal(await page.locator("#ac-logout").evaluate(el=>getComputedStyle(el).color),"rgb(168, 50, 48)");
 assert.ok((await page.locator("#ac-logout").boundingBox()).width<150,"Sign out must remain compact");
 await page.locator(".ac-identity button").click();await page.locator("#ac-profile-form input[name=name]").fill("Updated Buyer");await page.locator("#ac-profile-form select[name=size]").selectOption("XL");await page.locator("#ac-profile-form button[type=submit]").click();await page.getByText("Changes saved.",{exact:true}).waitFor();
 assert.equal(user.name,"Updated Buyer");assert.equal(user.size,"XL");assert.equal(await page.locator("#ac-profile-form input[name=email]").getAttribute("readonly"),"");
 await page.reload();await page.locator("#ac-content").waitFor({state:"visible"});assert.equal(await page.locator("#ac-profile-form input[name=name]").inputValue(),"Updated Buyer");
 await page.locator('.ac-nav [data-go=addresses]').click();await page.locator("#ac-new-address").click();for(const [k,v] of Object.entries({postalCode:"273001",city:"Gorakhpur",state:"Uttar Pradesh",house:"12",address:"Test locality"}))await page.locator('#ac-address-form [name='+k+']').fill(v);
 await page.locator("#ac-address-form button[type=submit]").click();await page.getByText("Home · Updated Buyer").waitFor();await page.getByRole("button",{name:"Set default"}).click();await page.getByText("Default",{exact:true}).waitFor();await page.getByRole("button",{name:"Edit",exact:true}).click();await page.locator('#ac-address-form [name=house]').fill("13");await page.locator("#ac-address-form button[type=submit]").click();await page.getByText("13, Test locality, Gorakhpur, Uttar Pradesh, 273001").waitFor();await page.getByRole("button",{name:"Delete",exact:true}).click();await page.getByText("No saved addresses yet.").waitFor();
 await page.locator('.ac-nav [data-go=orders]').click();await page.getByText("QA-100").waitFor();assert.equal(await page.getByText("Download invoice").getAttribute("href"),"/api/customer/orders/QA-100/invoice");
 await page.getByText("Order updates",{exact:true}).click();
 assert.match(await page.locator("#ac-orders ol").innerText(),/Delivered.*IST/);
 assert.equal(await page.getByRole("link",{name:"Buy again"}).getAttribute("href"),"/?product=qa-shirt&intent=buy-again");
 assert.equal(await page.getByRole("link",{name:"Write a review"}).getAttribute("href"),"/?product=qa-shirt&intent=review");
 await page.getByRole("button",{name:"Refresh orders"}).click();
 await page.locator("#ac-orders article").waitFor();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 console.log("PASS Phase 7 account actions and order updates",width);
 await page.getByRole("link",{name:"Track order"}).click();await page.waitForURL(base+"/track-order.html");assert.equal(await page.locator('[name=orderId]').inputValue(),"QA-100");assert.equal(await page.locator('[name=phone]').inputValue(),"");assert.equal(await page.locator("#tracking-result").isVisible(),false);
 await page.goto(base+"/account#orders");await page.locator("#ac-content").waitFor({state:"visible"});
 await page.locator('.ac-nav [data-go=notifications]').click();await page.locator('#ac-notifications-form input').check();await page.locator('#ac-notifications-form button').click();await page.locator("#ac-notifications-status").getByText("Changes saved.").waitFor();assert.equal(user.marketing,true);
 await page.locator('.ac-nav [data-go=appearance]').click();await page.locator('#ac-theme-form select').selectOption("dark");await page.locator('#ac-theme-form button').click();await page.locator("#ac-theme-status").getByText("Changes saved.").waitFor();assert.equal(await page.locator("html").getAttribute("data-aerlon-theme"),"dark");
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
 await page.goto(base+"/");await page.waitForTimeout(1000);await page.locator("#menuBtn").click();await page.locator("#profileMenuBtn").click();await page.waitForURL(base+"/account");await page.locator("#ac-content").waitFor({state:"visible"});
 assert.equal(await page.locator("#accountModal").count(),0);assert.ok(await page.locator("#ac-grid").isVisible());assert.ok(await page.locator("#ac-logout").isVisible());
 assert.equal(await page.locator("#ac-logout").evaluate(el=>getComputedStyle(el).color),"rgb(255, 181, 173)");assert.ok((await page.locator("#ac-logout").boundingBox()).width<150);
 await page.locator("#ac-logout").click();await page.waitForURL(base+"/");await page.locator("#menuBtn").click();await page.locator("#profileMenuBtn").click();await page.waitForURL(base+"/account");await page.locator("#ac-guest").waitFor({state:"visible"});assert.equal(await page.locator("#ac-content").isVisible(),false);
 assert.ok(await page.getByRole("heading",{name:"My account",exact:true}).isVisible());
 assert.equal(await page.locator(".ac-heading").isVisible(),false);
 const guest=page.locator("#ac-guest");
 for(const [label,url] of [
   ["Sign in","/login.html?next=/account"],["Create account","/signup.html?next=/account"],
   ["Forgot password?","/reset-password.html"],["Track order","/track-order.html"],
   ["Wishlist","/wishlist.html"],["Get help","/customer-care.html"]
 ])assert.equal(await guest.getByRole("link",{name:label,exact:true}).getAttribute("href"),url);
 await guest.locator(".ac-guest-image").evaluate(el=>el.decode());
 assert.ok(await guest.locator(".ac-guest-image").evaluate(el=>el.naturalWidth===790));
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
 assert.deepEqual(errors,[]);console.log("PASS customer account browser: "+width+"px, profile persistence, address CRUD/default, invoice link, preferences, dark theme, signed-in menu, logout and editorial guest actions");await page.close();
}
}finally{await browser?.close();server.close()}})().catch(e=>{console.error(e);process.exitCode=1});
