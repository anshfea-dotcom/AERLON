"use strict";
/* Browser smoke runs against a local mock server. Never places real orders. */
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const http=require("node:http");
const {chromium}=require("playwright");
const root=path.resolve(__dirname,"../public");
const data={signedIn:false,addresses:[],orders:[],gifts:[]};
const giftCode="AGC-"+("A".repeat(24));
async function checkSummarySpacing(page){
 const result=await page.evaluate(()=>Array.from(document.querySelectorAll("#checkout .checkout-line-item")).filter(el=>el.getClientRects().length).map(el=>{
  const copy=el.querySelector(".checkout-line-copy"), price=el.querySelector(".checkout-line-price"), r=el.getBoundingClientRect(), c=copy.getBoundingClientRect(), p=price.getBoundingClientRect(), q=copy.querySelector(".checkout-quantity").getBoundingClientRect();
  return {separated:c.bottom<=p.top+1||c.right<=p.left+1,quantityContained:q.right<=c.right+1,priceContained:p.right<=r.right+1,copyWithin:c.right<=r.right+1};
 }));
 assert.ok(result.every(row=>Object.values(row).every(Boolean)),"Summary copy, quantity and pricing must not overlap: "+JSON.stringify(result));
}
async function checkSequence(page){
 const root=page.locator("#checkout");
 assert.equal(await root.getAttribute("data-obsidian-step"),"1");
 const glass=await page.evaluate(()=>["#storeHeader","#checkout","#checkout .checkout-shell-top","#checkout .checkout-order-summary","#deliveryFields","#couponPanel","#paymentStep","#checkout .checkout-action"].map(selector=>{
  const style=getComputedStyle(document.querySelector(selector));
  return [selector,style.backdropFilter||style.webkitBackdropFilter||"none"];
 }));
 assert.ok(glass.every(([,filter])=>filter==="none"),"Checkout and its background must not stack live blur: "+JSON.stringify(glass));

 assert.equal(await page.locator("#checkoutNext").isVisible(),true);
 assert.equal(await page.locator("#deliveryFields").isHidden(),true);
 assert.equal(await page.locator("#paymentStep").isHidden(),true);
 assert.equal(await page.locator("#placeOrder").isHidden(),true);
 assert.equal(await page.locator('[data-checkout-stage="1"]').getAttribute("aria-current"),"step");
 assert.equal(await page.locator('[data-checkout-stage="3"]').isDisabled(),true);
 const result=await page.evaluate(()=>{
  const root=document.getElementById("checkout"),box=root.querySelector(".checkout-box");
  const ids=[root.querySelector(".checkout-order-summary"),document.getElementById("deliveryFields"),document.getElementById("couponPanel"),document.getElementById("paymentStep"),document.getElementById("placeOrder")];
  return {flow:ids.every((el,index)=>!!el&&(!index||!!(ids[index-1].compareDocumentPosition(el)&Node.DOCUMENT_POSITION_FOLLOWING))),boxWidth:box.getBoundingClientRect().width,viewport:innerWidth,horizontalOverflow:box.scrollWidth>box.clientWidth+2,contentOverflow:root.querySelector(".checkout-layout").scrollWidth>root.querySelector(".checkout-layout").clientWidth+2};
 });
 assert.ok(result.flow,"DOM sequence: summary, address, coupon, payment, place order");
 assert.ok(result.boxWidth<=result.viewport+2,"Checkout must not overflow the device: "+JSON.stringify(result));
 assert.equal(result.horizontalOverflow,false);assert.equal(result.contentOverflow,false);
 const visual=await page.evaluate(()=>{
  const root=document.getElementById("checkout"),layout=root.querySelector(".checkout-layout"),summary=root.querySelector(".checkout-order-summary");
  const luminance=rgb=>{const c=rgb.match(/\d+(?:\.\d+)?/g).slice(0,3).map(Number).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return c[0]*.2126+c[1]*.7152+c[2]*.0722;};
  const contrast=(el,bg)=>{const a=luminance(getComputedStyle(el).color),b=luminance(bg);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);};
  const r=layout.getBoundingClientRect(),s=summary.getBoundingClientRect();
  const labels=[...root.querySelectorAll(".obsidian-progress button>span:not(.obsidian-step-icon),#checkoutContinueShopping>span:not(.checkout-back-icon)")];
  return {centered:Math.abs((r.left+r.right-s.left-s.right)/2)<=12,labels:labels.map(el=>({name:el.textContent,contrast:contrast(el,"rgb(41,45,45)") })),gutter:getComputedStyle(root.querySelector(".checkout-box")).scrollbarGutter};
 });
 assert.ok(visual.centered,"Review card must be centered: "+JSON.stringify(visual));
 assert.ok(visual.labels.every(el=>el.contrast>=4.5),"Checkout controls must maintain readable dark-theme contrast: "+JSON.stringify(visual));
 assert.equal(visual.gutter,"auto","Modal must not reserve a phantom scrollbar gutter");
 await checkSummarySpacing(page);
}
async function toAddress(page){
 if(await page.locator("#checkout").getAttribute("data-obsidian-step")==="1")await page.locator("#checkoutNext").click();
 assert.equal(await page.locator("#checkout").getAttribute("data-obsidian-step"),"2");
 assert.equal(await page.locator("#deliveryFields").isVisible(),true);
 const sizing=await page.locator('#deliveryFields').evaluate(box=>{
  const input=document.querySelector('#name'),rect=el=>el.getBoundingClientRect();
  return {heading:parseFloat(getComputedStyle(box.querySelector('h3')).fontSize),
   inputFont:parseFloat(getComputedStyle(input).fontSize),inputHeight:input.getClientRects().length ? rect(input).height : null,
   locationHeight:rect(document.querySelector('#locateAddress')).height};
 });
 assert.ok(sizing.heading<=18&&sizing.inputFont>=16&&(sizing.inputHeight===null||sizing.inputHeight>=44)&&sizing.locationHeight>=44,
  'Compact address copy must keep touch targets and input text usable: '+JSON.stringify(sizing));
 assert.equal(await page.locator("#paymentStep").isHidden(),true);
 assert.equal(await page.locator("#placeOrder").isHidden(),true);
 assert.equal(await page.locator('[data-checkout-stage="2"]').getAttribute("aria-current"),"step");
 const toggle=page.locator("#checkoutSummaryToggle");
 if(await toggle.isVisible()&&await toggle.getAttribute("aria-expanded")==="false"){
  await toggle.click();await checkSummarySpacing(page);await toggle.click();
 }else await checkSummarySpacing(page);
}
async function checkCouponLayout(page){
 const coupon=page.locator("#couponPanel"),input=page.locator("#couponInput"),apply=page.locator("#applyCouponBtn");
 assert.ok(await coupon.isVisible()&&await input.isVisible()&&await apply.isVisible(),"Coupon input and Apply must be visible immediately on payment");
 assert.equal(await coupon.locator("summary,details,.checkout-coupon-chevron").count(),0);
 const layout=await page.evaluate(()=>{
  const panel=document.getElementById("couponPanel"),label=document.getElementById("couponLabel"),input=document.getElementById("couponInput"),apply=document.getElementById("applyCouponBtn"),message=document.getElementById("couponMessage");
  const p=panel.getBoundingClientRect(),l=label.getBoundingClientRect(),i=input.getBoundingClientRect(),a=apply.getBoundingClientRect();
  const luminance=rgb=>rgb.match(/\d+(?:\.\d+)?/g).slice(0,3).map(Number).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((sum,v,index)=>sum+v*[.2126,.7152,.0722][index],0);
  const contrast=(foreground,background)=>{const a=luminance(foreground),b=luminance(background);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);};
  return {sameRow:Math.abs(i.top-a.top)<1&&Math.abs(i.height-a.height)<1,contained:i.left>=p.left&&a.right<=p.right&&i.right<a.left,targets:i.height>=44&&a.height>=44,labelAbove:l.bottom<=i.top+1,compact:p.height<=110||message.textContent.trim().length>0,labelReadable:contrast(getComputedStyle(label).color,getComputedStyle(panel).backgroundColor)>=4.5,inputReadable:contrast(getComputedStyle(input).color,getComputedStyle(input).backgroundColor)>=4.5,applyReadable:contrast(getComputedStyle(apply).color,getComputedStyle(apply).backgroundColor)>=4.5,noEmptyStatus:message.textContent.trim().length>0||getComputedStyle(message).display==="none"};
 });
 assert.ok(Object.values(layout).every(Boolean),"Always-open coupon layout at "+page.viewportSize().width+"px: "+JSON.stringify(layout));
 console.log("PASS always-open coupon at "+page.viewportSize().width+"px");
}
// Checking CSS visibility alone misses a panned-off-screen checkout shell.
async function checkViewportDock(page,{payment=false}={}){
 const state=await page.evaluate(payment=>{
   const root=document.getElementById('checkout'),box=root.querySelector('.checkout-box');
   const layout=root.querySelector('.checkout-layout'),header=root.querySelector('.checkout-shell-top');
   const button=document.getElementById(payment?'placeOrder':'checkoutNext');
   const r=button.getBoundingClientRect(),h=header.getBoundingClientRect(),l=layout.getBoundingClientRect();
   const v=window.visualViewport,top=v?.offsetTop||0,bottom=top+(v?.height||innerHeight);
   const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
   const coupon=document.getElementById('couponPanel').getBoundingClientRect();
   return {headerVisible:h.top>=top-2&&h.bottom<=bottom+2,contentSpace:l.height>=65,
     dockVisible:r.top>=l.bottom-2&&r.bottom<=bottom+2,buttonTouchable:button===hit||button.contains(hit),
     shellAtTop:Math.abs(root.scrollTop)<1&&Math.abs(box.scrollTop)<1,
     couponVisible:!payment||(coupon.top<l.bottom&&coupon.bottom>l.top),
     layoutScroll:layout.scrollTop};
 },payment);
 assert.ok(Object.entries(state).every(([key,value])=>key==='layoutScroll'||value===true),
   'Checkout shell/dock must remain on screen: '+JSON.stringify(state));
 if(payment)assert.equal(state.layoutScroll,0,'Payment starts at the top of its scroll pane');
}
async function keyboardHeightTransition(page){
 const original=page.viewportSize();
 const email=page.locator('#email');
 await email.focus();
 await page.setViewportSize({width:original.width,height:380});
 await page.waitForFunction(()=>document.getElementById('checkout').dataset.compactViewport==='true');
 // Assert natural focus recovery before any driver-driven scrolling.
 await page.waitForFunction(()=>{
   const field=document.querySelector('#email'), bounds=field.getBoundingClientRect();
   const pane=document.querySelector('#checkout .checkout-layout').getBoundingClientRect();
   return document.activeElement===field && bounds.top>=pane.top-1 && bounds.bottom<=pane.bottom+1 &&
     document.elementFromPoint(bounds.left+bounds.width/2,bounds.top+bounds.height/2)===field;
 },null,{timeout:3000});
 await checkViewportDock(page);
 // Enter from the last address field mimics completion with mobile keyboard open.
 await email.press('Enter');
 assert.equal(await page.locator('#checkout').getAttribute('data-obsidian-step'),'3');
 assert.equal(await page.locator('#checkoutTitle').evaluate(el=>el===document.activeElement),true);
 await page.setViewportSize(original);
 await page.waitForFunction(()=>document.getElementById('checkout').dataset.compactViewport==='false');
 await checkViewportDock(page,{payment:true});
 await checkCouponLayout(page);
 await page.locator('#checkoutBack').click();
 assert.equal(await email.inputValue(),'buyer@example.test');
 await checkViewportDock(page);
 await toPayment(page);
 console.log('PASS checkout recovery after keyboard-like viewport change at '+original.width+'px');
}
async function toPayment(page){
 await page.locator("#checkoutNext").click();
 assert.equal(await page.locator("#checkout").getAttribute("data-obsidian-step"),"3");
 assert.equal(await page.locator("#deliveryFields").isHidden(),true);
 assert.equal(await page.locator("#paymentStep").isVisible(),true);
 assert.equal(await page.locator("#placeOrder").isVisible(),true);
 assert.equal(await page.locator('[data-checkout-stage="3"]').getAttribute("aria-current"),"step");
 assert.match(await page.locator("#checkoutDeliveryReview").innerText(),/QA Buyer/);
 await checkViewportDock(page,{payment:true});
 await checkCouponLayout(page);
}
async function checkAddressControls(page){
 await toAddress(page);
 const locate=page.locator("#locateAddress"),pin=page.locator("#enterPin"),save=page.locator("#checkoutSaveAddress");
 // A signed-in shopper may start with the saved address form collapsed.
 if(!await save.isVisible())await page.locator("#checkoutAddAddress").click();
 const layout=await page.evaluate(()=>{
   const rect=id=>document.getElementById(id).getBoundingClientRect();
   const a=rect("locateAddress"),b=rect("enterPin"),name=rect("name"),email=rect("email"),save=rect("checkoutSaveAddress"),card=rect("deliveryFields");
   return {ordered:a.bottom<=name.top&&b.bottom<=name.top&&email.bottom<=save.top,
     aligned:Math.abs(a.top-b.top)<1&&Math.abs(a.height-b.height)<1&&Math.abs(a.width-b.width)<1,
     targets:a.height>=44&&b.height>=44&&save.height>=44,
     contained:[a,b,save].every(r=>r.left>=card.left&&r.right<=card.right)};
 });
 assert.ok(Object.values(layout).every(Boolean),"Address control layout at "+page.viewportSize().width+"px: "+JSON.stringify(layout));
 for(const id of ["checkoutAddAddress","locateAddress","enterPin","checkoutSaveAddress"]){
   await page.locator("#"+id).click({trial:true});
 }
 for(const type of ["Home","Work","Other"]){
   await page.locator('[data-address-type="'+type+'"]').click();
   assert.equal(await page.locator("#addressType").inputValue(),type);
 }
 await pin.click();
 assert.equal(await page.locator("#pin").evaluate(el=>el===document.activeElement),true);
 await page.locator('[data-address-type="Home"]').click();
}
async function checkCheckoutAboveHeader(page){
 const result=await page.evaluate(()=>{
   const checkout=document.getElementById('checkout');
   const header=document.getElementById('storeHeader');
   const close=document.getElementById('closeCheckout');
   const headerRect=header.getBoundingClientRect();
   const closeRect=close.getBoundingClientRect();
   const at=(rect)=>document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
   return {
     modalTop:checkout.getBoundingClientRect().top,
     modalZ:Number(getComputedStyle(checkout).zIndex),
     headerZ:Number(getComputedStyle(header).zIndex),
     headerCovered:checkout.contains(at(headerRect)),
     headerRect:{top:headerRect.top,bottom:headerRect.bottom,left:headerRect.left,right:headerRect.right},
     viewport:{width:innerWidth,height:innerHeight},
     headerHit:at(headerRect)?.id||at(headerRect)?.className||null,
     closeTouchable:close===at(closeRect)||close.contains(at(closeRect)),
     pageLocked:getComputedStyle(document.body).overflow==='hidden'
   };
 });
 assert.ok(result.modalTop>=-1 && result.modalTop<=1,"Checkout must start at viewport top: "+JSON.stringify(result));
 assert.ok(result.modalZ>result.headerZ,"Checkout must layer above the sticky storefront header: "+JSON.stringify(result));
 assert.ok(result.headerCovered,"Storefront search/header must not cover checkout: "+JSON.stringify(result));
 assert.ok(result.closeTouchable,"Checkout close control must be tappable: "+JSON.stringify(result));
 assert.ok(result.pageLocked,"Background document must not scroll behind checkout");
}
const product={
 id:"qa-shirt",name:"AERLON Test Shirt",category:"Shirts",fit:"Relaxed fit",active:true,price:1000,stock:20,
 colors:["Black"],sizesByColor:{Black:["M","L","XL","S"]},
 image:"/favicon.png",images:["/favicon.png","/favicon.ico"],
 inventoryVariants:[{color:"Black",size:"M",quantity:10},{color:"Black",size:"L",quantity:10},{color:"Black",size:"XL",quantity:0},{color:"Black",size:"S",quantity:3}]
};
const soldOutProduct={...product,id:"qa-sold-out",name:"AERLON Sold Out Shirt",fit:"",stock:0,sizesByColor:{Black:["XL"]},inventoryVariants:[{color:"Black",size:"XL",quantity:0}]};
const types={".html":"text/html",".js":"application/javascript",".css":"text/css",".png":"image/png",".svg":"image/svg+xml",".webp":"image/webp",".json":"application/json",".woff2":"font/woff2"};
function reply(res,code,body){
 res.writeHead(code,{"Content-Type":"application/json","Cache-Control":"no-store"});
 res.end(JSON.stringify(body));
}
async function body(req){let str="";for await(const piece of req)str+=piece;if(!str)return{};try{return JSON.parse(str)}catch{return{}}}
const server=http.createServer(async(req,res)=>{
 require("../services/http-policy").applyPolicy(res,req.url);
 const pathname=decodeURIComponent(new URL(req.url,"http://127.0.0.1").pathname);
 if(pathname.startsWith("/api/")){
   const input=await body(req);
   if(pathname==="/api/products")return reply(res,200,{products:[product,soldOutProduct],lowStockThreshold:3});
   if(pathname==="/api/products/qa-shirt/reviews"&&req.method==="GET")return reply(res,200,{reviews:[{customerName:"QA Buyer",rating:5,comment:"Mock verified review",verifiedPurchase:true},{customerName:"QA Buyer 2",rating:3,comment:"Mock average review"}],summary:{count:2,average:4}});
   if(pathname==="/api/config")return reply(res,200,{razorpayEnabled:false});
   if(pathname==="/api/auth/me")return reply(res,200,{authenticated:data.signedIn,user:data.signedIn?{id:"test-customer",name:"QA Buyer",email:"buyer@example.test",phone:"9876543210"}:null});
   if(pathname==="/api/customer/addresses"&&req.method==="GET")return reply(res,data.signedIn?200:401,data.signedIn?{addresses:data.addresses}:{error:"Sign in"});
   if(pathname==="/api/customer/addresses"&&req.method==="POST"){
     if(!data.signedIn)return reply(res,401,{error:"Sign in"});
     const saved={...input,id:input.id||"123e4567-e89b-12d3-a456-426614174001"};
     data.addresses=[saved,...data.addresses.filter(a=>a.id!==saved.id)];
     return reply(res,201,{ok:true,address:saved});
   }
   if(pathname==="/api/checkout/address/pin")return reply(res,200,{city:"Varanasi",state:"Uttar Pradesh"});
   if(pathname==="/api/checkout/address/location")return reply(res,200,{pin:"221001",city:"Varanasi",state:"Uttar Pradesh",address:""});
   if(pathname==="/api/coupons/public")return reply(res,200,{offers:["SAVE10","SAVE20","SAVE30"].map(code=>({code,title:"Cart offer",discountType:"percent",discountValue:10,minimumSubtotal:1000}))});
   if(pathname==="/api/coupons/validate")return reply(res,200,{ok:true,code:input.couponCode||"SAVE10",discount:100,subtotal:1000,shipping:79,total:979,message:"Coupon applied"});
   if(pathname==="/api/gift-cards/check")return reply(res,200,{ok:true,balance:2000,currency:"INR",checkoutRedemptionEnabled:true});
   if(pathname==="/api/orders/cod"||pathname==="/api/orders/gift"){
     if(pathname==="/api/orders/gift")data.gifts.push(input);
     else data.orders.push(input);
     return reply(res,201,{ok:true,orderId:"TEST-"+(data.orders.length+data.gifts.length),message:"Order placed.",receipt:{firstName:"Aarav",city:"Varanasi",state:"Uttar Pradesh",items:[{name:"Test Shirt",size:"M",color:"Black",quantity:1,unitPrice:1000}],subtotal:1000,discount:input.couponCode?100:0,shipping:79,total:input.expectedTotal,currency:"INR",paymentMethod:pathname.endsWith("gift")?"GIFT":"COD",paymentStatus:pathname.endsWith("gift")?"paid":"pending"}});
   }
   return reply(res,200,{ok:true,products:[],orders:[],reviews:[],summary:{},banners:[],settings:{},items:[]});
 }
 let file=pathname==="/"?path.join(root,"index.html"):path.resolve(root,"."+pathname);
 if(!file.startsWith(root+path.sep)&&file!==path.join(root,"index.html")){res.writeHead(403);res.end();return;}
 if(!fs.existsSync(file)||!fs.statSync(file).isFile()){
   const name=pathname.replace(/^\/+/,"");
   const choices=["assets/js","assets/css","assets/images"].map(d=>path.join(root,d,name));
   file=choices.find(f=>fs.existsSync(f)&&fs.statSync(f).isFile());
 }
 if(!file){res.writeHead(404);res.end("Not found");return;}
 res.writeHead(200,{"Content-Type":types[path.extname(file)]||"application/octet-stream"});
 fs.createReadStream(file).pipe(res);
});
const fill=async(page)=>{
 await page.locator("#name").fill("QA Buyer");
 await page.locator("#phone").fill("9876543210");
 await page.locator("#pin").fill("221001");
 await page.locator("#city").fill("Varanasi");
 await page.locator("#state").fill("Uttar Pradesh");
 await page.locator("#house").fill("24B");
 await page.locator("#address").fill("Station Road");
 await page.locator("#email").fill("buyer@example.test");
};
async function openCheckout(page,url){
 await page.goto(url,{waitUntil:"domcontentloaded"});
 await page.locator("#products .product-card-clickable").first().waitFor({timeout:30000});
 const soldCard=page.locator("#products .product-card-clickable").filter({hasText:"AERLON Sold Out Shirt"});
 assert.equal(await soldCard.locator(".stock-sold-out-tag").innerText(),"Sold out");
 const trigger=soldCard.locator('.product-open');
 assert.equal(await trigger.getAttribute("href"),"https://aerlon.in/?product=qa-sold-out");
 await trigger.press('Enter');
 assert.equal(await page.locator('#aerlonProductSchema').count(),1);
 assert.equal(await page.locator('#aerlonProductSchema').evaluate(n=>JSON.parse(n.textContent).offers.availability),'https://schema.org/OutOfStock');
 const close=page.locator('#productModal [data-close=productModal]');
 assert.ok(await close.evaluate(el=>document.activeElement===el));
 await page.keyboard.press('Shift+Tab');
 assert.ok(await page.evaluate(()=>document.querySelector('#productModal').contains(document.activeElement)));
 await page.keyboard.press('Tab');
 assert.ok(await close.evaluate(el=>document.activeElement===el));
 await page.keyboard.press('Escape');
 assert.ok(await trigger.evaluate(el=>document.activeElement===el));
 await soldCard.click();
 assert.equal(await page.locator("#detailAdd").textContent(),"Currently unavailable");
 assert.equal((await page.locator("#detailAdd").innerText()).toLowerCase(),"currently unavailable");
 assert.equal(await page.locator("#detailAdd").isDisabled(),true);
 assert.equal(await page.locator("#detailBuyNow").isHidden(),true);
 assert.equal(await page.locator("#detailSizeOptions .size-option").first().isDisabled(),true);
 await page.locator("#restockSize").waitFor({state:"visible"});
 assert.equal(await page.locator("#apeFitScale").isHidden(),true);
 assert.match(await page.locator("#apeAvailableSizes").innerText(),/No sizes available/);
 await page.locator("#productModal [data-close=productModal]").click();
 await page.locator("#products .product-card-clickable").first().click();
 await page.locator("#detailAdd").waitFor({state:"visible"});
 await page.locator('#midnightOffers .mn-ticket').first().waitFor({state:'visible',timeout:5000});
 const coupons=await page.evaluate(async()=>{
   const rail=document.querySelector('.mn-track'),first=rail.firstElementChild;
   let copied='';
   Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{copied=text}}});
   const before=JSON.stringify(cart);
   first.click();
   await Promise.resolve();
   delete navigator.clipboard;
   return {copied,unchanged:before===JSON.stringify(cart)&&!appliedCoupon,
           cards:rail.children.length,ratio:rail.clientWidth/first.offsetWidth,
           square:Math.abs(first.offsetHeight-first.offsetWidth)};
 });
 assert.equal(coupons.copied,'SAVE10');
 assert.equal(coupons.unchanged,true);
 assert.equal(coupons.cards,3);
 assert.ok(coupons.square<=2,JSON.stringify(coupons));
 if(page.viewportSize().width<=410)assert.ok(coupons.ratio>=2&&coupons.ratio<3,JSON.stringify(coupons));
 // The decoded photo replaces its placeholder. Measure the committed node.
 await page.locator('#productModal .detailhero[data-image-index] #detailImage').waitFor({state:'visible'});
 const popupLayout=await page.evaluate(()=>{
   const modal=document.querySelector('#productModal'),box=modal.querySelector('.productbox');
   const rect=id=>document.getElementById(id).getBoundingClientRect();
   const wish=rect('detailWish'),cart=rect('detailAdd'),buy=rect('detailBuyNow'),share=rect('shareProductBtn'),gallery=rect('detailImage');
   const tag=document.querySelector('#detailPrice .aerlon-price-tag');
   const gridTag=document.querySelector('#products .rack-item .aerlon-price-tag')||document.querySelector('#products .aerlon-price-tag');
   return {role:modal.getAttribute('role'),modalOpen:modal.classList.contains('show'),
     boxWidth:box.clientWidth,scrollWidth:box.scrollWidth,viewport:innerWidth,galleryHeight:gallery.height,
     wishHeight:wish.height,cartHeight:cart.height,buyHeight:buy.height,wishWidth:wish.width,cartWidth:cart.width,buyWidth:buy.width,
     wishTop:wish.top,cartTop:cart.top,buyTop:buy.top,shareTop:share.top,shareHeight:share.height,
     priceText:tag.textContent,tagBackground:getComputedStyle(tag).backgroundColor===getComputedStyle(gridTag).backgroundColor,
     tagShape:getComputedStyle(tag).clipPath===getComputedStyle(gridTag).clipPath,
     descOpen:document.getElementById('detailDescriptionPanel').open};
 });
 assert.equal(popupLayout.role,'dialog');assert.equal(popupLayout.modalOpen,true);
 assert.ok(popupLayout.scrollWidth<=popupLayout.boxWidth+2,JSON.stringify(popupLayout));
 const galleryTarget=popupLayout.viewport<=760?Math.max(240,Math.min(page.viewportSize().height*.43,popupLayout.viewport,425)):Math.max(340,Math.min(page.viewportSize().height*.57,570));
 assert.ok(Math.abs(popupLayout.galleryHeight-galleryTarget)<=3,JSON.stringify(popupLayout));
 assert.equal(await page.locator('#detailImage').evaluate(img=>getComputedStyle(img).objectFit),'contain');
 assert.equal(popupLayout.wishHeight,popupLayout.cartHeight);
 assert.equal(popupLayout.cartHeight,popupLayout.buyHeight);
 assert.equal(popupLayout.cartHeight,44);
 assert.equal(popupLayout.shareHeight,44);
 assert.deepEqual(await page.locator('#detailSizeOptions .size-option').allTextContents(),['S','M','L','XL']);
 assert.deepEqual(await page.evaluate(()=>orderProductSizes(['XXL','M','XS','XL','L','S','XXXL','2XL','One Size'])),['XS','S','M','L','XL','XXL','2XL','XXXL','One Size']);
 assert.deepEqual(await page.evaluate(()=>orderProductSizes(['42','36','40','38','Custom'])),['36','38','40','42','Custom']);
 assert.ok(await page.locator('#detailSizeOptions .size-option').first().evaluate(el=>el.getBoundingClientRect().height===44));
 assert.equal(popupLayout.wishWidth,44);
 assert.ok(Math.abs(popupLayout.buyWidth-popupLayout.cartWidth)<1);
 assert.equal(popupLayout.wishTop,popupLayout.cartTop);
 assert.ok(popupLayout.buyTop===popupLayout.cartTop&&popupLayout.shareTop<popupLayout.buyTop);
 assert.match(popupLayout.priceText,/₹1,000/);
 assert.ok(popupLayout.tagBackground&&popupLayout.tagShape);
 assert.equal(popupLayout.descOpen,false);
 await page.locator('#detailThumbs button').nth(1).click();
 await page.waitForFunction(()=>document.querySelector('#detailImageCounter').innerText==='2 / 2' && document.querySelector('#detailImage').naturalWidth>0);
 assert.equal(await page.locator('#detailImageCounter').innerText(),'2 / 2');
 await page.locator('#detailThumbs button').first().click();
 await page.waitForFunction(()=>document.querySelector('#detailImageCounter').innerText==='1 / 2' && document.querySelector('#detailImage').naturalWidth>0);
 assert.equal(await page.locator('#detailImageCounter').innerText(),'1 / 2');
 await page.locator('#detailDescriptionPanel summary').click();
 assert.equal(await page.locator('#detailDescription').isVisible(),true);
 await page.locator('#detailDescriptionPanel summary').click();
 console.log("PASS compact product popup geometry and theme at "+page.viewportSize().width+"px");
 assert.equal(await page.locator("#detailSize").inputValue(),"","Size must never be preselected");
 const signature=page.locator("#aerlonProductExperience");
 assert.equal(await signature.locator('[role="tab"]').count(),3);
 assert.equal(await page.locator("#deliveryPin").isVisible(),true,"Delivery checker is immediately available");
 assert.equal(await page.locator("#apeWriteReview").getAttribute("open"),null);
 assert.equal(await page.locator("#apeFit").isVisible(),true);
 assert.equal(await page.locator("#apeTitle").innerText(),"Product details");
 assert.equal(await page.locator("#apeFitName").innerText(),"Relaxed fit");
 assert.equal(await page.locator("#apeFitScale").isVisible(),true);
 assert.equal(await page.locator("#apeFitScale .ape-fit-track i").nth(3).evaluate(el=>el.classList.contains("active")),true);
 assert.match(await page.locator("#apeAvailableSizes").innerText(),/Available sizes/);
 assert.ok(!(await page.locator("#apeAvailableSizes").innerText()).includes("XL"));
 await page.locator("#apeGuide").click();
 assert.equal(await page.locator("#sizeGuidePanel").isVisible(),true);
 assert.equal(await page.isVisible('#styleChart'),false);
 assert.equal(await page.isVisible('#generalChart'),true);
 await page.locator("#sizeGuideToggle").click();
 await page.locator("#apeTabFabric").click();
 assert.equal(await page.locator("#apeFit").isHidden(),true);
 assert.equal(await page.locator("#apeFabric").isVisible(),true);
 assert.match(await page.locator("#apeMaterial").innerText(),/not specified/i);
 assert.equal(await page.locator("#apeColour").innerText(),"Black");
 await page.locator("#apeTabFabric").press("ArrowRight");
 assert.equal(await page.locator("#apeTabDelivery").getAttribute("aria-selected"),"true");
 await page.locator("#deliveryPin").fill("000000");
 await page.locator("#checkDeliveryBtn").click();
 assert.match(await page.locator("#deliveryEstimate").innerText(),/please enter/i);
 await page.locator("#deliveryPin").fill("221001");
 await page.locator("#checkDeliveryBtn").click();
 const verifiedEstimate=page.locator("#deliveryEstimate").filter({hasText:"Estimated delivery to Varanasi, Uttar Pradesh (221001):"});
 await verifiedEstimate.waitFor({state:"visible"});
 assert.match(await verifiedEstimate.innerText(),/Standard estimate; courier serviceability and final ETA are not yet confirmed\./i);
 await page.locator("#apeRatingLink").click();
 assert.equal(await page.locator("#apeReviews").isVisible(),true);
 assert.equal(await page.locator("#aerlonProductExperience #apeReviews").count(),0);
 await page.locator("#reviewList .verified-purchase").waitFor({state:"visible"});
 assert.ok((await page.locator("#reviewList .review-summary-line").innerText()).includes("4.0 / 5"));
 const reviewStyle=await page.evaluate(()=>{
   const q=s=>document.querySelector(s),css=s=>getComputedStyle(q(s));
   return {cream:css('.ape-review-overview').backgroundColor===css('.ape-tabs').backgroundColor,
     stars:css('.ape-review-stars').color===css('.verified-purchase').color,
     filter:q('.review-controls select').getBoundingClientRect().height,
     submit:q('#reviewForm>button')!==null};
 });
 assert.ok(reviewStyle.cream&&reviewStyle.stars&&reviewStyle.submit,JSON.stringify(reviewStyle));
 assert.equal(reviewStyle.filter,40);
 await page.getByRole("combobox",{name:"Filter reviews by rating"}).selectOption("3");
 assert.equal(await page.locator("#reviewList .reviewitem").count(),1);
 assert.equal(await page.locator(".ape-rating-row").count(),5);
 await page.click('.ape-rating-row[data-score="5"]');
 assert.equal(await page.locator("#reviewList .reviewitem").count(),1);
 assert.equal(await page.locator(".review-controls select").first().inputValue(),"5");
 await page.click('.ape-rating-row[data-score="3"]');
 await page.locator("#apeWriteReview summary").click();
 assert.equal(await page.locator("#reviewText").isVisible(),true);
 await page.locator("#apeWriteReview summary").click();
 assert.match(await page.locator("#reviewList .reviewitem").innerText(),/Mock average review/);
 assert.equal(await signature.evaluate(el=>el.scrollWidth>el.clientWidth+2),false);
 await page.locator("#apeTabFit").click();
 console.log("PASS signature product information: tabs, guide, metadata fallback, PIN validation and review filter at "+page.viewportSize().width+"px");

 assert.equal(await page.getByRole("button",{name:"XL sold out",exact:true}).isDisabled(),true);
 await page.getByRole("button",{name:"S",exact:true}).click();
 assert.equal(await page.locator(".stock-low-note").innerText(),"Only 3 left");
 await page.locator("#detailColourSwatches button").first().click();
 assert.equal(await page.locator("#detailSize").inputValue(),"","Changing colour resets size");
 console.log("PASS browser inventory: sold-out listing and unavailable actions, disabled size and low stock at "+page.viewportSize().width+"px");
 await page.locator("#detailAdd").click();
 await page.locator("#detailSizeWarning").waitFor({state:"visible"});
 assert.match(await page.locator("#detailSizeWarning").innerText(),/select your size/i);
 const color=page.locator("#detailColourSwatches button").first();
 if(await color.count())await color.click();
 await page.locator("#detailSizeOptions .size-option").filter({hasText:"M"}).first().click();
 await page.locator("#detailBuyNow").click();
 await page.locator("#checkout").waitFor({state:"visible"});
 assert.equal(await page.locator("#checkoutNext").count(),1);
 assert.equal(await page.locator("#reviewStep").count(),0);
 assert.equal(await page.locator("[data-payment]").count(),2);
 await page.locator("#checkoutNext").waitFor({state:"visible"});
}
async function phaseEightCheck(browser,width){
 const page=await browser.newPage({viewport:{width,height:840}});
 try{
   page.setDefaultTimeout(6000);
   await page.setContent('<article id="monthlyProfit" hidden></article>');
   await page.addStyleTag({path:path.join(root,"assets/css/profit.css")});
   await page.addScriptTag({path:path.join(root,"assets/js/admin-profit.js")});
   await page.evaluate(async()=>{
     window.profitApi=async(url,opts)=>{
       const saving=opts&&JSON.parse(opts.body);
       const response={month:"2026-12",gross:100000,count:1,discount:500,rtos:0,undated:0,returns:0,
         expenses:{},revision:0,products:[{name:"Shirt",id:"s",units:2,cost:null}]};
       if(saving){
         response.revision=1;
         response.expenses=Object.fromEntries(Object.entries(saving.expenses).map(([k,v])=>[k,Number(v)*100]));
         response.products[0].cost=Number(saving.units[0].cost)*100;
       }
       return response;
     };
     await window.loadMonthlyProfit(window.profitApi,true);
   });
   const report=page.locator("#monthlyProfit");
   assert.match(await report.innerText(),/10 missing/);
   await report.locator(".product-costs input").fill("300");
   for(const i of await report.locator(".expense-costs input").all())await i.fill("0");
   await report.getByLabel("Packaging").fill("50");
   await report.getByRole("button",{name:"Save monthly costs"}).click();
   await report.getByText("Monthly costs saved.").waitFor();
   assert.match(await report.innerText(),/₹350.00/);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   const download=page.waitForEvent("download");
   await report.getByText("Download CSV").click();
   assert.equal((await download).suggestedFilename(),"AERLON-profit-2026-12.csv");
   await page.evaluate(()=>window.loadMonthlyProfit(window.profitApi,false));
   assert.equal(await report.isVisible(),false);
   assert.equal(await report.locator("input").count(),0);
   console.log("PASS Phase 8 owner report, draft, save and CSV",width);
 }finally{await page.close()}
}

