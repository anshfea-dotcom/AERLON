'use strict';
const assert=require('node:assert/strict');
const {layout}=require('../public/assets/js/admin-image-studio');
const {dimensions,validProduct,validEditorial,ID,MAX_BYTES,serveImage}=require('../services/media/upload-policy');
assert.deepEqual(layout(1600,2000,null),{x:0,y:0,w:1600,h:2000});
assert.deepEqual(layout(1000,1000,null),{x:0,y:200,w:1600,h:1600});
const portrait=layout(1000,2000,{x:200,y:300,w:600,h:1400});
assert.ok(Math.abs(portrait.y+300*(portrait.h/2000)-150)<0.001);
// Header fixtures exercise the container policy, not compressed-pixel decoding.
function chunk(type,payload){const header=Buffer.alloc(8);header.write(type);header.writeUInt32LE(payload.length,4);return Buffer.concat([header,payload,Buffer.alloc(payload.length%2)]);}
function riff(...chunks){const body=Buffer.concat([Buffer.from('WEBP'),...chunks]);const head=Buffer.alloc(8);head.write('RIFF');head.writeUInt32LE(body.length,4);return Buffer.concat([head,body]);}
function vp8l(w,h){const data=Buffer.alloc(6);data[0]=47;data.writeUInt32LE((w-1)|((h-1)<<14),1);return chunk('VP8L',data);}
function vp8x(w,h,flags=0){const data=Buffer.alloc(10);data[0]=flags;data.writeUIntLE(w-1,4,3);data.writeUIntLE(h-1,7,3);return chunk('VP8X',data);}
const product=riff(vp8l(1600,2000)),editorial=riff(vp8l(1600,1000));
assert.deepEqual(dimensions(product),[1600,2000]);assert.ok(validProduct(product));
assert.ok(validEditorial(editorial));assert.equal(validEditorial(product),false);
assert.ok(validProduct(riff(vp8x(1600,2000),vp8l(1600,2000))));
for(const invalid of [
  Buffer.from('<svg onload="alert(1)"></svg>'),Buffer.from('<html>'),Buffer.from('PK\x03\x04'),
  Buffer.alloc(MAX_BYTES+1),riff(vp8x(1600,2000)),riff(vp8x(1600,2000,2),vp8l(1600,2000)),
  riff(vp8x(1600,1999),vp8l(1600,2000)),riff(vp8l(16384,16384)),
  riff(chunk('EXIF',Buffer.from('metadata')),vp8l(1600,2000)),riff(vp8l(1600,2000),vp8l(1600,2000)),
  Buffer.concat([product,Buffer.from('<html>')]),product.subarray(0,product.length-1)
])assert.equal(dimensions(invalid),null);
assert.ok(ID.test('123e4567-e89b-42d3-a456-426614174000.webp'));
assert.ok(ID.test('a'.repeat(64)+'.webp'));assert.equal(ID.test('../evil.webp'),false);
assert.equal(ID.test('a'.repeat(64)+'.webp.html'),false);
const headers={};const response={set:x=>Object.assign(headers,x),type:()=>response,send:x=>x};
assert.equal(serveImage(response,product,'photo.webp','no-cache'),product);
assert.equal(headers['X-Content-Type-Options'],'nosniff');
assert.match(headers['Content-Disposition'],/^attachment;/);
assert.match(headers['Content-Security-Policy'],/sandbox/);
console.log('Image Studio geometry and strict upload container checks passed.');
