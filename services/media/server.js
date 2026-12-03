'use strict';
require('../production-runtime').install();
const {randomUUID}=require('node:crypto');
const path=require('node:path');
const {sendSafeError,safeStatus}=require('../store/safe-errors');
const express=require('express');
const {createPool}=require('../database');
const {defaults,readImage}=require('./images');
const {readProduct}=require('./product-images');
const {ID,serveImage}=require('./upload-policy');

const pool=createPool(1,process.env.MEDIA_READ_ONLY==='true'?'media_public':undefined);
const app=express();
app.disable('x-powered-by');
app.use((req,res,next)=>{
  req.requestId=randomUUID();
  res.set({'X-Request-Id':req.requestId,'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox; frame-ancestors 'none'"});
  next();
});
app.get('/health',async(req,res,next)=>{try{await pool.query('SELECT id FROM product_catalogue_media LIMIT 1');await pool.query('SELECT slot FROM editorial_media LIMIT 1');await pool.query('SELECT key FROM store_settings LIMIT 1');res.json({ok:true});}catch(error){next(error);}});
app.get('/storefront-images/:slot',async(req,res,next)=>{
  const slot=req.params.slot;
  if(!defaults.has(slot))return sendSafeError(req,res,{status:404});
  try{
    const image=await readImage(pool,slot);
    if(image)return serveImage(res,image,slot+'.webp','no-cache');
    // Bundled, trusted defaults; no untrusted files on the filesystem.
    return res.sendFile(path.resolve(__dirname,'../../public/assets/images/editorial',defaults.get(slot)+'.webp'),{headers:{'Cache-Control':'no-cache','Cross-Origin-Resource-Policy':'cross-origin','Access-Control-Allow-Origin':'*'}},error=>{if(error)next(error);});
  }catch(error){next(error);}
});
app.get('/product-media/:file',async(req,res,next)=>{
  const file=req.params.file;
  if(!ID.test(file))return sendSafeError(req,res,{status:404});
  try{
    const image=await readProduct(pool,file);
    if(!image)return sendSafeError(req,res,{status:404});
    return serveImage(res,image,file,'public, max-age=31536000, immutable');
  }catch(error){next(error);}
});
app.use((req,res)=>sendSafeError(req,res,{status:404}));
app.use((error,req,res,next)=>{
  console.error('Media request failed',{requestId:req.requestId,status:safeStatus(error)});
  if(res.headersSent)return res.destroy();
  return sendSafeError(req,res,error);
});
const managed=Boolean(process.send);
const server=app.listen(managed?0:Number(process.env.PORT||3002),managed?'127.0.0.1':'0.0.0.0',()=>{
  if(managed)process.send({port:server.address().port});
});
function stop(){server.close(()=>pool.end().finally(()=>process.exit(0)));}
process.once('SIGTERM',stop);
if(managed)process.once('disconnect',stop);