async function phaseSevenCheck(browser,url,width){
 const page=await browser.newPage({viewport:{width,height:820},isMobile:width<600,reducedMotion:"reduce"});
 page.setDefaultTimeout(8000);
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 try{
   await page.goto(url+"?product=qa-shirt&intent=buy-again");
   await page.waitForSelector("#productModal.show");
   assert.equal(await page.locator("#detailSize").inputValue(),"");
   assert.equal(await page.locator("#count").innerText(),"0");
   assert.equal(new URL(page.url()).searchParams.has("intent"),false);
   await page.goto(url+"?product=qa-shirt&intent=review");
   await page.waitForSelector("#reviewText");
   assert.equal(await page.locator("#apeReviews").isVisible(),true);
 assert.equal(await page.locator("#aerlonProductExperience #apeReviews").count(),0);
   await page.goto(url+"?product=retired&intent=buy-again");
   await page.waitForSelector("#products .product-open");
   assert.equal(await page.locator("#productModal").isVisible(),false);
   assert.deepEqual(errors,[]);
   console.log("PASS Phase 7 repeat order, review and retired item",width);
 }finally{await page.close()}
}
async function phaseSixCheck(browser,url,width){
 const parse=require('../services/store/garment');
 assert.deepEqual(parse({name:'Unrelated edit'}),{});
 const valid={size:'M',width:19.25,length:26};
 for(const rows of [[valid,{...valid,size:' m '}],[{...valid,width:-1}],[{...valid,length:null}],['bad'],Array(31).fill(valid)]){
   assert.throws(()=>parse({garmentMeasurements:rows}),e=>e.status===400);
 }
 const session=await browser.newContext({viewport:{width,height:820},reducedMotion:'reduce',isMobile:width<600});
 try{
   const page=await session.newPage(),errors=[];
   page.setDefaultTimeout(7000);
   page.on('pageerror',e=>errors.push(e.message));
   await page.setContent('<form id="productForm"><div class="formfield"><input name="name"><textarea name="description"></textarea></div><div class="formfield"><input name="image" value="/favicon.png"><textarea name="imagesText">/favicon.ico</textarea></div></form>');
   await page.evaluate(()=>{window.productModal=()=>{}});
   await page.addScriptTag({path:path.join(root,'assets/js/admin-product-enhancements.js')});
   await page.evaluate(()=>window.productModal(null));
   await page.locator('details:has(input[data-photo-source]) > summary').click();
   await page.fill('[data-photo-source="/favicon.png"]','Back yoke');
   await page.fill('#styleFabric','Cotton blend');
   await page.fill('#styleFit','Relaxed fit');
   await page.fill('#styleCare','Cold wash');
   await page.fill('#style-fabricGsm','240');
   await page.fill('#style-weave','Twill');
   await page.fill('#style-closure','Snap buttons');
   await page.fill('#style-sleeve','Long sleeves');
   await page.fill('#style-neckline','Band collar');
   await page.fill('#style-construction','Side vents');
   await page.click('#styleAdd');
   for(const [key,value] of Object.entries(valid))await page.fill('[data-measure="'+key+'"]',String(value));
   const fields=parse(await page.evaluate(()=>Object.fromEntries(new FormData(document.getElementById('productForm')))));
   assert.deepEqual(fields.garmentMeasurements,[valid]);
   assert.deepEqual(fields.photoDescriptions,[{url:'/favicon.png',text:'Back yoke'}]);
   assert.equal(fields.fabricGsm,'240');
   assert.equal(fields.neckline,'Band collar');
   assert.throws(()=>parse({fabricGsm:'-30'}),e=>e.status===400);
   assert.throws(()=>parse({sleeve:'a'.repeat(81)}),e=>e.status===400);
   assert.deepEqual(parse({fabricGsm:''}),{fabricGsm:''});
   assert.deepEqual(parse({stock:10}),{});
   await page.route('**/api/products',r=>r.fulfill({json:{products:[{...product,...fields}]}}));
   await page.goto(url);
   await page.locator('#products .product-open').first().click();
   await page.waitForSelector('#detailImage[alt*="Back yoke"]');
   await page.click('#sizeGuideToggle');
   await page.waitForSelector('#styleChart tbody tr');
   assert.equal(await page.isVisible('#generalChart'),false);
   assert.deepEqual(await page.locator('#styleChart tbody tr > *').allTextContents(),['M','19.25','26']);
   assert.equal(await page.locator('#apeMaterial').textContent(),'Cotton blend');
   assert.equal(await page.locator('#apeCare').textContent(),'Cold wash');
   await page.click('#vlLens');
   assert.ok(await page.isHidden('#vlPoints'));
   await page.click('#vlLens');
   await page.click('#vlPoints .lower');
   assert.match(await page.innerText('#vlNote'),/Cotton blend · 240 GSM · Twill/);
   await page.keyboard.press('Escape');
   assert.ok(await page.isVisible('#productModal'));
   assert.ok(await page.isHidden('#vlNote'));
   await page.click('#vlPoints .upper');
   await page.click('#vlExplore');
   assert.ok(await page.isVisible('#apeFabric'));
   for(const text of ['240 GSM','Band collar','Twill','Long sleeves','Snap buttons','Side vents'])
     assert.ok((await page.innerText('#vlSpecs')).includes(text),text);
   assert.ok(await page.isVisible('#apeReviews'));
   await page.click('#apeTabReviews');
   await page.click('#apeWriteReview summary');
   await page.click('#interactiveStars [data-rating="3"]');
   await page.keyboard.press('ArrowRight');
   assert.equal(await page.inputValue('#reviewRating'),'4');
   await page.click('#apeWriteReview summary');
   await page.locator('#detailSizeOptions .size-option').filter({hasText:/^S$/}).click();
   assert.match(await page.innerText('#styleMeasureHelp'),/not listed/);
   assert.ok(await page.locator('.productbox').first().evaluate(el=>el.scrollWidth<=el.clientWidth+2));
   assert.deepEqual(errors,[]);
   console.log('PASS Phase 6',width,'garment editor, validation, measured chart, missing size and care');
 }finally{await session.close()}
}

