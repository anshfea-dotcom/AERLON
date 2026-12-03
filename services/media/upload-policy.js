'use strict';
const { publicError, sendSafeError } = require('../store/safe-errors');
const MAX_BYTES = 1048576;
const MAX_PIXELS = 3200000;
const ID = /^(?:[a-f0-9]{64}|[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})\.webp$/;

// Restrict the transport to a single static WebP image. Walk the entire RIFF
// container, not just its first chunk. No metadata, animation, unknown chunks,
// extra image chunks, trailing bytes, or mismatched canvas dimensions.
function dimensions(data) {
  if (!Buffer.isBuffer(data) || data.length < 26 || data.length > MAX_BYTES ||
      data.toString('ascii',0,4) !== 'RIFF' || data.toString('ascii',8,12) !== 'WEBP' ||
      data.readUInt32LE(4) !== data.length - 8) return null;
  let offset=12, canvas=null, frame=null, alpha=false, alphaFlag=false;
  while(offset < data.length) {
    if(data.length-offset < 8 || frame) return null;
    const type=data.toString('latin1',offset,offset+4), n=data.readUInt32LE(offset+4);
    const start=offset+8, end=start+n, padded=end+(n&1);
    if(padded>data.length || ((n&1) && data[end]!==0)) return null;
    if(type==='VP8X') {
      if(offset!==12 || n!==10 || (data[start]&~16) || data[start+1] || data[start+2] || data[start+3]) return null;
      alphaFlag=Boolean(data[start]&16);
      canvas=[1+data.readUIntLE(start+4,3),1+data.readUIntLE(start+7,3)];
    } else if(type==='ALPH') {
      if(!canvas || !alphaFlag || alpha || n<2 || (data[start]&0xc0) || (data[start]&3)>1 || ((data[start]>>4)&3)>1) return null;
      alpha=true;
    } else if(type==='VP8 ') {
      if(n<11 || (data[start]&1) || !(data[start]&16) ||
          ((data[start]>>1)&7)>3 || data[start+3]!==157 || data[start+4]!==1 || data[start+5]!==42 ||
          (data.readUIntLE(start,3)>>>5)>n-10 || (alphaFlag!==alpha)) return null;
      frame=[data.readUInt16LE(start+6)&16383,data.readUInt16LE(start+8)&16383];
    } else if(type==='VP8L') {
      if(n<6 || alpha || data[start]!==47) return null;
      const bits=data.readUInt32LE(start+1);
      if(bits>>>29 || (canvas && alphaFlag!==Boolean((bits>>>28)&1))) return null;
      frame=[1+(bits&16383),1+((bits>>>14)&16383)];
    } else return null;
    offset=padded;
  }
  if(!frame || (canvas && (canvas[0]!==frame[0] || canvas[1]!==frame[1])) ||
     !frame.every(v=>v>0 && v<=2000) || frame[0]*frame[1]>MAX_PIXELS) return null;
  return frame;
}
function validProduct(data) {const d=dimensions(data);return !!d && d[0]===1600 && d[1]===2000;}
function validEditorial(data) {const d=dimensions(data);return !!d && d.every(v=>v<=1600);}
function requireWebP(req,res,next) {
  if((req.get('content-type')||'').trim().toLowerCase()!=='image/webp' ||
     (req.get('content-encoding')||'identity').toLowerCase()!=='identity')
    return sendSafeError(req,res,publicError('Only uncompressed HTTP uploads of WebP photos are accepted.',400));
  next();
}
function publicOrigin() {
  const value=process.env.MEDIA_PUBLIC_ORIGIN;
  if(!value) return null;
  const url=new URL(value);
  if(url.protocol!=='https:' || url.username || url.password || url.pathname!=='/' || url.search || url.hash ||
     url.hostname==='aerlon.in' || url.hostname.endsWith('.aerlon.in') || url.hostname==='localhost')
    throw new Error('Invalid isolated media origin');
  return url.origin;
}
function requireIsolatedOrigin(req,res,next) {
  const origin=publicOrigin();
  if((process.env.NODE_ENV==='production' && !origin) || (origin && new URL(origin).hostname===req.hostname))
    return sendSafeError(req,res,{status:503});
  next();
}
function redirectMedia(req,res,path) {
  const origin=publicOrigin();
  if(!origin || new URL(origin).hostname===req.hostname) return false;
  res.set('Cache-Control','no-store');
  res.redirect(302,origin+path);
  return true;
}
function serveImage(res,data,filename,cache) {
  res.set({
    'Cache-Control':cache,
    'Content-Disposition':'attachment; filename="'+filename+'"',
    'X-Content-Type-Options':'nosniff',
    'Content-Security-Policy':"default-src 'none'; sandbox; frame-ancestors 'none'",
    'Cross-Origin-Resource-Policy':'cross-origin',
    'Access-Control-Allow-Origin':'*',
    'Referrer-Policy':'no-referrer'
  });
  return res.type('image/webp').send(data);
}
module.exports={MAX_BYTES,ID,dimensions,validProduct,validEditorial,requireWebP,publicOrigin,requireIsolatedOrigin,redirectMedia,serveImage};
