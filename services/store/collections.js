'use strict';
const KEY='storefront_collections';
const legacy=new Set(['shirts','hoodies','kurtis','new-arrivals','jackets','sneakers','men','women']);
const photoPattern=/^\/product-media\/[a-f0-9]{64}\.webp$/;
const clean=(value,max)=>typeof value==='string'&&value.trim().length>0&&value.trim().length<=max&&!/[\x00-\x1f\x7f]/.test(value)?value.trim():null;
function validateCards(cards){
  if(!Array.isArray(cards)||cards.length>12)throw Error('Use up to 12 collections.');
  const ids=new Set();
  return cards.map(card=>{
    const {id,kind,value,enabled}=card||{};
    const label=clean(card?.label,40);
    if(typeof id!=='string'||!/^collection-[a-z0-9-]{1,60}$/.test(id)||ids.has(id)||!label||typeof enabled!=='boolean')throw Error('Each collection needs a unique ID, name and display setting.');
    if(!['legacy','category'].includes(kind)||!clean(value,100)||(kind==='legacy'&&!legacy.has(value)))throw Error('Choose a valid collection category.');
    const photo=card.photo??'';
    if(typeof photo!=='string'||(photo&&!photoPattern.test(photo)))throw Error('Upload a valid collection cover.');
    ids.add(id);
    return {id,label,kind,value:value.trim(),photo,enabled};
  });
}
async function readCollectionCards(pool){
  const r=await pool.query('SELECT data FROM store_settings WHERE key = $1',[KEY]);
  if(!r.rows.length)return null;
  return validateCards(r.rows[0].data?.cards);
}
async function publicCollectionCards(pool){
  const cards=await readCollectionCards(pool);
  return cards===null?null:cards.filter(c=>c.enabled);
}
function registerCollections(app,{pool,requireAdmin,requireOwner,audit}){
  const route='/api/admin/storefront/collections';
  app.get(route,requireAdmin,requireOwner,async(_req,res,next)=>{
    try{res.set('Cache-Control','private, no-store');res.json({cards:await readCollectionCards(pool)});}catch(err){next(err);}
  });
  app.put(route,requireAdmin,requireOwner,async(req,res,next)=>{
    let cards;
    try{cards=validateCards(req.body?.cards);}catch(err){return res.status(400).json({error:'Check collection names, targets, cover photos and the 12-card limit.'});}
    try{
      const coverIds=[...new Set(cards.filter(c=>c.photo).map(c=>c.photo.slice('/product-media/'.length,-5)))];
      if(coverIds.length){
        const existing=await pool.query('SELECT id FROM product_catalogue_media WHERE id=ANY($1::text[])',[coverIds]);
        const found=new Set(existing.rows.map(row=>row.id));
        if(coverIds.some(id=>!found.has(id)))return res.status(400).json({error:'A cover photo is missing. Upload it again.'});
      }
      await pool.query('INSERT INTO store_settings (key,data,updated_at) VALUES ($1,$2::jsonb,NOW()) ON CONFLICT (key) DO UPDATE SET data=EXCLUDED.data,updated_at=NOW()',[KEY,JSON.stringify({cards})]);
      await audit(req.session.admin,'storefront.collections.update',{count:cards.length});
      res.json({ok:true,cards});
    }catch(err){next(err);}
  });
}
module.exports={registerCollections,validateCards,readCollectionCards,publicCollectionCards};
