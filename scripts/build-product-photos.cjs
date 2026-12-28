'use strict';
// Optional refresh task for a new catalogue. Deploys use the existing static files. The worker never fetches an image URL supplied by a visitor.
const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');
const site = 'https://aerlon.in';
const directory = 'public/assets/images/catalogue';
const manifest = 'services/catalogue/photo-index.json';
const sourcePattern = /^https:\/\/i\.ibb\.co\/[a-zA-Z0-9]+\/[a-zA-Z0-9_.-]+\.(?:png|webp|jpe?g)$/i;
const keyFor = url => createHash('sha256').update('webp-v1:'+url).digest('hex').slice(0,24);

function queueFor(products) {
  const queue = new Map();
  // Do the covers of all styles before their additional views.
  const eligible = products.filter(p => p && p.active !== false && !p.previewOnly && !p.demo);
  function add(p, url) {
    if(typeof url !== 'string' || !sourcePattern.test(url) || url.length > 256 || queue.size >= 500) return;
    const key = keyFor(url);
    queue.set(url, {url, key, reuse:p.photoAssets?.[url] === key});
  }
  for (const p of eligible) add(p, p.image || p.images?.[0]);
  for (const p of eligible) if (Array.isArray(p.images)) for(const url of p.images) add(p,url);
  return [...queue.values()];
}

async function download(url, type, limit, fetcher, signal) {
  const response = await fetcher(url, {signal:AbortSignal.any([signal, AbortSignal.timeout(30000)]), redirect:'error'});
  if (!response.ok || !type.test(response.headers.get('content-type') || '') ||
      Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw Error('Rejected response');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > limit) throw Error('Asset too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function build({root = process.cwd(), fetcher = fetch, budget = 420000, partial = true, supplement = false} = {}) {
  const sharp = require('sharp');
  const signal = AbortSignal.timeout(budget);
  const previous = supplement ? JSON.parse(await fs.readFile(path.join(root,manifest),'utf8')) : {};
  const index = {};
  const api = await download(site+'/api/products', /^application\/json/i, 4*1024*1024, fetcher, signal);
  const all = queueFor(JSON.parse(api.toString()).products);
  // The normal unpack step has already verified every committed asset.
  const queue = supplement ? all.filter(row=>!Object.hasOwn(previous,row.url)).slice(0,40) : all;
  const out = path.join(root,directory);
  await fs.mkdir(out,{recursive:true});
  const raster = /^image\/(?:png|jpeg|webp)\b/i;
  async function render({url,key,reuse}) {
    const file = size => key+'-'+size+'.webp';
    const read = src => download(src,raster,10*1024*1024,fetcher,signal);
    // Reuse the previous release's full-size WebP byte-for-byte. Avoid lossy generation chains.
    let master;
    try { master = await fs.readFile(path.join(out,file(1280))); } catch {}
    if(!master && reuse) {
      try { master = await read(site+'/assets/images/catalogue/'+file(1280)); } catch {}
    }
    const decode = data => sharp(data,{limitInputPixels:24000000,failOn:'error'});
    if (!master) {
      const original = await read(url);
      const info = await decode(original).metadata();
      if (!['jpeg','png','webp'].includes(info.format) || info.pages > 1 || Math.min(info.width,info.height)<100) throw Error('Unsupported photo');
      master = await decode(original).rotate().resize(1280,1600,{fit:'inside',withoutEnlargement:true}).webp({quality:86}).toBuffer();
    }
    if ((await decode(master).metadata()).format!=='webp') throw Error('Bad cached image');
    for (const size of [160,480]) {
      await decode(master).resize(size,size*1.25,{fit:'inside',withoutEnlargement:true})
        .webp({quality:size===160?76:82}).toFile(path.join(out,file(size)));
    }
    await fs.writeFile(path.join(out,file(1280)),master);
    index[url] = key;
  }
  let next=0;
  async function worker() {
    while (next<queue.length && !signal.aborted) {
      const entry=queue[next++];
      try { await render(entry); } catch { /* Unconverted photos retain the catalogue source. */ }
    }
  }
  await Promise.all(Array.from({length:4},worker));
  const ordered = Object.fromEntries(queue.filter(row => index[row.url]).map(row => [row.url,row.key]));
  if (!partial && (!queue.length || Object.keys(ordered).length!==queue.length))
    throw Error('Incomplete catalogue refresh - preserving the current index. Retry before publishing.');
  const file = path.join(root,manifest);
  await fs.writeFile(file+'.tmp',JSON.stringify({...previous,...ordered})+'\n');
  await fs.rename(file+'.tmp',file);
  return {ready:Object.keys(ordered).length,total:queue.length};
}

if (require.main === module && process.argv.includes('--refresh')) {
  build({partial:false}).then(({ready,total})=>console.log('AERLON photos ready',ready,'of',total))
    .catch(error=>{ console.error(error.message); process.exitCode=1; });
}
if (require.main === module && process.argv.includes('--supplement')) {
  build({supplement:true,budget:25000})
    .then(({ready,total})=>console.log('Extra AERLON photo sets',ready,'of',total))
    .catch(()=>console.warn('Photo refresh unavailable. Existing assets and source fallbacks retained.'));
}
module.exports = {build, queueFor};
