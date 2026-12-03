'use strict';
const express = require('express');
const {randomUUID} = require('node:crypto');
const rateLimit = require('express-rate-limit');
const {sanitize}=require('./sanitize');
const {sendSafeError,publicError}=require('../store/safe-errors');
const {MAX_BYTES,ID,dimensions,validProduct,requireWebP,requireIsolatedOrigin,redirectMedia,serveImage}=require('./upload-policy');

async function readProduct(pool,file) {
  if(!ID.test(file)) return null;
  const result=await pool.query('SELECT image FROM product_catalogue_media WHERE id=$1 AND octet_length(image) BETWEEN 1 AND $2',[file.slice(0,-5),MAX_BYTES]);
  const data=result.rows[0]?.image;
  return validProduct(data)?data:null;
}
module.exports = function(app,{pool,requireAdmin,requirePermission,audit}) {
  const limit=rateLimit({windowMs:60000,limit:24,standardHeaders:'draft-7',legacyHeaders:false});
  app.post('/api/admin/product-media',requireAdmin,requirePermission('products.manage'),limit,requireIsolatedOrigin,requireWebP,express.raw({type:'image/webp',limit:MAX_BYTES,inflate:false}),async(req,res,next)=>{
    if(!validProduct(req.body)) return sendSafeError(req,res,publicError('Use a valid static 1600 × 2000 WebP image from Image Studio.'));
    const id=randomUUID();
    try {
      const image=await sanitize(req.body,'product');
      await pool.query('INSERT INTO product_catalogue_media(id,image) VALUES($1,$2)',[id,image]);
      await audit(req.session.admin,'product.media.upload',{id});
      return res.status(201).json({path:'/product-media/'+id+'.webp'});
    } catch(error){next(error);}
  });
  app.get('/product-media/:file',async(req,res,next)=>{
    const file=req.params.file;
    if(!ID.test(file))return res.sendStatus(404);
    try{
      if(redirectMedia(req,res,'/product-media/'+file)) return;
      if(process.env.NODE_ENV==='production')return sendSafeError(req,res,{status:503});
      const data=await readProduct(pool,file);
      if(!data)return res.sendStatus(404);
      return serveImage(res,data,file,'public, max-age=31536000, immutable');
    }catch(error){next(error);}
  });
};
module.exports.dimensions=dimensions;
module.exports.readProduct=readProduct;