async function auditJourney(browser,url,width){
  const context=await browser.newContext({viewport:{width,height:820},reducedMotion:"no-preference",isMobile:width<600,hasTouch:width<600});
  try{
    const page=await context.newPage(), errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(7500);
    const first={...product,id:"a1",name:"Verdant Noir",category:"Hoodies",slug:"verdant-noir"};
    const second={...product,id:"a2",name:"Crimson Canopy",category:"New Arrivals",slug:"crimson-canopy"};
    const shirts=Array.from({length:4},(_,i)=>({...product,id:"s"+i,name:"Sage Green "+i}));
    let outage=false;
    await page.route("**/api/products",r=>r.fulfill({json:{products:[first,second,...shirts].map(p=>outage?{...p,inventoryState:"unavailable",stock:0,inventoryVariants:[]}:p)}}));
    await page.goto(url+"index.html#new-arrivals");
    await page.waitForSelector("#products .product-open");
    const field=page.locator("#aerlonHeaderSearchInput");
    await field.fill("sage green");
    await field.press("Enter");
    await page.waitForFunction(()=>document.querySelectorAll("#products .product-open").length===4);
    assert.equal(new URL(page.url()).hash,"#shop");
    await page.goBack();
    await page.waitForFunction(()=>document.querySelector("#products").innerText.includes("Crimson Canopy"));
    assert.equal(await field.inputValue(),"");
    await page.route("**/product/*",r=>r.fulfill({contentType:"text/html",body:fs.readFileSync(path.join(root,"index.html"))}));
    await page.goto(url+"product/verdant-noir");
    await page.waitForSelector("#productModal.show");
    assert.equal(await page.locator("#detailTitle").textContent(),first.name);
    await page.keyboard.press("Escape");
    await page.locator("#products .product-open").filter({hasText:second.name}).first().click();
    assert.equal(new URL(page.url()).pathname,"/product/crimson-canopy");
    await page.goBack();
    await page.waitForSelector("#productModal.show",{state:"hidden"});
    await page.goForward();
    await page.waitForSelector("#productModal.show");
    await page.reload();
    await page.waitForSelector("#productModal.show");
    assert.equal(await page.locator("#detailTitle").textContent(),second.name);
    outage=true;
    await page.reload();
    await page.waitForSelector("#detailRestock button");
    assert.equal(await page.locator("#detailAdd").isDisabled(),true);
    assert.equal(await page.locator("#detailSizeOptions .size-option").count(),0);
    outage=false;
    await page.locator("#detailRestock button").click();
    await page.waitForSelector("#detailSizeOptions .size-option:not(:disabled)");
    assert.deepEqual(errors,[]);
    console.log("PASS global search, history, slug reload, unavailable stock and retry at "+width+"px");
  }finally{await context.close();}
}


