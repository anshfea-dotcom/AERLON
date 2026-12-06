'use strict';
const sharp=require('sharp');
const {MAX_BYTES,validProduct,validEditorial}=require('./upload-policy');
sharp.cache(false);
sharp.concurrency(1);
async function main(){
  const validate=process.argv[2]==='product'?validProduct:process.argv[2]==='editorial'?validEditorial:null;
  if(!validate)throw Error('Invalid job');
  const chunks=[];let size=0;
  for await(const chunk of process.stdin){size+=chunk.length;if(size>MAX_BYTES)throw Error('Too large');chunks.push(chunk);}
  const input=Buffer.concat(chunks);
  if(!validate(input))throw Error('Invalid image');
  const opts={limitInputPixels:3200000,failOn:'warning',pages:1,animated:false,sequentialRead:true};
  const meta=await sharp(input,opts).metadata();
  if(meta.format!=='webp'||(meta.pages||1)!==1)throw Error('Invalid format');
  for(const quality of [90,80,70,60,50]){
    const result=await sharp(input,opts).webp({quality,effort:3}).toBuffer();
    if(result.length<=MAX_BYTES&&validate(result)){process.stdout.write(result);return;}
  }
  throw Error('Output too large');
}
main().catch(()=>{process.exitCode=2;});
