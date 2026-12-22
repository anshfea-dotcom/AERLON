"use strict";
const assert=require("node:assert/strict");
const {PassThrough}=require("node:stream");
const render=require("../services/store/invoice-pdf");
const register=require("../services/store/invoices");
const {cleanSignature}=require("../services/store/invoice-signature");
const {parseGSTRequest}=require("../services/store/gst-invoices");
const signature="data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAeAFADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD3+uL8JfEBfE+vXemSaZJYj7OL3TpHdib608xoxNtKAxgkKQG5IcEcc1Y8cSTajb2fhS0Miz647RTyID+5s1ANw+djKCVIjGcfNKpzxWf8Q9KbTdG0zxNottGt34Wf7RFbx7UVrTbtnhGflQGMZztJGzCjJoA7yiq9hfW+p6dbX9nJ5lrdRJNC+0jcjAFTg8jII61Hquq2Oh6XcanqdzHbWdum+WV+ij+ZJOAAOSSAMk0AGq6rY6Hpdxqep3MdtZ26b5ZX6KP5kk4AA5JIAyTUej65pfiCze70i/gvbdJXhaSF9wDqcEfyI9QQRkEE+d6VpV98VNUt/EfiO2ktvCtu/maRo0vW6Pa4nHQgj7q9CD3UkybniL4epPqMniHwrd/2D4lEUircQIvk3JY7iJ0KkPk5+bGQSGO7aoAB3FFcPoHxA365N4Z8V28Gja/Fs8oGbMF+rYUPAzYzls4Q5btyQwXuKACiiigDn9J0O4j8Uaxr+peQ11cbLWyEZD+TaIMhd2xSGZ2d2GWH3Bk7a6CiigDyfSvE+l/CmXXvDOtz+Tp9lnUNGVeXmtpWOYUHJLJJuGXbLZLcKpIuaB4RvvGOqL4t8fWUZJQrpmgzLvisom/ikUjDSsMZyOOMgEKsfYal4S0jV/Eum69fwyT3emowtkeQmJGJB37DxvGOD9M5KqV3KACiiigDL1/w5pHinS203WrGO7tC4fYxKlWHQqykFT1GQRwSOhNc/wCG9J8X+HNZj0u41OPXPDrpNKt7euwvbdtw2RsckSjB64H8XKhVVu0ooAKKKKAP/9k=";

