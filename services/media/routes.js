'use strict';
const express=require('express');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const rateLimit=require('express-rate-limit');
const managedService=require('../managed-service');
const {defaults,readImage}=require('./images');
const {sanitize}=require('./sanitize');
const {sendSafeError,publicError}=require('../store/safe-errors');
const {MAX_BYTES,validEditorial,requireWebP,requireIsolatedOrigin,redirectMedia,serveImage}=require('./upload-policy');

module.exports=function registerImages(app,pool,requireAdmin,requireOwner,audit){
  const media=managedService(path.join(__dirname,'server.js'),process.env.MEDIA_SERVICE_URL);
  const limit=rateLimit({windowMs:60000,limit:24,standardHeaders:'draft-7',legacyHeaders:false});
  const adminPath='/api/admin/storefront/images/:slot';
  function slot(req,res,next){
    if(!defaults.has(req.params.slot))return res.sendStatus(404);
    next();
  }
  app.get('/storefront-images/:slot',slot,async(req,res,next)=>{
    res.set('Cache-Control','no-cache');
    try{
      if(redirectMedia(req,res,'/storefront-images/'+req.params.slot))return;
      if(process.env.NODE_ENV==='production')return res.redirect(302,'/editorial/'+defaults.get(req.params.slot)+'.webp');
      const image=await readImage(pool,req.params.slot);
      if(image)return serveImage(res,image,req.params.slot+'.webp','no-cache');
      return res.redirect(302,'/editorial/'+defaults.get(req.params.slot)+'.webp');
    }catch(error){next(error);}
  });
  app.put(adminPath,requireAdmin,requireOwner,slot,limit,requireIsolatedOrigin,requireWebP,express.raw({type:'image/webp',limit:MAX_BYTES,inflate:false}),async(req,res,next)=>{
    if(!validEditorial(req.body))return sendSafeError(req,res,publicError('Choose a valid static WebP photo up to 1600 pixels per side.'));
    try{
      const image=await sanitize(req.body,'editorial');
      await pool.query('INSERT INTO editorial_media(slot,id,image) VALUES($1,$2,$3) ON CONFLICT(slot) DO UPDATE SET id=EXCLUDED.id,image=EXCLUDED.image',[req.params.slot,randomUUID(),image]);
      await audit(req.session.admin,'storefront.image.update',{slot:req.params.slot});
      res.json({ok:true});
    }catch(error){next(error);}
  });
  app.delete(adminPath,requireAdmin,requireOwner,slot,async(req,res,next)=>{
    try{
      // One statement removes both the current image and the legacy fallback.
      await pool.query('WITH removed AS (DELETE FROM editorial_media WHERE slot=$1) DELETE FROM store_settings WHERE key=$2',[req.params.slot,'editorial_image_'+req.params.slot]);
      await audit(req.session.admin,'storefront.image.restore',{slot:req.params.slot});
      res.json({ok:true});
    }catch(error){next(error);}
  });
  return media;
};