async function phaseFiveCheck(browser,url,width){
 const {assetPath}=require('../services/http-policy');
 for(const path of ['/api/products','/admin.html','/api/admin/export.js','/assets/js/storefront.js.map','/assets/css/../private.js']){
   assert.equal(assetPath(path),null);
 }
 assert.equal(assetPath('/store-header.js'),'/assets/js/store-header.js');
 assert.equal(assetPath('/control-sizes.css'),'/assets/css/control-sizes.css');
 const session=await browser.newContext({viewport:{width,height:800},reducedMotion:'reduce',isMobile:width<600});
 try {
   const page=await session.newPage(), errors=[];
   page.setDefaultTimeout(7000);
   page.on('pageerror',e=>errors.push(e.message));
   let requests=0;
   await page.route('**/api/products',route=>{
     requests++;
     assert.equal(route.request().method(),'GET');
     if(requests===1)return route.fulfill({status:503,json:{error:'Temporary failure'}});
     return route.fulfill({json:{products:[{...product,price:requests===2?1000:875}]}});
   });
   const response=await page.goto(url);
   assert.match(response.headers()['content-security-policy'],/frame-ancestors 'self'/);
   assert.equal(response.headers()['x-content-type-options'],'nosniff');
   await page.waitForSelector('#products .product-open');
   assert.equal(requests,2);
   const result=await page.evaluate(async()=>{
     const headerLoads=performance.getEntriesByType('resource').filter(r=>r.name.includes('/store-header.js')).length;
     for(let i=0;i<5;i++)await refreshInventoryAvailability();
     return {headerLoads,price:products[0].price};
   });
   assert.equal(result.headerLoads,1);
   assert.equal(result.price,1000);
   assert.equal(requests,2);
   await page.evaluate(async()=>{
     lastInventoryRead=0;
     await Promise.all([refreshInventoryAvailability(),refreshInventoryAvailability()]);
   });
   assert.equal(requests,3);
   assert.equal(await page.evaluate(()=>products[0].price),875);
   await page.unroute('**/api/products');
   let rejected=0;
   await page.route('**/api/products',r=>{rejected++;return r.fulfill({status:429,json:{error:'Rate limit'}})});
   await page.reload();
   await page.waitForSelector('#retryProducts');
   assert.equal(rejected,1);
   await page.unroute('**/api/products');
   await page.evaluate(()=>window.dispatchEvent(new Event('online')));
   await page.waitForSelector('#products .product-open');
   assert.deepEqual(errors,[]);
   console.log('PASS Phase 5',width,'one header load, recovery, refresh deduplication, price sync, response policy');
 } finally {await session.close()}
}

