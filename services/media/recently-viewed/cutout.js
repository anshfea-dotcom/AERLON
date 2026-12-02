'use strict';
const sharp = require('sharp');
const ort = require('onnxruntime-node');
const path = require('node:path');
let session;
const dim = 384;
const area = dim * dim;
const mean = [.485, .456, .406];
const deviation = [.229, .224, .225];
module.exports = async function cutout(bytes, kind) {
  const source = sharp(bytes, {limitInputPixels: 32e6}).rotate();
  const {data, info} = await source.clone().resize({width:480,height:600,fit:'inside',withoutEnlargement:true}).toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject:true});
  let transparent = 0;
  for (let i=3; i<data.length; i+=4) if (data[i]<16) transparent++;
  if (transparent > info.width*info.height*.015) return null;
  if (!session) session = ort.InferenceSession.create(path.join(__dirname,'garments.onnx'), {
    executionProviders:['cpu'], intraOpNumThreads:1, interOpNumThreads:1, enableCpuMemArena:false
  }).catch(error => {session=null; throw error});
  const model = await session;
  const pixels = await sharp(data,{raw:info}).resize(dim,dim,{fit:'fill'}).removeAlpha().raw().toBuffer();
  const input = new Float32Array(area*3);
  for(let c=0;c<3;c++) for(let i=0;i<area;i++) input[c*area+i]=(pixels[i*3+c]/255-mean[c])/deviation[c];
  const outputs = await model.run({[model.inputNames[0]]:new ort.Tensor('float32',input,[1,3,dim,dim])});
  const logits = outputs[model.outputNames[0]];
  const [,channels,height,width] = logits.dims;
  const n=width*height, mask=Buffer.alloc(n);
  const classes = /shoe|sneaker/i.test(kind)?[9,10]:/trouser|pant|jean|skirt|bottom/i.test(kind)?[5,6]:[4,7];
  let count=0;
  for(let i=0;i<n;i++){
    let garment=-Infinity, other=-Infinity;
    for(let c=0;c<channels;c++){
      const score=logits.data[c*n+i];
      if(classes.includes(c)) garment=Math.max(garment,score); else other=Math.max(other,score);
    }
    const probability=1/(1+Math.exp(other-garment));
    if(probability>.12)mask[i]=Math.round(255*probability);
    if(probability>.5)count++;
  }
  // Reject detached labels or inset swatches while retaining separated sleeves.
  const visited=new Uint8Array(n), queue=new Int32Array(n);
  for(let start=0;start<n;start++){
    if(!mask[start]||visited[start])continue;
    let head=0,end=1;queue[0]=start;visited[start]=1;
    while(head<end){
      const at=queue[head++], x=at%width;
      for(const next of [x?at-1:-1,x+1<width?at+1:-1,at-width,at+width]){
        if(next>=0&&next<n&&mask[next]&&!visited[next]){visited[next]=1;queue[end++]=next}
      }
    }
    if(end<count*.04)for(let i=0;i<end;i++)mask[queue[i]]=0;
  }
  if(count<n*.015 || count>n*.96) throw Error('No usable garment mask');
  const alpha=await sharp(mask,{raw:{width,height,channels:1}}).resize(info.width,info.height,{fit:'fill'}).greyscale().raw().toBuffer();
  let left=info.width, top=info.height, right=0, bottom=0;
  for(let i=0;i<alpha.length;i++){
    // Interpolate class confidence before tightening the matte at display resolution.
    data[4*i+3]=Math.max(0,Math.min(255,Math.round((alpha[i]-70)*2.2)));
    if(data[4*i+3]>12){const x=i%info.width,y=Math.floor(i/info.width);left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y)}
  }
  return sharp(data,{raw:info}).extract({left,top,width:right-left+1,height:bottom-top+1}).png().toBuffer();
};
