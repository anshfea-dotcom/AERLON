"use strict";
const { publicError } = require("./safe-errors");

// A missing property means an older admin client or an unrelated partial edit.
module.exports = function garmentFields(body) {
  const fields={};
  for(const [key,limit] of Object.entries({
    fabric:160, fit:80, washCare:240, sizeNotes:240, fabricGsm:4, weave:80,
    neckline:80, sleeve:80, closure:80, construction:200
  })){
    if(!Object.hasOwn(body,key))continue;
    const text=body[key];
    if(typeof text!=="string"||text.length>limit)throw publicError("Check the garment details and field lengths.");
    fields[key]=text.trim().replace(/\s+/g," ");
  }
  if(fields.fabricGsm && !/^[1-9][0-9]{0,3}$/.test(fields.fabricGsm))
    throw publicError("Enter a positive whole number for fabric weight in GSM.");
  if(Object.hasOwn(body,"photoDescriptions")){
    let descriptions = body.photoDescriptions;
    if(typeof descriptions==="string"){
      try{descriptions=JSON.parse(descriptions);}catch{throw publicError("Check photo descriptions.");}
    }
    if(!Array.isArray(descriptions)||descriptions.length>12)throw publicError("Use up to 12 photo descriptions.");
    fields.photoDescriptions=descriptions.map(row=>{
      if(typeof row?.url!=="string"||!row.url.trim()||row.url.length>1000||
         typeof row.text!=="string"||row.text.length>160)throw publicError("Check the photo and its description.");
      return {url:row.url.trim(),text:row.text.trim().replace(/\s+/g," ")};
    }).filter(row=>row.text);
  }
  if(!Object.hasOwn(body,"garmentMeasurements"))return fields;
  let rows=body.garmentMeasurements;
  if(typeof rows==="string"){
    try{rows=JSON.parse(rows)}catch{throw publicError("Check the measurement rows.")}
  }
  if(!Array.isArray(rows)||rows.length>30)throw publicError("Enter up to 30 garment sizes.");
  const seen=new Set();
  function inches(n){
    if(typeof n!=="number"||!Number.isFinite(n)||n<=0||n>120||Math.abs(n*100-Math.round(n*100))>1e-7)
      throw publicError("Enter positive measurements in inches with up to two decimal places.");
    return n;
  }
  fields.garmentMeasurements=rows.map(row=>{
    const size=typeof row?.size==="string"?row.size.trim().replace(/\s+/g," "):"";
    if(!size||size.length>30||seen.has(size.toLowerCase()))throw publicError("Enter each size once in the garment chart.");
    seen.add(size.toLowerCase());
    return {size,width:inches(row.width),length:inches(row.length)};
  });
  return fields;
};
