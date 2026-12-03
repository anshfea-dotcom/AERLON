'use strict';
const assert=require('node:assert/strict');
const sharp=require('sharp');
const {sanitize}=require('../services/media/sanitize');
const {validProduct,validEditorial}=require('../services/media/upload-policy');
(async()=>{
  for(const [kind,w,h,check] of [['product',1600,2000,validProduct],['editorial',900,1200,validEditorial]]){
    const source=await sharp({create:{width:w,height:h,channels:3,background:'#c5a880'}}).webp().toBuffer();
    assert.ok(check(source));
    const output=await sanitize(source,kind);
    assert.ok(check(output));
    const info=await sharp(output).raw().toBuffer({resolveWithObject:true});
    assert.equal(info.info.width,w);assert.equal(info.info.height,h);
  }
  const fake=Buffer.alloc(26);fake.write('RIFF');fake.writeUInt32LE(18,4);fake.write('WEBP',8);fake.write('VP8L',12);fake.writeUInt32LE(6,16);fake[20]=47;fake.writeUInt32LE(1599|(1999<<14),21);
  assert.ok(validProduct(fake));await assert.rejects(sanitize(fake,'product'));
  await assert.rejects(sanitize(Buffer.from('<html>'),'editorial'));
  console.log('Real WebP decoding and canonical re-encoding passed.');
})().catch(()=>{console.error('Upload decoder regression failed');process.exitCode=1;});