const seller={legalName:"AERLON Sample Company",address:"Sample Registered Address, India",email:"billing@example.invalid",note:"Thank you for your purchase."};
const items=[{name:"AERLON Printed Short Kurti",quantity:1,unitPrice:1299,color:"White / Black",size:"M"},{name:"AERLON Relaxed Shirt",quantity:1,unitPrice:1599,color:"Black",size:"L"}];
const commercial={invoiceNumber:"AER-2026-000001",orderId:"ORDER-001",createdAt:"2026-11-28T12:00:00Z",seller,customer:{name:"Sample Customer",address:"Sample House",city:"Sample City"},items,subtotal:2898,discount:0,shipping:0,total:2898,paymentMethod:"UPI",paymentStatus:"paid"};
const gst={type:"gst_tax_invoice",invoiceNumber:"G26-27-000001",createdAt:"2026-11-28T12:00:00Z",orderId:"ORDER-002",seller:{...seller,gstin:"09ABCDE1234F1Z5"},buyer:{name:"Sample Customer",address:"Sample Buyer Address"},placeOfSupplyName:"Uttar Pradesh",placeOfSupplyCode:"09",taxType:"intra",items:[{name:"AERLON Short Kurti",quantity:1,gstRate:5,hsn:"6104",taxablePaisa:120000,cgstPaisa:3000,sgstPaisa:3000,igstPaisa:0,taxPaisa:6000,grossPaisa:126000}],taxablePaisa:120000,cgstPaisa:3000,sgstPaisa:3000,igstPaisa:0,totalPaisa:126000};
function pdfSnapshot(fn,snapshot){
  return new Promise((resolve,reject)=>{
    const res=new PassThrough();res.headers={};
    res.set=function(k,v){if(typeof k==="string")this.headers[k]=v;else Object.assign(this.headers,k);return this};
    res.status=function(code){this.statusCode=code;return this};
    const chunks=[];res.on("data",c=>chunks.push(c));res.on("error",reject);
    res.on("end",()=>resolve({headers:res.headers,bytes:Buffer.concat(chunks)}));
    fn(snapshot,res);
  });
}
async function checkRendering(){
  for(const [fn,snapshot] of [[render.renderCommercial,commercial],[render.renderGST,gst]]){
    const {bytes,headers}=await pdfSnapshot(fn,snapshot);
    assert.equal(bytes.subarray(0,5).toString(),"%PDF-");
    assert.match(bytes.subarray(-100).toString(),/%%EOF/);
    assert.ok(bytes.length>2500,"PDF should contain substantial content");
    assert.match(headers["Content-Disposition"],/AERLON/);
    assert.equal(headers["Cache-Control"],"no-store");
  }
  assert.equal(cleanSignature(signature),signature);
  for(const value of ["https://example.invalid/signature.jpg","data:image/svg+xml;base64,AAAA","data:image/jpeg;base64,AAAA",signature+"AAAA"]){assert.throws(()=>cleanSignature(value),/valid signature/);}
  const signed={...commercial,seller:{...seller,signature}};
  const signedPDF=await pdfSnapshot(render.renderCommercial,signed);
  assert.match(signedPDF.bytes.toString(),/\/Subtype \/Image/);
  assert.equal((signedPDF.bytes.toString().match(/\/Type \/Page\b/g)||[]).length,1);
  const gstSigned=await pdfSnapshot(render.renderGST,{...gst,seller:{...gst.seller,signature}});
  assert.match(gstSigned.bytes.toString(),/\/Subtype \/Image/);
  const captured=parseGSTRequest({buyerName:"Buyer",buyerAddress:"Test address",placeOfSupplyName:"Uttar Pradesh",placeOfSupplyCode:"09",lines:[{hsn:"6104",rate:5,gross:1260}]},{id:"SYN",items:[{name:"Garment",quantity:1}],total:1260},{...gst.seller,signature});
  assert.equal(captured.seller.signature,signature);
  const many={...commercial,items:Array.from({length:22},(_,i)=>({...items[0],name:"AERLON Garment "+i}))};
  const result=await pdfSnapshot(render.renderCommercial,many);
  assert.ok(result.bytes.length>4000,"Long invoice should create a valid PDF");
}
function createRoute(row){
  let deleted=false,audits=[],transaction=[];
  const routes=new Map();
  const app={get:(url,...handlers)=>routes.set("GET "+url,handlers),post:(url,...handlers)=>routes.set("POST "+url,handlers),put:(url,...handlers)=>routes.set("PUT "+url,handlers),delete:(url,...handlers)=>routes.set("DELETE "+url,handlers)};
  const client={
    async query(sql){
      transaction.push(sql);
      if(sql.includes("SELECT id,order_id,data"))return {rowCount:row?1:0,rows:row?[row]:[]};
      if(sql.startsWith("DELETE FROM invoices"))deleted=true;
      return {rowCount:1,rows:[]};
    },release(){}
  };
  const pool={connect:async()=>client};
  const requireAdmin=()=>{},requireOwner=()=>{},requirePermission=()=>()=>{};
  const audit=async(_session,event,meta)=>audits.push({event,meta});
  register(app,{pool,getOrder:async()=>null,requireAdmin,requireOwner,requirePermission,cleanText:v=>String(v||""),audit});
  const handlers=routes.get("DELETE /api/admin/invoices/:id");
  assert.equal(handlers[0],requireAdmin);
  assert.equal(handlers[1],requireOwner);
  return {deleted:()=>deleted,audits,transaction,handler:handlers.at(-1)};
}
async function callDelete(route,invoiceNumber){
  let code=200,payload,reported;
  const req={params:{id:"1"},body:{confirmInvoiceNumber:invoiceNumber},adminSession:{role:"owner"}};
  const res={status(n){code=n;return this},set(){return this},json(x){payload=x;return this}};
  await route.handler(req,res,e=>{reported=e});
  if(reported)throw reported;
  return {code,payload};
}
async function checkDeleteGuard(){
  const record={id:1,order_id:"ORDER-001",data:commercial};
  const wrong=createRoute(record),mismatch=await callDelete(wrong,"WRONG");
  assert.equal(mismatch.code,400);assert.equal(wrong.deleted(),false);
  const gstr=createRoute({...record,data:gst}),denied=await callDelete(gstr,gst.invoiceNumber);
  assert.equal(denied.code,409);assert.equal(gstr.deleted(),false);
  const gstSeller=createRoute({...record,data:{...commercial,seller:{...seller,gstin:"09ABCDE1234F1Z5"}}});
  assert.equal((await callDelete(gstSeller,commercial.invoiceNumber)).code,409);
  assert.equal(gstSeller.deleted(),false);
  const ok=createRoute(record),success=await callDelete(ok,commercial.invoiceNumber);
  assert.equal(success.code,200);assert.equal(success.payload.ok,true);
  assert.equal(ok.deleted(),true);
  assert.equal(ok.audits[0].event,"invoice.deleted");
  assert.ok(!ok.transaction.some(x=>x.includes("DELETE FROM orders")),"Must never delete orders");
}
(async()=>{await checkRendering();await checkDeleteGuard();console.log("AERLON champagne invoice PDF and deletion guard QA passed");})().catch(e=>{console.error(e);process.exitCode=1});
