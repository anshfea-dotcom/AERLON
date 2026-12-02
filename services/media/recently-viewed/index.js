'use strict';
const {createHash} = require('node:crypto');
const views = require('../../../public/assets/recently-viewed/views');
const allowed = new Set(['i.ibb.co','images.unsplash.com']);
const maximum = 12*1024*1024;
async function sourceBytes(source,pool) {
  const local = /^\/product-media\/([0-9a-f]{64})\.webp$/.exec(source);
  if (local) return (await pool.query('SELECT image FROM product_catalogue_media WHERE id=$1',[local[1]])).rows[0]?.image;
  const url = new URL(source);
  if(url.protocol!=='https:' || !allowed.has(url.hostname) || url.port || url.username || url.password) throw Error('Unsupported image source');
  const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(12000)});
  if(!response.ok || !response.headers.get('content-type')?.startsWith('image/') || Number(response.headers.get('content-length'))>maximum){await response.body?.cancel();throw Error('Unavailable image')}
  const chunks=[];let total=0;
  for await(const chunk of response.body){total+=chunk.length;if(total>maximum)throw Error('Image size limit');chunks.push(chunk)}
  return Buffer.concat(chunks);
}
module.exports = function register(app,pool){
  let tail=Promise.resolve();
  const pending=new Map();
  app.get('/recently-viewed/image/:id/:view',async(req,res)=>{
    const {id,view}=req.params;
    if(!['front','side'].includes(view)||id.length>160)return res.sendStatus(404);
    let original;
    try{
      const product=(await pool.query("SELECT data FROM products WHERE id=$1 AND (data->>'active') IS DISTINCT FROM 'false'",[id])).rows[0]?.data;
      if(!product)return res.sendStatus(404);
      const source=views(product)[view];
      if(!source)return res.sendStatus(404);
      if (/^https?:\/\//i.test(source) || /^\/(?!\/)/.test(source)) original=source;
      const kind=String(product.category||'');
      const key=createHash('sha256').update(JSON.stringify([1,source,kind])).digest('hex');
      let row=(await pool.query('SELECT image FROM recently_viewed_cutouts WHERE id=$1',[key])).rows[0];
      if(!row){
        if(!pending.has(key)){
          if(pending.size>=32)throw Error('Queue full');
          const job=tail.then(async()=>{
            const bytes=await sourceBytes(source,pool);
            const image=await require('./cutout')(bytes,kind);
            await pool.query('INSERT INTO recently_viewed_cutouts(id,image) VALUES($1,$2) ON CONFLICT DO NOTHING',[key,image]);
            return {image};
          });
          pending.set(key,job);tail=job.catch(()=>{}).finally(()=>pending.delete(key));
        }
        row=await pending.get(key);
      }
      res.set('Cache-Control','public, max-age=86400');
      if(!row.image)return res.redirect(302,source);
      res.type('png').send(row.image);
    }catch{
      res.set('Cache-Control','no-store');
      if(original)return res.redirect(302,original);
      res.status(503).end();
    }
  });
};
