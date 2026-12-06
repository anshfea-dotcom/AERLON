'use strict';
const {spawn}=require('node:child_process');
const path=require('node:path');
const {MAX_BYTES,validProduct,validEditorial}=require('./upload-policy');
const {publicError}=require('../store/safe-errors');
let active=0;
function sanitize(data,kind){
  const validate=kind==='product'?validProduct:kind==='editorial'?validEditorial:null;
  if(!validate||!validate(data))return Promise.reject(publicError('Invalid static WebP image.',400));
  if(active>=2)return Promise.reject(publicError('Image processing is busy. Try again.',429));
  active++;
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,['--max-old-space-size=64',path.join(__dirname,'decode-worker.js'),kind],{
      cwd:__dirname,env:{PATH:process.env.PATH||'',NODE_ENV:'production',UV_THREADPOOL_SIZE:'1',MALLOC_ARENA_MAX:'2'},stdio:['pipe','pipe','ignore'],windowsHide:true
    });
    let size=0,done=false,invalid=false;const chunks=[];
    const timer=setTimeout(()=>{invalid=true;child.kill('SIGKILL');},12000);
    function finish(error,result){if(done)return;done=true;clearTimeout(timer);active--;error?reject(error):resolve(result);}
    child.stdout.on('data',chunk=>{size+=chunk.length;if(size>MAX_BYTES){invalid=true;child.kill('SIGKILL');}else chunks.push(chunk);});
    child.on('error',()=>finish(publicError('Image processing unavailable.',503)));
    child.on('close',code=>{const output=Buffer.concat(chunks);if(invalid||code!==0||!validate(output))return finish(publicError('Unable to decode the image. Choose another photo.',400));finish(null,output);});
    child.stdin.on('error',()=>{invalid=true;child.kill('SIGKILL');});
    child.stdin.end(data);
  });
}
module.exports={sanitize};
