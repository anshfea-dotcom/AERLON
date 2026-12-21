'use strict';
// Catalogue snapshots are sharded outside public/. No image downloads during a deploy.
// Each gzip contains a JSON object mapping WebP filenames to base64-encoded bytes.
const fs = require('node:fs');
const path = require('node:path');
const {gzipSync, gunzipSync} = require('node:zlib');
const dir = path.join(__dirname, '../public/assets/images/catalogue');
const bundles = path.join(__dirname, '../catalogue-assets');
const index = require('../services/catalogue/photo-index.json');
const keys = [...new Set(Object.values(index))].sort();
const sizes = [160, 480, 1280];
const packing = process.argv.includes('--pack');
if (!keys.length || keys.some(k => !/^[a-f0-9]{24}$/.test(k))) throw Error('Invalid catalogue index');
fs.mkdirSync(packing ? bundles : dir, {recursive: true});
const shards = new Map();
for (const key of keys) {
  const id = key[0];
  if (!shards.has(id)) shards.set(id, []);
  for (const width of sizes) shards.get(id).push(key + '-' + width + '.webp');
}
for (const [id, files] of shards) {
  const bundle = path.join(bundles, id + '.json.gz');
  const entries = packing ? {} : JSON.parse(gunzipSync(fs.readFileSync(bundle),
    {maxOutputLength: 32 * 1024 * 1024}).toString('utf8'));
  // Only use filenames derived from validated catalogue keys as output paths.
  for (const name of files) {
    const file = path.join(dir, name);
    const bytes = packing ? fs.readFileSync(file) : Buffer.from(entries[name], 'base64');
    if (bytes.length < 16 || bytes.toString('ascii',0,4) !== 'RIFF' ||
        bytes.toString('ascii',8,12) !== 'WEBP' || bytes.readUInt32LE(4) + 8 !== bytes.length)
      throw Error('Invalid catalogue image ' + name);
    if (packing) entries[name] = bytes.toString('base64');
    else if (!fs.existsSync(file) || !fs.readFileSync(file).equals(bytes)) fs.writeFileSync(file, bytes);
  }
  if (packing) fs.writeFileSync(bundle, gzipSync(JSON.stringify(entries), {level:6}));
}
console.log(packing ? 'Packed' : 'Prepared', keys.length * sizes.length, 'AERLON product photos');
