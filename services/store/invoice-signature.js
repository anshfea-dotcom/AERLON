"use strict";
const PDFDocument=require("pdfkit");
// Only bounded, canonical JPEG image data (never remote URLs, SVG or file paths).
function cleanSignature(value){
  if(value==null||value==="")return "";
  const bad=()=>Object.assign(new Error("Upload a valid signature image (maximum 60 KB after processing)."),{status:400});
  if(typeof value!=="string"||value.length>80000||!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value))throw bad();
  const encoded=value.slice(23),bytes=Buffer.from(encoded,"base64");
  if(bytes.length<20||bytes.toString("base64")!==encoded||bytes.readUInt16BE(0)!==0xffd8||bytes.readUInt16BE(bytes.length-2)!==0xffd9)throw bad();
  try{
    const image=PDFDocument.prototype.openImage.call({_imageCount:0,_imageRegistry:{}},bytes);
    if(!Number.isInteger(image.width)||!Number.isInteger(image.height)||image.width<1||image.height<1||image.width>640||image.height>240||image.bits!==8||!["DeviceRGB","DeviceGray"].includes(image.colorSpace))throw bad();
  }catch(_err){throw bad();}
  return value;
}
module.exports={cleanSignature};
