'use strict';
const {MAX_BYTES,validEditorial}=require('./upload-policy');
const defaults = new Map([
  ['slide-1', 'men'], ['slide-2', 'women'], ['slide-3', 'jackets'],
  ['men', 'men'], ['women', 'women'], ['jackets', 'jackets'], ['sneakers', 'sneakers']
]);

async function readImage(pool, slot) {
  if(!defaults.has(slot)) return null;
  const fresh=await pool.query('SELECT image FROM editorial_media WHERE slot=$1 AND octet_length(image) BETWEEN 1 AND $2',[slot,MAX_BYTES]);
  if(fresh.rows.length) return validEditorial(fresh.rows[0].image)?fresh.rows[0].image:null;
  // Existing editorial assets remain readable, but oversized or malformed legacy
  // rows are never decoded or served. New writes use the bounded bytea table.
  const saved=await pool.query("SELECT data->>'image' AS image FROM store_settings WHERE key=$1 AND length(data->>'image') <= $2",['editorial_image_'+slot,Math.ceil(MAX_BYTES/3)*4]);
  const encoded=saved.rows[0]?.image;
  if(typeof encoded!=='string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return null;
  const data=Buffer.from(encoded,'base64');
  return validEditorial(data)?data:null;
}
module.exports={defaults,readImage};
