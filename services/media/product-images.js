'use strict';
const express = require('express');
const {createHash} = require('node:crypto');
const rateLimit = require('express-rate-limit');
function dimensions(data) {
  if (!Buffer.isBuffer(data) || data.length < 30 || data.length > 1048576 ||
      data.toString('ascii',0,4) !== 'RIFF' || data.toString('ascii',8,12) !== 'WEBP' ||
      data.readUInt32LE(4) !== data.length-8) return null;
  const type = data.toString('ascii',12,16), size=data.readUInt32LE(16);
  if (size > data.length-20) return null;
  if (type==='VP8X' && size>=10 && !(data[20]&2)) return [1+data.readUIntLE(24,3),1+data.readUIntLE(27,3)];
  if (type==='VP8 ' && size>=10 && data[23]===157 && data[24]===1 && data[25]===42) return [data.readUInt16LE(26)&16383,data.readUInt16LE(28)&16383];
  if (type==='VP8L' && size>=5 && data[20]===47) {const bits=data.readUInt32LE(21);return [1+(bits&16383),1+((bits>>>14)&16383)];}
  return null;
}
module.exports = function(app,{pool,requireAdmin,requirePermission,audit}) {
  const limit=rateLimit({windowMs:60000,limit:24,standardHeaders:'draft-7',legacyHeaders:false});
  app.post('/api/admin/product-media',requireAdmin,requirePermission('products.manage'),limit,express.raw({type:'image/webp',limit:'1mb'}),async(req,res,next)=>{
    const d=dimensions(req.body);
    if(!d||d[0]!==1600||d[1]!==2000) return res.status(400).json({error:'Use a valid 1600 × 2000 WebP image from Image Studio.'});
    const id=createHash('sha256').update(req.body).digest('hex');
    try {
      await pool.query('INSERT INTO product_catalogue_media(id,image) VALUES($1,$2) ON CONFLICT(id) DO NOTHING',[id,req.body]);
      await audit(req.session.admin,'product.media.upload',{id});
      return res.status(201).json({path:'/product-media/'+id+'.webp'});
    } catch(error){next(error);}
  });
  app.get('/product-media/:file',async(req,res,next)=>{
    if(!/^[a-f0-9]{64}\.webp$/.test(req.params.file))return res.sendStatus(404);
    try{
      const result=await pool.query('SELECT image FROM product_catalogue_media WHERE id=$1',[req.params.file.slice(0,-5)]);
      if(!result.rows.length)return res.sendStatus(404);
      res.set({'Cache-Control':'public, max-age=31536000, immutable','X-Content-Type-Options':'nosniff'});
      res.type('image/webp').send(result.rows[0].image);
    }catch(error){next(error);}
  });
};
module.exports.dimensions=dimensions;
