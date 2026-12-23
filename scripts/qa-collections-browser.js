'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright'),sharp=require('sharp');
const ROOT=path.resolve('public'),base='https://aerlon.test';
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.webp':'image/webp','.svg':'image/svg+xml','.ico':'image/x-icon'};
const products=['Shirts','Hoodies','Kurti','New Arrivals','Accessories'].map((category,i)=>({id:'qa-'+i,name:'Sample '+category,category,active:true,price:799,stock:5,audience:i===2?'Women':'Men',image:'/favicon.png',images:['/favicon.png'],inventoryVariants:[{color:'Black',size:'M',quantity:5}]}));
const cover='/product-media/'+('a'.repeat(64))+'.webp';
async function scenario(browser,width,coverBytes){
  const ctx=await browser.newContext({viewport:{width,height:844},isMobile:width<600,hasTouch:width<600,reducedMotion:'reduce'});
  let cards=null,uploads=0,writes=0;
  const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>sessionStorage.setItem('aerlon-puzzle-entry-v1','1'));
  await page.route('**/*',async route=>{
    const u=new URL(route.request().url()),p=u.pathname,method=route.request().method();
    if(u.origin!==base)return route.abort();
    const send=(opts)=>route.fulfill(opts).catch(()=>{});
    if(p==='/api/products')return send({json:{products,categories:products.map(p=>p.category),collections:cards===null?null:cards.filter(x=>x.enabled)}});
    if(p==='/api/admin/me')return send({json:{authenticated:true,isOwner:true,role:'owner',username:'qa',permissions:['orders.view','products.view','products.manage','analytics.view'],sessionRemainingMs:1800000}});
    if(p==='/api/admin/storefront/collections'){
      if(method==='PUT'){cards=route.request().postDataJSON().cards;writes++;return send({json:{ok:true,cards}});}
      return send({json:{cards}});
    }
    if(p==='/api/admin/product-media'&&method==='POST'){
      const bytes=route.request().postDataBuffer();
      const m=await sharp(bytes).metadata();assert.equal(m.format,'webp');assert.equal(m.width,1600);assert.equal(m.height,2000);uploads++;
      return send({status:201,json:{path:cover}});
    }
    if(p===cover)return send({body:coverBytes,contentType:'image/webp'});
    if(p.startsWith('/api/'))return send({json:{orders:[],products:[],categories:[],items:[],alerts:[],offers:[],authenticated:false}});
    if(p.startsWith('/storefront-images/'))return send({body:coverBytes,contentType:'image/webp'});
    let file=path.resolve(ROOT,'.'+(p==='/'?'/index.html':p));
    if(!file.startsWith(ROOT+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())file=['assets/js','assets/css','assets/images'].map(dir=>path.join(ROOT,dir,p.slice(1))).find(x=>fs.existsSync(x)&&fs.statSync(x).isFile());
    if(!file)return send({status:404,body:''});
    return send({path:file,contentType:types[path.extname(file)]||'application/octet-stream'});
  });
  try {
    await page.goto(base+'/',{waitUntil:'domcontentloaded'});
    const tiles=page.locator('.collection-boxes .collection-box');
    await tiles.first().waitFor();
    assert.deepEqual(await tiles.allTextContents(),['Shirts','Hoodies','Kurtis','New Arrivals']);
    assert.equal(await page.locator('.collection-boxes').count(),1);
    await page.goto(base+'/admin.html',{waitUntil:'domcontentloaded'});
    await page.locator('#app:not(.hidden)').waitFor({timeout:15000});
    if(width<=700)await page.locator('#workspaceMenu').click();
    await page.locator('#nav button[data-section="images"]').click();
    const rows=page.locator('.collection-editor-row');
    await rows.first().waitFor();
    assert.equal(await rows.count(),4);
    assert.equal(await rows.first().locator('.collection-name').inputValue(),'Shirts');
    await rows.first().locator('.collection-name').fill('Signature Shirts');
    await rows.first().locator('input[type=file]').setInputFiles(path.resolve(ROOT,'favicon.png'));
    await page.waitForFunction(()=>document.querySelector('#collectionEditorStatus').textContent.includes('Cover ready'));
    assert.equal(uploads,1);
    await rows.nth(1).locator('.collection-enabled').uncheck();
    await page.locator('#collectionAdd').click();
    await rows.last().locator('.collection-name').fill('Accessories');
    await rows.last().locator('.collection-target').selectOption('category:Accessories');
    await rows.last().getByRole('button',{name:'↑ Move up'}).click();
    page.once('dialog',d=>d.accept());
    await rows.last().getByRole('button',{name:'Remove',exact:true}).click();
    await page.locator('#collectionEditorSave').click();
    await page.waitForFunction(()=>document.querySelector('#collectionEditorStatus').textContent.includes('saved and live'));
    assert.equal(writes,1);assert.deepEqual(cards.map(c=>[c.label,c.enabled]),[['Signature Shirts',true],['Hoodies',false],['Kurtis',true],['Accessories',true]]);
    assert.equal(cards[0].photo,cover);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
    await page.goto(base+'/',{waitUntil:'domcontentloaded'});
    await tiles.first().waitFor();
    assert.equal(await page.locator('.collection-boxes').count(),1);
    assert.deepEqual(await tiles.allTextContents(),['Signature Shirts','Kurtis','Accessories']);
    assert.equal(await tiles.first().locator('img').getAttribute('src'),cover);
    await tiles.last().click();
    await page.waitForFunction(()=>document.querySelector('#shop .heading h2')?.textContent==='Accessories');
    assert.equal(await page.locator('#shop .heading h2').textContent(),'Accessories');
    await page.waitForFunction(()=>document.querySelectorAll('#products .card').length===1);
    assert.match(await page.locator('#products').innerText(),/Sample Accessories/);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
    assert.deepEqual(errors,[]);
    console.log('PASS',width,'default collection cards, admin edit/add/reorder/hide/remove/upload/publish, same storefront section and category filtering');
  } finally {await ctx.close();}
}
(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});try{
 const bytes=await sharp({create:{width:120,height:150,channels:3,background:'#a4ada1'}}).webp().toBuffer();
 for(const width of [390,1366])await scenario(b,width,bytes);
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
