"use strict";
const fs=require("node:fs");
const assert=require("node:assert/strict");
const vm=require("node:vm");
const html=fs.readFileSync("public/admin.html","utf8");
const admin=fs.readFileSync("public/assets/js/admin-product-enhancements.js","utf8");
const css=fs.readFileSync("public/assets/css/admin-product-enhancements.css","utf8");
const products=fs.readFileSync("services/store/products.js","utf8");
const storefront=fs.readFileSync("public/assets/js/storefront.js","utf8");
const seo=require("../services/store/advanced-seo");
const template=fs.readFileSync("public/index.html","utf8");
let checks=0;
function verify(name,fn){fn();checks++;console.log("PASS product SEO:",name);}
verify("Admin enhancement scripts parse and are loaded last",()=>{
  for(const file of ["admin-product-enhancements.js","admin.js","storefront.js"])
    new vm.Script(fs.readFileSync("public/assets/js/"+file,"utf8"),{filename:file});
  assert.ok(html.includes("admin-product-enhancements.css?v=20261222-lens1"));
  assert.ok(html.includes("admin-product-enhancements.js?v=20261223-audit1"));
  assert.ok(html.indexOf("admin-final.js")<html.indexOf("admin-product-enhancements.js"));
});
verify("SEO fields are editable, saved as form data and no highlights added",()=>{
  for(const field of ["seoTitle","seoDescription","slug"])assert.ok(admin.includes('name="'+field+'"'));
  assert.ok(products.includes("...seo,"));
  assert.ok(products.includes("Object.assign(product, seo)"));
  assert.ok(!admin.includes("productHighlights"));
});
verify("Product slugs are validated and uniqueness checked on create and edit",()=>{
  assert.ok(products.includes("assertUniqueProductSlug(product.slug, product.id)"));
  assert.equal(products.split("await assertUniqueProductSlug").length-1,2);
  assert.ok(products.includes("SEO URL slug must contain only lowercase"));
});
verify("Colour-link select cannot grow the page",()=>{
  assert.ok(css.includes("#productForm #colorProductLinks select"));
  assert.ok(css.includes("max-width:100%!important"));
  assert.ok(css.includes("grid-template-columns:minmax(0,1fr)"));
});
verify("Compact product rows preserve actions and pointer reorder",()=>{
  assert.ok(css.includes("min-height:62px!important"));
  for(const button of ["moveProductUp","moveProductDown","editProduct","toggleProduct","deleteProduct","dragProductHandle"])
    assert.ok(fs.readFileSync("public/assets/js/admin.js","utf8").includes(button));
  for(const hook of ["pointerdown","pointermove","pointerup","pointercancel","/api/admin/products/reorder"])
    assert.ok(admin.includes(hook));
});
verify("SEO rendering escapes injected metadata and produces product canonical",()=>{
  const rendered=seo.renderSEO(template,{
    title:'AERLON <test>',description:'Made & designed',ogTitle:'AERLON <test>',ogDescription:'Made & designed',ogImage:''
  },{canonical:"https://aerlon.in/product/mocha-print",type:"product"});
  assert.ok(rendered.includes('https://aerlon.in/product/mocha-print'));
  assert.ok(rendered.includes('AERLON &lt;test&gt;'));
  assert.ok(rendered.includes('content="product"'));
  assert.ok(!rendered.includes('<title>AERLON <test></title>'));
});
verify("Product deep links and share links use configured slug",()=>{
  assert.ok(storefront.includes("location.pathname.startsWith('/product/')"));
  assert.ok(storefront.includes("product.seoTitle"));
  assert.ok(storefront.includes("product.seoDescription"));
  assert.ok(storefront.includes("new URL('/product/'+encodeURIComponent(selectedProduct.slug)"));
});
async function routeTest(){
  const handlers={};
  const app={get:(route,...functions)=>{handlers[route]=functions.at(-1)},put:()=>{}};
  const product={id:"p42",name:"Mocha Shirt",seoTitle:"Mocha Essence AERLON",seoDescription:"Mocha drop-shoulder shirt",slug:"mocha-shirt",image:"https://example.com/mocha.png",active:true};
  let calls=0;
  const pool={query:async(sql,params)=>{
    calls++;
    if (sql.includes("store_settings")) return {rows:[]};
    if (sql.includes("data->>'slug'")) assert.equal(params[0],"mocha-shirt");
    else assert.equal(params[0],"p42");
    return {rows:[{data:product}]};
  }};
  seo(app,{pool,requireAdmin:()=>{},requireOwner:()=>{},audit:()=>{}},"public/index.html");
  const res={code:200,headers:{},status(s){this.code=s;return this},set(k,v){this.headers[k]=v;return this},type(v){this.contentType=v;return this},send(body){this.body=body;return this}};
  await handlers["/product/:slug"]({params:{slug:"mocha-shirt"}},res,err=>{throw err});
  assert.equal(calls,1);
  assert.equal(res.code,200);
  assert.ok(res.body.includes("Mocha Essence AERLON"));
  assert.ok(res.body.includes('href="https://aerlon.in/product/mocha-shirt"'));
  assert.ok(res.body.includes('https://example.com/mocha.png'));
  const uploadedPath = "/product-media/" + "a".repeat(64) + ".webp";
  Object.assign(product, { image: "", images: [uploadedPath], seoDescription: "Mocha\n   drop-shoulder\tshirt" });
  await handlers["/product/:slug"]({params:{slug:"mocha-shirt"}},res,err=>{throw err});
  assert.ok(res.body.includes('property="og:image" content="https://aerlon.in' + uploadedPath + '"'));
  assert.ok(res.body.includes('name="twitter:image" content="https://aerlon.in' + uploadedPath + '"'));
  assert.ok(res.body.includes('name="description" content="Mocha drop-shoulder shirt"'));

  Object.assign(product, { image: "//other.example/tracker.png", images: ["javascript:alert(1)", uploadedPath] });
  await handlers["/product/:slug"]({params:{slug:"mocha-shirt"}},res,err=>{throw err});
  assert.ok(res.body.includes('property="og:image" content="https://aerlon.in' + uploadedPath + '"'));
  assert.ok(!res.body.includes("other.example/tracker.png"));
  assert.ok(!res.body.includes("javascript:alert(1)"));
  await handlers["/"]({query:{product:"p42"}},res);
  assert.ok(res.body.includes('rel="canonical" href="https://aerlon.in/product/mocha-shirt"'));
  Object.assign(product, {slug:""});
  await handlers["/"]({query:{product:"p42"}},res);
  assert.ok(res.body.includes('rel="canonical" href="https://aerlon.in/?product=p42"'));
  assert.ok(res.body.includes('property="og:title" content="Mocha Essence AERLON"'));
  assert.ok(res.body.includes('property="og:image"'));
  Object.assign(product, {active:false});
  await handlers["/"]({query:{product:"p42"}},res);
  assert.equal(res.code,404);
  assert.ok(!res.body.includes('rel="canonical" href="https://aerlon.in/"'));
  assert.ok(!res.body.includes("Mocha Essence AERLON"));
  const beforeInvalid = calls;
  await handlers["/"]({query:{product:["p42","p43"]}},res);
  assert.equal(res.code,404);
  assert.equal(calls,beforeInvalid,"invalid ID shape should avoid a database query");
  res.code=200;
  await handlers["/"]({query:{}},res);
  assert.equal(res.code,200);
  assert.ok(res.body.includes('rel="canonical" href="https://aerlon.in/"'));
  console.log("PASS product SEO: slug and legacy share URLs, image previews, and inactive-product exclusion");
}
routeTest().then(()=>console.log((checks+1)+"/8 SEO/admin regression checks passed.")).catch(err=>{console.error(err);process.exitCode=1});

require("./qa-search");