async function phaseOneCheck(browser,url,width,records){
 const session=await browser.newContext({viewport:{width,height:820},reducedMotion:'reduce',isMobile:width<600,hasTouch:width<600});
 const page=await session.newPage();page.setDefaultTimeout(6000);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const {storefrontProduct}=require('../services/catalogue/catalogue');
 const items=(records||[
  {...product,id:'test1',audience:'Men',name:'ModeCraft™ Black Regular Fit Shirt',description:'Cotton blend shirt by ModeCraft.',sizesByColor:{Black:['XXL','M','S','XL','L']},inventoryVariants:[]},
  {...product,id:'test2',name:'Yellow Kurti',audience:'Women',category:'Kurti',description:'Pair with denim or trousers.'},
  {...product,id:'test3',name:'Grey Hoodie',category:'Hoodies',description:'320 GSM fleece hoodie'},
  {...product,id:'test4',name:'New style',category:'New Arrivals'}
 ]).map(storefrontProduct);
 await page.route('**/api/products',r=>r.fulfill({json:{products:items,categories:['T-Shirts','Shirts','Sneakers','Jackets','Hoodies','Kurti']}}));
 await page.route('**/api/storefront/footer',r=>r.fulfill({json:{footer:{brandText:'AERLON..',tagline:'AERLON.'}}}));
 await page.goto(url+'#jackets');
 await page.waitForSelector('#products .product-open');
 assert.equal(new URL(page.url()).hash,'#shop');
 assert.equal(await page.locator('#products .product-open').count(),items.length);
 assert.equal((await page.locator('#mcFooterBrand').textContent()).trim(),'AERLON.');
 assert.equal(await page.locator('#mcFooterTagline').isVisible(),false);
 assert.equal(await page.locator('#products').innerText().then(t=>/ModeCraft/i.test(t)),false);
 assert.equal(await page.locator('#rackCategoryChips').innerText().then(t=>/T-Shirts|Jackets|Sneakers/i.test(t)),false);
 assert.equal(await page.locator('a[href="#jackets"]:visible,a[href="#sneakers"]:visible').count(),0);
 for(const k of ['hoodies','kurtis','new-arrivals','shirts']){
   await page.locator('button[data-collection="'+k+'"]').click();
   await page.waitForSelector('button[data-collection="'+k+'"][aria-pressed=true]');
   assert.ok(await page.locator('#products .product-open').count());
 }
 await page.locator('#aerlonHeaderSearchInput').fill('nomatch777');
 await page.locator('.rack-clear').click().catch(async error=>{
   console.error('Empty search state',await page.evaluate(()=>[location.hash,document.querySelector('#aerlonHeaderSearchInput').value,document.querySelector('#products').innerText.slice(0,90)]),errors);
   throw error;
 });
 assert.equal(await page.locator('#products .product-open').count(),items.length);
 assert.equal(await page.locator('.collection-box[aria-pressed=true]').count(),0);
 assert.equal(new URL(page.url()).hash,'#shop');
 await page.reload();await page.waitForSelector('#products .product-open');
 assert.equal(await page.locator('#products .product-open').count(),items.length);
 const p=items.find(x=>x.labelNote);
 await page.locator('#products .product-open').filter({hasText:p.name}).first().click();
 assert.match(await page.locator('#productLabelNote').innerText(),/ModeCraft/);
 await page.keyboard.press('Escape');
 await page.evaluate(id=>localStorage.setItem('aerlon_wishlist_v1',JSON.stringify([id])),p.id);
 await page.goto(url+'wishlist.html');
 await page.waitForSelector('#grid select');
 assert.deepEqual(await page.locator('#grid select option').allTextContents(),['Choose size','S','M','L','XL','XXL']);
 assert.ok(await page.locator('.buy').isDisabled());
 await page.locator('#grid select').selectOption({label:'M'});
 assert.ok(await page.locator('.buy').isEnabled());
 await page.locator('.buy').click();
 await page.waitForSelector('#drawer .qty');
 assert.match(await page.locator('#drawer').innerText(),/Black · M/);
 assert.match(await page.locator('#drawer').innerText(),/Shipping ₹79.*Total ₹1,079/i);
 assert.deepEqual(errors,[]);
 await session.close();
 console.log('PASS Phase 1',width,items.length,'products');
}

