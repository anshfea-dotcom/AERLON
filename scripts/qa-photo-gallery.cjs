// Run with Playwright and Chromium. Every request is served from this checkout or a fixture.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const sharp=require('sharp');
const origin='https://aerlon.test';
const keys=['a','b','c','d','e','f'].map(n=>n.repeat(24));
const photos=keys.map(k=>'https://i.ibb.co/t/'+k+'.png');
const shirt={id:'shirt',name:'Sage Green Classic Shirt',category:'Shirts',image:photos[0],images:photos,
  photoAssets:Object.fromEntries(photos.map((url,n)=>[url,keys[n]])),colors:['Sage Green'],price:1199,salePrice:799,
  inventoryVariants:[{size:'M',color:'Sage Green',quantity:8},{size:'L',color:'Sage Green',quantity:0}]};
const hoodie={...shirt,id:'hoodie',name:'Midnight Hoodie',category:'Hoodies',image:photos[4],images:[photos[4]],salePrice:999,
  colors:['Navy'],inventoryVariants:[{size:'L',color:'Navy',quantity:5}]};
const fallback={...shirt,id:'empty',name:'No Photo',image:'',images:[],photoAssets:{},stock:0,inventoryVariants:[]};
const products=[shirt,hoodie,fallback];
// New uploads are visible in the catalogue before the next derivative refresh.
const freshPhotos=[...photos.slice(0,4),'/product-media/'+('1'.repeat(64))+'.webp'];
const fresh={...shirt,id:'new-upload',name:'Newly Uploaded Hoodie',category:'Hoodies',image:freshPhotos[0],images:freshPhotos,photoAssets:{}};
const asset=(n,width=1280)=>'/assets/images/catalogue/'+keys[n]+'-'+width+'.webp';
const mocks={'/api/products':{products},'/api/auth/me':{authenticated:false},'/api/coupons/public':{offers:[]},
  '/api/storefront/weekly-pick':{productIds:[]},'/api/coupons/validate':{ok:true,code:'AER10',subtotal:3196,discount:319.6},
  '/api/products/shirt/reviews':{reviews:[],summary:{count:0}},'/api/checkout/address/pin':{city:'Gorakhpur',state:'Uttar Pradesh'}};

