'use strict';
const assert=require('node:assert/strict');
const express=require('express');
const sharp=require('sharp');
const registerProduct=require('../services/media/product-images');
const registerEditorial=require('../services/media/routes');
const {sendSafeError}=require('../services/store/safe-errors');
const crypto=require('node:crypto');
(async()=>{
 const app=express(),products=new Map(),editorial=new Map();
 app.use((req,res,next)=>{req.requestId=crypto.randomUUID();req.session={admin:'test'};next();});
 const admin=(req,res,next)=>req.get('x-test-auth')==='yes'?next():res.sendStatus(401);
 const permission=()=> (req,res,next)=>req.get('x-test-permission')==='yes'?next():res.sendStatus(403);
 const pool={query:async(sql,args)=>{
   if(sql.startsWith('INSERT INTO product_catalogue_media')){products.set(args[0],args[1]);return {rows:[]};}
   if(sql.startsWith('SELECT image FROM product_catalogue_media'))return {rows:products.has(args[0])?[{image:products.get(args[0])}]:[]};
   if(sql.startsWith('INSERT INTO editorial_media')){editorial.set(args[0],args[2]);return {rows:[]};}
   if(sql.startsWith('SELECT image FROM editorial_media'))return {rows:editorial.has(args[0])?[{image:editorial.get(args[0])}]:[]};
   if(sql.startsWith('SELECT data->>'))return {rows:[]};
   if(sql.startsWith('WITH removed')){editorial.delete(args[0]);return {rows:[]};}
   throw Error('Unexpected query');
 }};
 registerProduct(app,{pool,requireAdmin:admin,requirePermission:permission,audit:async()=>{}});
 registerEditorial(app,pool,admin,permission(),async()=>{});
 app.use((error,req,res,next)=>sendSafeError(req,res,error));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 const headers={'content-type':'image/webp','x-test-auth':'yes','x-test-permission':'yes'};
 try{
   const image=await sharp({create:{width:1600,height:2000,channels:3,background:'#ccbbaa'}}).webp().toBuffer();
   const smaller=await sharp({create:{width:900,height:1200,channels:3,background:'#bbccaa'}}).webp().toBuffer();
   const post=(body,h=headers)=>fetch(base+'/api/admin/product-media',{method:'POST',headers:h,body});
   assert.equal((await post(image,{'content-type':'image/webp'})).status,401);
   assert.equal((await post(image,{'content-type':'image/webp','x-test-auth':'yes'})).status,403);
   assert.equal((await post(Buffer.from('<svg>'))).status,400);
   assert.equal((await post(image,{...headers,'content-type':'text/html'})).status,400);
   assert.equal((await post(image,{...headers,'content-encoding':'gzip'})).status,400);
   assert.equal((await post(Buffer.alloc(1048577))).status,413);
   assert.equal((await post(smaller)).status,400);
   const saved=await post(image);assert.equal(saved.status,201);
   const {path}=await saved.json();assert.match(path,/^\/product-media\/[a-f0-9-]{36}\.webp$/);
   const served=await fetch(base+path);assert.equal(served.status,200);assert.equal(served.headers.get('x-content-type-options'),'nosniff');assert.match(served.headers.get('content-disposition'),/^attachment;/);
   const editorialUrl=base+'/api/admin/storefront/images/slide-1';
   assert.equal((await fetch(editorialUrl,{method:'PUT',headers,body:smaller})).status,200);
   const ed=await fetch(base+'/storefront-images/slide-1');assert.equal(ed.status,200);assert.match(ed.headers.get('content-disposition'),/^attachment;/);
   assert.equal((await fetch(editorialUrl,{method:'DELETE',headers})).status,200);
   assert.equal(editorial.size,0);
   process.env.MEDIA_PUBLIC_ORIGIN='https://example-media.net';
   const redir=await fetch(base+path,{redirect:'manual'});assert.equal(redir.status,302);assert.equal(redir.headers.get('location'),'https://example-media.net'+path);
   console.log('Authenticated upload route, rejection, UUID, read, reset and media redirect checks passed.');
 } finally{server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