async function productOfferTiming(browser,url,width){
 const ctx=await browser.newContext({viewport:{width,height:820},isMobile:width<600,hasTouch:width<600,reducedMotion:'reduce'});
 const page=await ctx.newPage(),errors=[];
 page.on('pageerror',err=>errors.push(err.message));
 await page.addInitScript(()=>sessionStorage.setItem("aerlon-puzzle-entry-v1","1"));
 let release,started,requests=0;
 const requested=new Promise(resolve=>{started=resolve});
 const wait=new Promise(resolve=>{release=resolve});
 await page.route('**/api/coupons/public',async route=>{
  requests++;started();await wait;
  const offer={title:'Test savings',minimumSubtotal:1000,discountType:'percent',discountValue:10};
  const offers=Array.from({length:9},(_,i)=>({...offer,code:'TEST'+i,productId:product.id}));
  offers.push({...offer,code:'OTHER',productId:soldOutProduct.id});
  await route.fulfill({json:{offers}});
 });
 try{
  await page.goto(url+'?product='+product.id,{waitUntil:'domcontentloaded'});
  await requested;
  const box=page.locator('#midnightOffers');
  await box.locator('.mn-placeholder').waitFor({timeout:2500});
  assert.equal(await box.getAttribute('aria-busy'),'true');
  const pendingHeight=(await box.boundingBox()).height;
  assert.equal(await box.locator('button.mn-ticket').count(),0,'Do not render an unverified coupon');
  release();
  await box.locator('button.mn-ticket').first().waitFor();
  assert.ok(Math.abs((await box.boundingBox()).height-pendingHeight)<=2,'Pending coupons must reserve the same vertical space: '+pendingHeight+' vs '+(await box.boundingBox()).height);
  assert.equal(await box.locator('button.mn-ticket').count(),9);
  const rail=box.locator('.mn-track');
  const prev=box.getByRole('button',{name:'Previous offers'}),next=box.getByRole('button',{name:'Next offers'});
  assert.equal(await prev.getAttribute('aria-disabled'),'true');
  await next.click();
  await page.waitForFunction(()=>document.querySelector('#mnOfferTrack').scrollLeft>5);
  await prev.click();
  await page.waitForFunction(()=>document.querySelector('#mnOfferTrack').scrollLeft<2);
  await page.locator('#productModal [data-close=productModal]').click();
  await page.locator('#products .product-card-clickable').filter({hasText:soldOutProduct.name}).locator('.product-open').press('Enter');
  assert.equal(await box.locator('button.mn-ticket').count(),1);
  assert.equal(await box.locator('button.mn-ticket b').textContent(),'OTHER');
  // The existing offer layout synchronizes overflow controls in a rendering frame.
  await next.waitFor({state:'hidden',timeout:3000});
  await page.waitForFunction(()=>document.querySelector('#mnOfferTrack').scrollLeft===0,undefined,{timeout:3000});
  assert.equal(await next.isVisible(),false);
  assert.equal(await rail.evaluate(el=>el.scrollLeft),0);
  assert.equal(requests,1,'Reuse the prefetched list across product opens');
  assert.deepEqual(errors,[]);
  console.log('PASS stable coupon slot, native rail arrows and product scoping at '+width+'px');
 }finally{release();await ctx.close();}
}

