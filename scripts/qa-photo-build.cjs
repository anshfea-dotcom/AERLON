'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const sharp=require('sharp');
const {build,queueFor}=require('./build-product-photos.cjs');

(async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'aerlon-photo-test-'));
  const image='https://i.ibb.co/a/test.png', second='https://i.ibb.co/b/back.jpg';
  const original=await sharp({create:{width:700,height:900,channels:3,background:'#c4ded3'}}).png().toBuffer();
  const products=[{image,images:[image,second,'https://example.com/test.png']},{active:false,image:'https://i.ibb.co/x/inactive.png'}];
  assert.deepEqual(queueFor(products).map(r=>r.url),[image,second]);
  let reused=0,saved;
  const fetcher=async(url,options)=>{
    assert.equal(options.redirect,'error');
    if(url==='https://aerlon.in/api/products')return Response.json({products});
    if(url===second)return new Response('<html>',{headers:{'content-type':'text/html'}});
    if(url===image)return new Response(original,{headers:{'content-type':'image/png'}});
    if(url.endsWith('-1280.webp')){
      reused++;
      return new Response(saved,{headers:{'content-type':'image/webp'}});
    }
    throw Error('Unexpected URL');
  };
  try{
    await fs.mkdir(path.join(root,'services/catalogue'),{recursive:true});
    assert.deepEqual(await build({root,fetcher}),{ready:1,total:2});
    const entries=JSON.parse(await fs.readFile(path.join(root,'services/catalogue/photo-index.json'),'utf8'));
    assert.deepEqual(Object.keys(entries),[image]);
    for (const width of [160,480,1280]) {
      const meta=await sharp(path.join(root,'public/assets/images/catalogue',entries[image]+'-'+width+'.webp')).metadata();
      assert.equal(meta.format,'webp');
      assert(meta.width<=width && meta.height<=width*1.25 && meta.width<=700);
    }
    await assert.rejects(build({root,fetcher,partial:false}), /Incomplete catalogue refresh/);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(root,'services/catalogue/photo-index.json'),'utf8')),entries);
    products[0].photoAssets=entries;
    const master=path.join(root,'public/assets/images/catalogue',entries[image]+'-1280.webp');
    saved=await fs.readFile(master);
    await fs.unlink(master);
    assert.deepEqual(await build({root,fetcher}),{ready:1,total:2});
    assert.equal(reused,1);
    const third='https://i.ibb.co/c/new.png';
    products[0].images.push(third);
    const added=async (url,options)=>{
      if(url===third)return new Response(original,{headers:{'content-type':'image/png'}});
      assert.notEqual(url,image);
      return fetcher(url,options);
    };
    assert.deepEqual(await build({root,fetcher:added,supplement:true}),{ready:1,total:2});
    const after=JSON.parse(await fs.readFile(path.join(root,'services/catalogue/photo-index.json'),'utf8'));
    assert.equal(after[image],entries[image]);
    assert.ok(after[third]&&!after[second]);
    assert.deepEqual(await fs.readFile(master),saved);
    console.log('PASS catalogue photos: scope, deduplication, resize, partial failures and reuse');
  }finally{
    await fs.rm(root,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1});
