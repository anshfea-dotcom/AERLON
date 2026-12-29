"use strict";
const assert=require("node:assert/strict");
const {readCatalogue, cleanText, catalogueResponse}=require("../services/catalogue/catalogue");
const {adminProducts,variantSku,lowStockThreshold}=require("../services/store/stock-policy");

const garment=require("../services/store/garment");
const photo={url:"https://example.test/shirt.jpg",text:"Back view"};
assert.deepEqual(garment({photoDescriptions:JSON.stringify([photo])}).photoDescriptions,[photo]);
assert.throws(()=>garment({photoDescriptions:[{...photo,text:"x".repeat(161)}]}));
assert.ok(!Object.hasOwn(garment({}),"photoDescriptions"));

async function identity() {
  const profile={id:"example",name:"Saved name",email:"audit@example.test",phone:"9000000000"};
  const orders=[
    {...profile,name:"New recipient"}, {...profile,name:"Old recipient"},
    {...profile,phone:"9999999999"}, {...profile,email:"someoneelse@example.test"},
    {email:"",phone:""}
  ].map((customer,i)=>({data:{id:String(i),customer}}));
  const reads=[];
  const pool={async query(sql){
    assert.match(sql,/^(SELECT |WITH page AS )/,"Directory query must be read only");
    assert.doesNotMatch(sql,/\b(INSERT|UPDATE|DELETE|MERGE)\b/i);
    reads.push(sql);
    if(sql.startsWith("WITH page AS "))return {rows:[{...profile,orderCount:2,totalSpent:0}]};
    if(sql.includes("FROM customers c JOIN orders o"))return {rows:orders.slice(0,2).map(r=>r.data)};
    assert.match(sql,/FROM customers/);
    return {rows:[profile],rowCount:1};
  }};
  const handlers={};
  const app=Object.fromEntries(["get","put","post","delete","patch"].map(k=>[k,(path,...fns)=>handlers[k+path]=fns.at(-1)]));
  const repo=require("../services/store/repository")({pool,cleanText});
  require("../services/store/orders")(app,{...repo,pool,requireAdmin:()=>{},requireOwner:()=>{},requirePermission:()=>()=>{}});
  for(let n=0;n<2;n++){
    let result;
    await handlers["get/api/admin/customers"]({}, {json:value=>{result=value;}},e=>{throw e;});
    assert.equal(result.customers[0].name,"Saved name");
    assert.equal(result.customers[0].orders,undefined);
    assert.equal(result.customers[0].orderCount,2);
    await handlers["get/api/admin/customers/:id/orders"]({params:{id:profile.id}}, {json:value=>{result=value;}},e=>{throw e;});
    assert.deepEqual(result.orders.map(order=>order.id),["0","1"]);
  }
  assert.equal(reads.length,4);
  assert.equal(await repo.ensureCustomerRecord(orders[0].data.customer),"example");
  assert.equal(await repo.ensureCustomerRecord(orders[2].data.customer),null);
  assert.equal(await repo.ensureCustomerRecord(orders[3].data.customer),null);
  assert.equal(profile.name,"Saved name");
}
async function stock(){
  const items=[{id:"p1",stock:50},{id:"p2",stock:6},{id:"p3",stock:10}];
  const variants=[{product_id:"p1",size:"L",quantity:22},{product_id:"p1",size:"M",quantity:22},{product_id:"p3",size:"L",quantity:0}];
  let offline=false;
  const pool={async query(sql){
    if(sql.includes("SUM(quantity)"))return {rows:[{product_id:"p1",units:"44"},{product_id:"p3",units:"0"}]};
    if(sql.includes("FROM inventory_variants")){if(offline)throw Error("fixture outage");return {rows:variants};}
    if(sql.includes("FROM product_categories"))return {rows:[]};
    assert.match(sql,/FROM products/);return {rows:items.map(data=>({data}))};
  }};
  const view=products=>products.map(p=>[p.inventoryState,p.stock]);
  const expected=[["tracked",44],["pooled",6],["tracked",0]];
  assert.deepEqual(view((await readCatalogue(pool)).products),expected);
  assert.deepEqual(view(await adminProducts(pool,items)),expected);
  offline=true;
  const failed=await readCatalogue(pool);
  assert.equal(failed.products.length,3);
  assert.ok(failed.products.every(p=>p.stock===0&&p.inventoryState==="unavailable"));
  offline=false;
  assert.deepEqual(view((await readCatalogue(pool)).products),expected);
  assert.equal(items[0].stock,50);
  const data=await readCatalogue(pool);
  const initial=catalogueResponse(data);
  const repeat=catalogueResponse(data,initial.revision);
  assert.equal(repeat.unchanged,true);
  assert.equal(repeat.products,undefined);
  variants[0].quantity--;
  const modified=catalogueResponse(await readCatalogue(pool),initial.revision);
  assert.equal(modified.products[0].stock,43);
  assert.notEqual(initial.revision,modified.revision);
  assert.equal(variantSku("r1",""),"AER-r1");
  assert.equal(variantSku("r2","custom"),"custom");
  assert.notEqual(variantSku("r1"),variantSku("r2"));
  assert.ok(lowStockThreshold()>=1);
}
async function poolDiagnostics() {
  const {createPool}=require("../services/database");
  const original=process.env.DATABASE_URL;
  const {info,error}=console, entries=[];
  try {
    // Synthetic pool events. No client connects to the fixture URL.
    process.env.DATABASE_URL="postgres://localhost/fixture";
    const worker=createPool(1,{worker:true}),node=createPool(1);
    console.info=(...args)=>entries.push(["info",...args]);
    console.error=(...args)=>entries.push(["error",...args]);
    const closed=()=>new TypeError("This socket has been closed.");
    worker.emit("error",closed());
    await Promise.all([worker.end(),node.end()]);
    worker.emit("error",closed());
    worker.emit("error",new TypeError("private fixture detail"));
    worker.emit("error",Object.assign(closed(),{code:"ECONNRESET"}));
    node.emit("error",closed());
    assert.deepEqual(entries.map(row=>row[0]),["error","info","error","error","error"]);
    assert.ok(entries.every(row=>row.length===2 && !String(row[1]).includes("private fixture")));
  } finally {
    console.info=info;
    console.error=error;
    if(original===undefined)delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL=original;
  }
}
Promise.all([identity(),stock()]).then(poolDiagnostics).then(()=>console.log("PASS read-only directory, inventory recovery and Worker pool diagnostics")).catch(e=>{console.error(e);process.exitCode=1;});