async function test(browser,width,bytes){
  const mobile=width<720;
  const context=await browser.newContext({viewport:{width,height:mobile?844:900},isMobile:mobile,hasTouch:mobile,reducedMotion:'reduce'});
  const page=await context.newPage();
  page.setDefaultTimeout(5000);
  const exceptions=[],orders=[],requests=[];
  let fail=true,unblock;
  const waiting=new Promise(resolve=>{unblock=resolve});
  page.on('pageerror',e=>exceptions.push(e.message));
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url()),name=url.pathname;
    requests.push(name);
    const send=async options=>route.fulfill(options).catch(()=>{});
    if(name.startsWith('/api/orders'))orders.push(name);
    if(name.startsWith('/api/'))return send({json:mocks[name]||{}});
    if(name==='/assets/images/catalogue/late.webp'){
      await new Promise(done=>setTimeout(done,3900));
      return send({body:bytes[0],contentType:'image/webp'});
    }
    if(name==='/missing-original.png')return send({status:404,body:''});
    if(name===asset(1))await waiting;
    if(fail && (name===asset(3)||url.href===photos[3]))return send({status:404,body:''});
    if(name===asset(5) || name===asset(2,160))return send({status:404,body:''});
    if(name===freshPhotos[4])return send({body:bytes[4],contentType:'image/webp'});
    const n=keys.findIndex(k=>name.includes(k));
    if(n>=0||name.startsWith('/storefront-images/'))return send({body:bytes[Math.max(n,0)],contentType:'image/webp'});
    if(url.origin!==origin)return route.abort();
    let local=name==='/'?'/index.html':name;
    if(/^\/[\w-]+\.(js|css)$/.test(local))local='/assets/'+local.split('.').pop()+local;
    const file=path.resolve('public','.'+local);
    if(!file.startsWith(path.resolve('public')+path.sep)||!fs.existsSync(file))return send({status:404,body:''});
    return send({path:file});
  });
  const imageIs=async n=>{
    await page.waitForFunction(n=>{
      const img=document.getElementById('detailImage');
      return img?.complete && img.naturalWidth===n+180 && img.closest('.detailhero').dataset.imageIndex===String(n);
    },n);
    assert.equal(await page.locator('#detailImageCounter').innerText(),(n+1)+' / 6');
  };
  const click=async selector=>page.locator(selector).click();
  const dot=n=>click('#detailThumbs button:nth-child('+n+')');
  try{
    await page.goto(origin+'/');
    await page.waitForSelector('#products .rack-feature');
    await click('#toggleRefine');
    await page.selectOption('#filterSize','L');
    await page.selectOption('#filterColour','Sage Green');
    assert.equal(await page.locator('#products .card').count(),0);
    await page.selectOption('#filterColour','Navy');
    assert.equal(await page.locator('#products .card').count(),1);
    await page.selectOption('#filterPrice','800');
    assert.equal(await page.locator('#products .card').count(),0);
    await click('#resetRefine');
    await click('#showRefined');
    await page.fill('#aerlonHeaderSearchInput','sage green');
    await page.press('#aerlonHeaderSearchInput','Enter');
    await page.waitForFunction(()=>document.querySelector('#products .card')?.getBoundingClientRect().top<innerHeight*0.6);
    const top=(await page.locator('#shop .tools').boundingBox()).y;
    assert(top>=0 && top<190,'toolbar behind sticky header or too low: '+top);
    assert.equal(await page.locator('#products .card').count(),1);
    assert.equal(await page.locator('#shop .collection-boxes').isVisible(),false);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    if(process.env.AERLON_QA_SHOTS)await page.screenshot({path:'/tmp/aerlon-search-'+width+'.png'});
    await click('#products .product-open');
    await imageIs(0);
    await dot(2);
    assert.equal(await page.locator('#detailImageCounter').innerText(),'1 / 6');
    assert.equal(await page.locator('#detailImage').evaluate(i=>i.naturalWidth),180);
    await dot(3);unblock();
    await imageIs(2);
    await dot(4);
    await page.waitForSelector('#productModal .photo-retry:visible');
    assert.equal(await page.locator('#detailImage').evaluate(i=>i.naturalWidth),182);
    if(process.env.AERLON_QA_SHOTS)await page.screenshot({path:'/tmp/aerlon-retry-'+width+'.png'});
    fail=false;
    await click('#productModal .photo-retry');
    await imageIs(3);
    await page.press('.detailhero','ArrowRight');
    await imageIs(4);
    await click('#detailImage');
    await page.waitForSelector('#imageZoomOverlay:not([hidden])');
    await click('#zoomBackBtn');
    assert.equal(await page.locator('#detailThumbs img').count(),6);
    assert.ok((await page.locator('#detailThumbs img').first().getAttribute('src')).endsWith('-160.webp'));
    await dot(6);await imageIs(5);
    assert.equal(await page.locator('#detailImage').getAttribute('src'),photos[5]);
    await page.press('.detailhero','ArrowRight');
    await imageIs(0);
    const rect=await page.locator('.detailhero').boundingBox();
    await page.mouse.move(rect.x+60,rect.y+100);
    await page.mouse.down();await page.mouse.move(rect.x+152,rect.y+100,{steps:6});await page.mouse.up();
    await imageIs(5);
    assert(await page.locator('#imageZoomOverlay').isHidden());
    await dot(1);await imageIs(0);
    await click('#detailSizeOptions button[aria-label="M"]');
    await click('#detailAdd');
    await page.waitForSelector('#drawer.show .cartrow img:visible');
    for(let i=0;i<3;i++)await click('#drawer .qty button:last-child');
    await click('#checkoutBtn');
    await page.waitForSelector('.checkout-line-item img:visible');
    assert((await page.locator('.checkout-line-item img').getAttribute('src')).endsWith('-160.webp'));
    await click('#checkoutNext');
    for(const [id,value] of Object.entries({name:'Store Test',phone:'9999999999',pin:'273001',city:'Gorakhpur',state:'Uttar Pradesh',house:'Test house',address:'Test road',email:'qa@example.com'}))await page.fill('#'+id,value);
    await click('#checkoutNext');
    await page.fill('#couponInput','AER10');
    await click('#applyCouponBtn');
    await page.waitForFunction(()=>document.querySelector('#checkoutDockTotal').textContent==='₹2,876.40');
    assert((await page.locator('#couponMessage').innerText()).includes('₹319.60'));
    assert.deepEqual(orders,[]);
    await page.goto(origin+'/?q=sage%20green#shop');
    await page.waitForSelector('#products .product-open');
    assert.equal(await page.locator('#products .card').count(),1);
    if (width===390) {
      // A slow WebP remains usable when its backup has already failed.
      const late='/assets/images/catalogue/late.webp';
      const src=await page.evaluate(async url=>{
        const candidate=await preparePhoto([url,'/missing-original.png'],'high').ready;
        return candidate?.getAttribute('src');
      },late);
      assert(requests.includes('/missing-original.png'));
      assert.equal(src,late);
      console.log('PASS delayed WebP survives unavailable original');
    }
    // A missing 160px derivative also falls back to its own exact original.
    await page.goto(origin+'/?product='+shirt.id,{waitUntil:'domcontentloaded',timeout:15000});
    await page.waitForFunction(src=>{
      const im=document.querySelector('#detailThumbs button:nth-child(3) img');
      return im?.complete && im.naturalWidth>0 && im.getAttribute('src')===src;
    },photos[2]);
    products.push(fresh);
    try {
      await page.goto(origin+'/?product='+fresh.id,{waitUntil:'domcontentloaded',timeout:15000});
      await page.waitForFunction(sources=>{
        const thumbs=[...document.querySelectorAll('#detailThumbs button img')];
        return thumbs.length===sources.length && thumbs.every((im,i)=>im.complete && im.naturalWidth>0 && im.getAttribute('src')===sources[i]);
      },freshPhotos);
      assert.equal(await page.locator('#detailThumbs button').count(),5);
      await dot(2);
      await page.waitForFunction(()=>document.querySelector('#detailImageCounter')?.textContent==='2 / 5');
      assert.equal(await page.locator('#detailImage').getAttribute('src'),freshPhotos[1]);
      console.log('PASS',width,'new upload previews without derivative map, old derivative fallback, second photo selection');
    } finally {products.pop();}
    assert.deepEqual(exceptions,[]);
    console.log('PASS',width,'filters, search, decode, rapid switch, retry, zoom, swipe, wrap, thumbnail, coupon, deep link');
  }catch(error){
    console.error('Browser errors',exceptions,'Last requests',requests.slice(-10));
    await page.screenshot({path:'/tmp/aerlon-qa-error.png'});
    throw error;
  }finally{unblock();await context.close()}
}

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true});
  try{
    const bytes=await Promise.all(keys.map((key,i)=>sharp({create:{width:180+i,height:230,channels:3,background:['#acc2a2','#2e374a','#b48263','#cc9285','#443c42','#875b54'][i]}}).webp().toBuffer()));
    for(const width of [390,1366,320])await test(browser,width,bytes);
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
