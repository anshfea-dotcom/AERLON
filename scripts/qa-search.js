"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs");
const register=require("../services/store/advanced-seo");
const schema=require("../public/assets/js/product-seo");
const handlers={};
const app={get:(route,...f)=>handlers[route]=f.at(-1),put(){}};
const p={id:"test1",name:"Shirt </script><i>",price:1000,salePrice:899,slug:"shirt",stock:1,
  image:"/product-media/cover.webp?v=2&size=4",images:["//other.invalid/image","/second.webp"]};
const rows=[{id:p.id,data:p,available:false,summary:{count:2,average:4.5}},
  {id:"test2",data:{...p,id:"test2",slug:""}},
  {id:"test3",data:{...p,slug:"secret",previewOnly:true}},
  {id:"test4",data:{...p,slug:"deleted",active:false}}];
const pool={async query(sql,params){return {rows:params?rows.filter(r=>r.id===params[0]||r.data.slug===params[0]):rows}}};
register(app,{pool},"public/index.html");
const res={status(c){this.code=c;return this},set(){return this},type(){return this},send(body){this.body=body}};
(async()=>{
 assert.match(fs.readFileSync("public/robots.txt","utf8"),/Sitemap: https:\/\/aerlon.in\/product-sitemap.xml/);
 await handlers["/product-sitemap.xml"]({},res);
 assert.equal(res.body.match(/<loc>/g).length,2);
 assert.match(res.body,/product\/shirt/);
 assert.match(res.body,/\?product=test2/);
 assert.ok(res.body.includes("v=2&amp;size=4"));
 assert.doesNotMatch(res.body,/secret|deleted|other.invalid/);
 for(const [route,req] of [["/product/:slug",{params:{slug:"shirt"}}],["/",{query:{product:"test1"}}]]){
   await handlers[route](req,res,e=>{throw e});
   const match=res.body.match(/id="aerlonProductSchema">([^<]+)<\/script>/);
   const entry=JSON.parse(match[1]);
   assert.equal(entry.name,p.name);
   assert.equal(entry.offers.price,"899.00");
   assert.equal(entry.offers.availability,"https://schema.org/OutOfStock");
   assert.equal(entry.url,"https://aerlon.in/product/shirt");
   assert.equal(entry.aggregateRating.reviewCount,2);
   assert.equal(entry.image.length,2);
   assert.ok(!res.body.includes("</script><i>"));
 }
 assert.equal(schema.product(p,true,{count:0,average:0}).aggregateRating,undefined);
 await handlers["/product/:slug"]({params:{slug:"secret"}},res,e=>{throw e});
 assert.equal(res.code,404);
 console.log("PASS product sitemap, image escaping, server offers, ratings and inactive exclusions");
})();
