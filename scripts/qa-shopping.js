'use strict';
// Intercept all requests. No shopper data or checkout submissions.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'../public');
const shirt={
 id:'qa-shirt',name:'AERLON Midnight Monochrome Printed Drop Shoulder Full Sleeve Shirt',category:'Shirts',fit:'Relaxed fit',active:true,price:1000,stock:20,
 colors:['Black'],sizesByColor:{Black:['M','L','XL','S','XXL']},
 image:'/shirt.svg',images:['/shirt.svg','/back.svg','/left.svg','/right.svg','/collar.svg','/cuff.svg'],
 inventoryVariants:['S','M','L','XL','XXL'].map(size=>({color:'Black',size,quantity:size==='XL'?0:3}))
};
(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
 try{
 for(const [width,height] of [[390,844],[320,568],[360,800],[430,932],[1366,850]]){
  const page=await b.newPage({viewport:{width,height},reducedMotion:'reduce',isMobile:width<600,hasTouch:width<600});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(4500);
  await page.addInitScript(dark=>{if(dark)localStorage.setItem('aerlon_theme_v1','"dark"')},width===360||width===430);
  let release;
  const hold=new Promise(resolve=>{release=resolve});
  await page.route('**/*',async r=>{
   const url=new URL(r.request().url());
   if(url.origin!=='https://shop.test')return r.abort();
   if(url.pathname.startsWith('/api/')){
    if(url.pathname==='/api/products')await hold;
    const json=url.pathname==='/api/products'?{products:[shirt]}:url.pathname==='/api/storefront/header'?{header:{announcement:'Shipping included | New styles | Shop shirts | Explore now'}}:{reviews:[],authenticated:false,items:[]};
    return r.fulfill({json});
   }
   if(url.pathname.endsWith('.svg')||url.pathname.startsWith('/storefront-images/'))return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600"><rect width="400" height="600" fill="#b5ab99"/></svg>'});
   const name=url.pathname==='/'?'index.html':url.pathname.slice(1);
   const file=['','assets/js','assets/css'].map(p=>path.resolve(root,p,name)).find(f=>f.startsWith(root+path.sep)&&fs.existsSync(f)&&fs.statSync(f).isFile());
   return file?r.fulfill({path:file}):r.fulfill({status:404});
  });
  const loc=s=>page.locator(s),click=s=>loc(s).click();
  const shot=async n=>{if(process.env.SHOP_SHOTS)await page.screenshot({path:path.join(process.env.SHOP_SHOTS,n+width+'.png')})};
  await page.route('**/collar.svg',r=>r.fulfill({status:404,body:'unavailable'}));
  await page.goto('https://shop.test/',{waitUntil:'domcontentloaded'});
  await loc('.collection-pending').waitFor();
  release();
  await page.waitForSelector('#products .product-open');
  assert.equal(await loc('#announcementStrip .announce-item:visible').count(),1);
  assert.equal(await loc('#mobileSearchBtn:visible').count(),0);
  assert.ok(await loc('#aerlonHeaderSearchInput').isVisible());
  await shot('home');
  await click('#bagBtn');
  assert.ok(await loc('#checkoutBtn').isHidden());
  await page.keyboard.press('Escape');
  await loc('#products .rack-feature .pic img').scrollIntoViewIfNeeded();
  const cdp=await page.context().newCDPSession(page);
  async function swipe(selector,dir=1,dy=0){
    const node=loc(selector).first();
    await node.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    const box=await node.boundingBox();
    const x=box.x+box.width*(dir>0?.24:.76),y=Math.min(height-70,Math.max(100,box.y+box.height*.5));
    const send=(type,x,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y}]});
    await send('touchStart',x,y);
    for(let i=1;i<=4;i++)await send('touchMove',x+dir*box.width*.12*i,y+dy*i/4);
    await send('touchEnd');
  }
  const photo='#products .rack-feature .pic img';
  // A selected frame is committed only once the image has decoded.
  const frame=async (sel,expected)=>{
    await page.waitForFunction(([selector,src])=>{
      const image=document.querySelector(selector);
      return image?.getAttribute('src')===src && image.complete && image.naturalWidth>0;
    },[sel,expected],{timeout:2500});
    assert.equal(await loc(sel).first().getAttribute('src'),expected);
  };
  if(width<600){
    await swipe(photo);
    await page.waitForFunction(sel=>document.querySelector(sel).src.endsWith('cuff.svg'),photo,{timeout:1500});
    assert.ok(await loc('#productModal').isHidden());
    await swipe(photo,-1);
    await page.waitForFunction(sel=>document.querySelector(sel).src.endsWith('shirt.svg'),photo);
  }
  if(width===390){
    await swipe(photo,-1);
    await frame(photo,'/back.svg');
    await click(photo);
    await frame('#detailImage','/back.svg');
    await page.keyboard.press('Escape');
    await swipe(photo);
    await frame(photo,'/shirt.svg');
  }
  await shot('pick');
  await click('#products .rack-feature .pic img');
  await frame('#detailImage','/shirt.svg');
  await shot('product');
  const dims=await page.evaluate(()=>[document.querySelector('#detailBuyNow').getBoundingClientRect().bottom,innerHeight,document.querySelector('.productbox').getBoundingClientRect().bottom,document.documentElement.scrollWidth]);
  // Portrait images stay uncropped. On small screens scroll to the buying controls.
  if(width<=700)assert.ok(await loc('#detailImage').evaluate(img=>img.clientHeight>=Math.min(innerWidth,innerHeight*.42)-2));
  assert.equal(await loc('#detailThumbs button').count(),6);
  if(width<600){
    await swipe('#detailImage');
    await frame('#detailImage','/cuff.svg');
    assert.ok(await loc('#imageZoomOverlay').isHidden());
    await swipe('#detailImage',-1);
    await frame('#detailImage','/shirt.svg');
    await swipe('#detailImage',-1);
    await swipe('#detailImage',-1);
    await frame('#detailImage','/left.svg');
    assert.equal(await loc('#detailImageCounter').innerText(),'3 / 6');
    await swipe('#detailImage',0.05,100);
    await frame('#detailImage','/left.svg');
    await click('#detailThumbs button:first-child');
  }else{
    const hero=await loc('#detailImage').boundingBox();
    await page.mouse.move(hero.x+70,hero.y+110);
    await page.mouse.down();
    await page.mouse.move(hero.x+190,hero.y+110,{steps:6});
    await page.mouse.up();
    await frame('#detailImage','/cuff.svg');
    assert.ok(await loc('#imageZoomOverlay').isHidden());
  }
  await click('#detailThumbs button:nth-child(6)');
  await frame('#detailImage','/cuff.svg');
  assert.equal(await loc('#detailImageCounter').innerText(),'6 / 6');
  await loc('.detailhero').press('ArrowRight');
  await frame('#detailImage','/shirt.svg');
  assert.equal(await loc('#detailImageCounter').innerText(),'1 / 6');
  await loc('.detailhero').press('Enter');
  await loc('#imageZoomOverlay').waitFor();
  if(width<600){
    await swipe('#zoomedProductImage');
    await frame('#zoomedProductImage','https://shop.test/cuff.svg');
    await frame('#detailImage','/cuff.svg');
    await swipe('#zoomedProductImage',-1);
    await frame('#detailImage','/shirt.svg');
  }
  await page.keyboard.press('Escape');
  assert.ok(await loc('#imageZoomOverlay').isHidden());
  assert.ok(await loc('.detailhero').evaluate(el=>el===document.activeElement));
  await click('#detailImage');
  await click('#zoomCloseBtn');
  assert.ok(await loc('#productModal').isVisible());
  assert.ok(dims[3]<=width);
  assert.ok(await loc('#detailBuyNow').isEnabled());
  await loc('#detailBuyNow').click({trial:true});
  await click('#sizeGuideToggle');
  assert.equal(await loc('#sizeGuideToggle').getAttribute('aria-expanded'),'true');
  await click('#sizeGuideToggle');
  await click('#detailSizeOptions button:text-is("M")');
  const previousPhoto=await loc('#detailImage').getAttribute('src');
  await click('#detailThumbs button:nth-child(5)');
  await loc('#productModal .photo-retry:visible').waitFor();
  await frame('#detailImage',previousPhoto);
  assert.match(await loc('#detailImageCounter').innerText(),/Photo 5 unavailable/);
  await click('#detailThumbs button:nth-child(6)');
  await frame('#detailImage','/cuff.svg');
  assert.equal(await loc('#detailImageCounter').innerText(),'6 / 6');
  await shot('actions');
  assert.ok(await loc('#detailSizeOptions').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert.ok(await loc('#productModal .modalhead [data-close]').evaluate(el=>el.getBoundingClientRect().top>=el.closest('.productbox').getBoundingClientRect().top));
  await click('#detailAdd');
  await loc('#drawer.show').waitFor();
  await shot('bag');
  assert.ok(await page.evaluate(()=>{
    const t=document.getElementById('toast').getBoundingClientRect();
    const button=document.getElementById('checkoutBtn').getBoundingClientRect();
    return t.bottom<=button.top;
  }));
  if(width===320){
   await page.addStyleTag({content:'#drawer *{font-size:110%!important} #drawer .cart-footer-actions button{font-size:15px!important}'});
   await loc('#checkoutBtn').click({trial:true});
  }
  assert.ok(await loc('#drawer').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await click('[data-bag-action=plus]');
  assert.match(await loc('#subtotal').innerText(),/2,000/);
  await click('[data-bag-action=plus]');
  assert.ok(await loc('[data-bag-action=plus]').isDisabled());
  await click('[data-bag-action=minus]');
  await click('#drawer .remove');
  assert.ok(await loc('#drawer .bag-empty').isVisible());
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'bagBtn');
  await click('#products .product-open');
  await click('[data-close="productModal"]');
  assert.equal(await loc('#products .product-open').evaluate(el=>getComputedStyle(el).outlineStyle),'none');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  assert.ok(await loc('#products .product-open').evaluate(el=>el===document.activeElement && getComputedStyle(el).outlineStyle==='solid'));
  await page.emulateMedia({reducedMotion:'no-preference'});
  assert.ok(await loc('#announcementStrip .announce-item:visible').count()>1);
  // Returning to the catalogue must not dismiss the newly opened bag on /index.html.
  const catalogue='https://shop.test/index.html?q=Shirt#shop';
  await page.goto(catalogue);
  await click('#products .product-open');
  await click('#detailSizeOptions button:text-is("M")');
  await click('#detailAdd');
  await page.waitForURL(catalogue);
  await loc('#drawer.show:not([inert])').waitFor();
  await click('#checkoutBtn');
  await loc('#checkout.show #checkoutNext').waitFor();
  assert.equal(await loc('#checkoutNext').innerText(),'Continue to address');
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS shop',width);
 }
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