(async()=>{
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const url="http://127.0.0.1:"+server.address().port+"/";
 let browser;
 try{
   browser=await chromium.launch({headless:true,args:["--no-sandbox"],...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
   for(const width of [390,1366])await auditJourney(browser,url,width);
   for(const width of [320,390,1366])await productOfferTiming(browser,url,width);
   for(const width of [390,1366])await phaseFiveCheck(browser,url,width);
   for(const width of [390,1366])await phaseSixCheck(browser,url,width);
   for(const width of [390,1366])await phaseSevenCheck(browser,url,width);
   for(const width of [360,1366])await phaseEightCheck(browser,width);
   await phaseOneCheck(browser,url,390);
   const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,
      geolocation:{latitude:25.3176,longitude:82.9739},permissions:["geolocation"],reducedMotion:"reduce"});
   const page=await context.newPage(),errors=[];
   page.on("pageerror",err=>errors.push(err.message));
   await page.addInitScript(()=>sessionStorage.setItem("aerlon-puzzle-entry-v1","1"));
   await openCheckout(page,url);
   assert.equal(await page.locator("#checkout .checkout-box").isVisible(),true);
   await checkSequence(page);
   await checkCheckoutAboveHeader(page);
   await checkAddressControls(page);
   const initialAction=await page.locator("#checkoutNext").evaluate(el=>{
     const r=el.getBoundingClientRect();
     return {top:r.top,bottom:r.bottom,viewport:innerHeight,position:getComputedStyle(el.closest('.checkout-action')).position};
   });
   assert.equal(initialAction.position,'static',"Mobile actions should remain docked outside the scrollable form");
   assert.ok(initialAction.top>=-1 && initialAction.bottom<=initialAction.viewport+2,"Place Order must fit above mobile browser controls: "+JSON.stringify(initialAction));
   assert.equal(await page.locator("#checkoutBack").isVisible(),true);
   // Each device receives a fresh viewport: resizing one mobile emulation
   // retains its original device screen width and yields misleading 100vw geometry.
   for(const width of [320,360,430,768]){
     const device=await browser.newContext({viewport:{width,height:760},isMobile:true,hasTouch:true,reducedMotion:"reduce"});
     const mobile=await device.newPage();
     await mobile.addInitScript(()=>sessionStorage.setItem("aerlon-puzzle-entry-v1","1"));
     await openCheckout(mobile,url);
     await checkSequence(mobile);
     await checkCheckoutAboveHeader(mobile);
     await checkAddressControls(mobile);
     const buttonBox=await mobile.locator('#checkoutNext').boundingBox();
     const backBox=await mobile.locator('#checkoutBack').boundingBox();
     assert.ok(buttonBox&&buttonBox.y>=-1&&buttonBox.y+buttonBox.height<=762,
       'Place Order must be on-screen at '+width+'px');
     assert.ok(backBox&&backBox.y>=-1&&backBox.y+backBox.height<=762,
       'Back to Shopping must be on-screen at '+width+'px');
     await fill(mobile);
     if(width===360)await keyboardHeightTransition(mobile);else await toPayment(mobile);
     await device.close();
   }
   await page.locator("#checkoutBack").click();
   await page.locator("#checkoutContinueShopping").click();
   assert.equal(await page.locator("#checkout").isVisible(),false,"Back to Shopping must exit checkout");
   await page.locator("#bagBtn").click();
   await page.locator("#checkoutBtn").click();
   assert.equal(await page.locator("#checkout .checkout-box").isVisible(),true,"Return to shopping must preserve cart for reopening checkout");
   await page.locator('[data-checkout-quantity][data-delta="1"]').first().click();
   assert.equal((await page.locator(".checkout-quantity-value").first().innerText()).trim(),"2");
   assert.ok((await page.locator("#checkoutGrandTotal").innerText()).includes("2,000"));
   await page.locator('[data-checkout-quantity][data-delta="-1"]').first().click();
   assert.equal((await page.locator(".checkout-quantity-value").first().innerText()).trim(),"1");
   await page.evaluate(()=>{add('qa-shirt','Black','M');renderCheckoutItems();updateCheckoutSummary();});
   assert.equal(await page.locator('#checkout .checkout-line-item').count(),1,"Same product, size and colour must consolidate into one summary row");
   assert.equal((await page.locator('.checkout-quantity-value').first().innerText()).trim(),'2',"Adding same variant again must show quantity 2");
   assert.equal((await page.locator('#checkoutItemCount').innerText()).trim(),'2 items');
   assert.ok((await page.locator('#checkoutGrandTotal').innerText()).includes('2,000'));
   await page.locator('[data-checkout-quantity][data-delta="-1"]').first().click();
   assert.equal((await page.locator('.checkout-quantity-value').first().innerText()).trim(),'1');
   await toAddress(page);
   assert.equal(await page.locator('#checkout .checkout-address-heading').isVisible(),true);
   assert.equal(await page.locator('#checkoutAddAddress').isVisible(),true);
   await page.locator("#checkoutNext").click();
   await page.locator("#checkoutError").waitFor({state:"visible"});
   assert.match(await page.locator("#checkoutError").innerText(),/address|delivery/i);
   await page.locator("#checkoutSaveAddress").click();
   assert.match(await page.locator("#checkoutAddressSaveMessage").innerText(),/sign in/i);
   const postal=page.locator('#pin');
   const delayed=page.waitForRequest(req=>req.url().endsWith('/api/checkout/address/pin'));
   let release;
   const gate=new Promise(resolve=>{release=resolve});
   await page.route('**/api/checkout/address/pin',async route=>{
     await gate;
     await route.fulfill({json:{city:'Old area',state:'Old state'}});
   },{times:1});
   await postal.fill('273001');
   await delayed;
   await postal.fill('27300');
   const completed=page.waitForResponse(res=>res.url().endsWith('/api/checkout/address/pin'));
   release();
   await (await completed).finished();
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
   assert.equal(await page.locator('#city').inputValue(),'');
   assert.doesNotMatch(await page.locator('#addressMessage').innerText(),/verified|checking/i);
   await postal.fill("221001");
   await page.locator('#addressMessage[data-state="success"]').waitFor({timeout:5000});
   assert.equal(await page.locator('#city').inputValue(),'Varanasi');
   await page.locator('#state').fill('Manual state');
   await postal.fill("22100");
   assert.equal(await page.locator('#addressMessage').getAttribute('data-state'),'');
   assert.doesNotMatch(await page.locator('#addressMessage').innerText(),/verified/i);
   assert.equal(await page.locator('#city').inputValue(),'');
   assert.equal(await page.locator('#state').inputValue(),'Manual state');
   await postal.fill('');
   assert.equal(await page.locator('#addressMessage').textContent(),'');
   await page.locator("#locateAddress").click();
   await page.locator('#addressMessage[data-state="success"]').waitFor({timeout:18000});
   assert.match(await page.locator("#addressMessage").innerText(),/fetched successfully/i);
   await fill(page);
   await toPayment(page);
   await page.locator("#applyCouponBtn").click();
   assert.match(await page.locator("#couponMessage").innerText(),/enter a coupon code/i);
   await page.locator('#mnChoose').click();
   await page.locator('#checkoutOffers button').first().click();
   assert.equal(await page.locator('#couponInput').inputValue(),'SAVE10');
   assert.match(await page.locator('#checkoutDockTotal').innerText(),/1,079/);
   await page.locator("#applyCouponBtn").click();
   await page.waitForFunction(()=>document.querySelector("#checkoutGrandTotal").textContent.includes("979"));
   assert.equal(await page.locator("#couponInput").isVisible(),true);
   await page.locator("#removeCoupon").click();
   assert.match(await page.locator("#couponMessage").innerText(),/coupon removed/i);
   assert.ok((await page.locator("#checkoutDockTotal").innerText()).includes("1,079"));
   await page.locator("#couponInput").fill("SAVE10");
   await page.locator("#couponInput").press("Enter");
   await page.waitForFunction(()=>document.querySelector("#checkoutGrandTotal").textContent.includes("979"));
   await page.locator("#checkoutEditAddress").click();
   assert.equal(await page.locator("#address").inputValue(),"Station Road");
   await toPayment(page);
   assert.ok((await page.locator("#checkoutDockTotal").innerText()).includes("979"),"Coupon is preserved across stage changes");
   await page.locator("#placeOrder").click();
   await page.locator("#orderSuccessModal.show").waitFor({timeout:10000});
   assert.equal(await page.locator("#orderSuccessTitle").textContent(),"Thank you, Aarav.");
   assert.match(await page.locator("#successReceiptTotal").innerText(),/979/);
   assert.match(await page.locator("#successReceiptPayment").innerText(),/due on delivery/i);
   assert.match(await page.locator("#successReceiptItems").innerText(),/Test Shirt/);
   for(const selector of ['#successReceiptPayment','#successReceiptDestination','#successReceiptItems strong','#successReceiptItems li>span','#successReceiptTotal']){
     const contrast=await page.locator(selector).first().evaluate(el=>{
       const lum=v=>v.match(/\d+(?:\.\d+)?/g).slice(0,3).map(Number).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],0);
       const a=lum(getComputedStyle(el).color),b=lum(getComputedStyle(el.closest('.success-receipt')).backgroundColor);
       return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
     });
     assert.ok(contrast>=4.5,'Confirmation text contrast: '+selector+' '+contrast);
   }
   await page.evaluate(()=>Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async text=>{window.copiedOrder=text;}}}));
   await page.locator('#copyOrderRef').click();
   assert.equal(await page.evaluate(()=>window.copiedOrder),"TEST-1");
   await page.locator("#successTrackBtn").click();
   await page.waitForURL("**/track-order.html");
   assert.equal(await page.locator("[name=orderId]").inputValue(),"TEST-1");
   await page.goto(url);
   await page.locator("#menuBtn").click();
   await page.locator("#trackMenuBtn").click();
   await page.waitForURL("**/track-order.html");
   assert.equal(data.orders.length,1);
   assert.equal(data.orders[0].expectedTotal,979);
   assert.equal(data.orders[0].couponCode,'SAVE10');
   assert.equal(data.orders[0].items[0].size,"M");
   assert.equal(data.orders[0].customer.postalCode,"221001");
   console.log("PASS browser/mobile: explicit size choice, invalid-address warning, geolocation success and real COD submit path");

   await openCheckout(page,url);
   await toAddress(page);
   await fill(page);
   await toPayment(page);
   await page.locator('[data-payment="GIFT"]').click();
   await page.locator("#checkoutGiftDetails").waitFor({state:"visible"});
   await page.locator("#checkoutGiftCode").fill(giftCode);
   await page.locator("#checkoutCheckGift").click();
   await page.waitForFunction(()=>document.querySelector("#checkoutGiftMessage").textContent.includes("covers the total"));
   await page.locator("#placeOrder").click();
   await page.locator("#orderSuccessModal.show").waitFor({timeout:10000});
   assert.match(await page.locator("#successReceiptPayment").innerText(),/Gift card · Paid/);
   assert.equal(data.gifts.length,1);
   assert.equal(data.gifts[0].giftCode,giftCode);
   assert.equal(data.gifts[0].items[0].size,"M");
   console.log("PASS browser/mobile: Gift Code validation, payment selection and checkout submit path");

   data.signedIn=true;
   await openCheckout(page,url);
   await toAddress(page);
   await page.locator("#checkoutAddressSaveMessage").getByText(/account|address/i).waitFor({timeout:8000}).catch(()=>{});
   await fill(page);
   await page.locator("#checkoutSaveAddress").click();
   await page.waitForFunction(()=>document.querySelectorAll("#checkoutSavedAddresses .checkout-saved-address").length>0);
   assert.equal(data.addresses.length,1);
   await page.locator("#checkoutAddAddress").click();
   assert.equal(await page.locator("#checkoutAddressFields").isVisible(),true);
   assert.equal(await page.locator("#house").inputValue(),"");
   await page.locator('[data-address-type="Work"]').click();
   assert.equal(await page.locator("#addressType").inputValue(),"Work");
   assert.equal(await page.locator('[data-address-type="Work"]').getAttribute('aria-pressed'),'true');
   console.log("PASS browser/mobile: save account address and add-new-address selection");

   const desktop=await browser.newContext({viewport:{width:1366,height:820},reducedMotion:"reduce"});
   const dp=await desktop.newPage();
   await dp.addInitScript(()=>sessionStorage.setItem("aerlon-puzzle-entry-v1","1"));
   await openCheckout(dp,url);
   await checkSequence(dp);
   await checkCheckoutAboveHeader(dp);
   await checkAddressControls(dp);
   await dp.evaluate(()=>document.body.classList.add("dark"));
   await checkAddressControls(dp);
   await fill(dp);
   await toPayment(dp);
   assert.equal(await dp.locator("#placeOrder").isVisible(),true);
   assert.equal(await dp.locator("#checkoutBack").isVisible(),true);
   assert.equal(await dp.locator('[data-checkout-quantity][data-delta="1"]').count(),1);
   assert.equal(await dp.locator("[data-payment]").count(),2);
   assert.ok(await dp.locator(".payment-icon-cod svg").isVisible());
   assert.ok(await dp.locator(".payment-icon-gift svg").isVisible());
   await dp.locator('[data-checkout-stage="1"]').click();
   assert.equal(await dp.locator("#checkoutContinueShopping").isVisible(),true);
   assert.equal(await dp.locator("#placeOrder").isHidden(),true);
   console.log("PASS browser/desktop: guarded three stages, genuine payment icons, accessible action dock");
   assert.deepEqual(errors,[],"Unexpected browser runtime errors");
   await dp.goto(url);
   await dp.locator('[data-footer-action="track"]').click();
   await dp.waitForURL("**/track-order.html");
   assert.equal(await dp.locator("#ac-launch,#aerlon-concierge").count(),0);
   const popupContext=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
   const pp=await popupContext.newPage();
   await pp.addInitScript(()=>{
     sessionStorage.setItem("aerlon-puzzle-entry-v1","1");
     Object.defineProperty(navigator,'share',{configurable:true,value:async data=>{window.__sharedProduct=data;}});
   });
   await pp.goto(url);
   await pp.evaluate(()=>{window.__originalDocument=document;});
   await pp.locator("#products .product-card-clickable").first().click();
   assert.equal(pp.url(),url+"?product=qa-shirt","Opening a product must update the shareable URL");
   assert.ok(await pp.evaluate(()=>window.__originalDocument===document),"The popup must preserve the storefront document");
   assert.ok(await pp.locator("#productModal").isVisible());
   await pp.locator('#shareProductBtn').click();
   await pp.waitForFunction(()=>window.__sharedProduct?.url.includes('product=qa-shirt'));
   await pp.locator('#detailWish').click();
   await pp.waitForURL('**/wishlist.html');
   assert.ok(await pp.evaluate(()=>JSON.parse(localStorage.getItem('aerlon_wishlist_v1')).includes('qa-shirt')));
   await popupContext.close();
   console.log('PASS product popup share and wishlist persistence');
   const drawer = await browser.newPage({reducedMotion:"reduce"});
   drawer.setDefaultTimeout(5000);
   await drawer.addInitScript(()=>sessionStorage.setItem("aerlon-puzzle-entry-v1","1"));
   await drawer.goto(url);
   for (const [width,height] of [[320,568],[360,740],[390,844],[1440,900]]) {
     await drawer.setViewportSize({width,height});
     await drawer.click("#menuBtn");
     const panel=drawer.locator("#settingsModal .menu-box");
     const scroll=panel.locator(".veil-scroll");
     assert.equal(await panel.evaluate(el=>getComputedStyle(el).backdropFilter||"none"),"none",
       "The smoked Veil should not request a live blur layer");
     const backdrop=await drawer.locator("#settingsModal").evaluate(el=>getComputedStyle(el).backdropFilter||"none");
     assert.equal(backdrop,"none");

     const rect=await panel.boundingBox();
     assert.ok(rect.x>=0 && rect.x+rect.width<=width+1 && rect.y+rect.height<=height+1,JSON.stringify(rect));
     assert.ok(await scroll.evaluate(e=>e.scrollWidth<=e.clientWidth+1 && e.scrollTop===0));
     await panel.locator("summary").click();
     assert.equal(await panel.locator("details[open] a").count(),4);
     for (const mode of ["dark","light"]) {
       await panel.locator('[data-mode="'+mode+'"]').click();
       assert.equal(await drawer.evaluate(()=>document.body.classList.contains("dark")),mode==="dark");
       const tones=await panel.locator("svg path,summary span,#themeSymbol,[data-close]").evaluateAll(nodes=>
         nodes.map(node=>getComputedStyle(node)[node.matches("path")?"stroke":"color"]));
       assert.ok(tones.length>=12 && tones.every(tone=>tone==="rgb(255, 244, 222)"),JSON.stringify(tones));
     }
     await drawer.keyboard.press("Escape");
     assert.ok(await panel.isHidden());
     await drawer.click("#menuBtn");
     assert.equal(await scroll.evaluate(e=>e.scrollTop),0);
     await panel.locator("[data-close]").click();
     console.log("PASS Obsidian Veil menu, collections, theme and reset",width,height);
   }
   await drawer.close();
   await desktop.close();await context.close();
   console.log("4/4 AERLON checkout Chromium browser smoke scenarios passed.");
 }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error("Checkout browser QA failed:",e.stack||e);process.exitCode=1;});
