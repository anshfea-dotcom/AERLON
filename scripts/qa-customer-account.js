"use strict";
const assert=require("node:assert/strict");
const express=require("express");
const {cleanText}=require("../services/catalogue/catalogue");
const register=require("../services/store/customer-account");
const registerAddresses=require("../services/store/customer-addresses");
const users=new Map([["a",{id:"a",name:"Buyer A",email:"a@example.test",phone:"9876543210",profile_preferences:{}}],["b",{id:"b",name:"Buyer B",email:"b@example.test",phone:"9876543211",profile_preferences:{}}]]);
const addresses=new Map(), newsletters=new Map();
const pool={async query(sql,args=[]){
  let u=users.get(args[0]);
  if(sql.includes("user_sessions"))return {rows:args[0]==="expired"?[]:[{remaining:100000}]};
  if(sql.includes("FROM customers c LEFT JOIN"))return {rows:u?[{...u,marketing:newsletters.get(u.email)==="subscribed"}]:[]};
  if(sql.startsWith("UPDATE customers SET name")){if(!u)return {rowCount:0};u.name=args[1]??u.name;Object.assign(u.profile_preferences,JSON.parse(args[2]));return {rowCount:1};}
  if(sql.includes("INSERT INTO newsletter_subscribers")){if(!u)return {rowCount:0};newsletters.set(u.email,args[1]);return {rowCount:1,rows:[{status:args[1]}]};}
  if(sql.includes("FROM orders o JOIN customers")){assert.match(sql,/email.*lower\(c.email\).*phone.*c.phone/s);return {rows:args[0]==="a"?[{data:{id:"order-a",statusHistory:[{status:"confirmed",at:"2026-12-10T00:00:00Z",by:"staff",reason:"private"}],items:[{id:"shirt",name:"Shirt",quantity:1,color:"Black"}],total:999},invoice:false}]:[]};}
  if(sql.includes("FROM invoices i JOIN orders")){assert.match(sql,/email.*lower\(c.email\).*phone.*c.phone/s);return {rowCount:0,rows:[]};}
  if(sql==="BEGIN"||sql==="ROLLBACK"||sql==="COMMIT"||sql.includes("FOR UPDATE"))return {rowCount:1,rows:[]};
  if(sql.startsWith("SELECT id FROM customer_addresses"))return {rowCount:addresses.get(args[0])?.customer_id===args[1]?1:0};
  if(sql.startsWith("UPDATE customer_addresses SET is_default")){for(const a of addresses.values())if(a.customer_id===args[1])a.is_default=a.id===args[0];return {rowCount:1};}
  throw Error("Unexpected query: "+sql);
},async connect(){return {...this,release(){}}}};
const app=express();app.use(express.json());app.use((req,res,next)=>{const id=req.get("x-test-user");req.sessionID=id;req.session=id?{customer:{id,issuedAt:Date.now()-1000}}:{};next()});
register(app,{pool,cleanText});registerAddresses(app,{pool,cleanText});
app.use((e,req,res,next)=>{console.error(e);res.status(500).json({error:"Test error"})});
(async()=>{const server=app.listen(0,"127.0.0.1");await new Promise(r=>server.once("listening",r));const base="http://127.0.0.1:"+server.address().port;
async function call(path,method="GET",user="a",body){const r=await fetch(base+path,{method,headers:{"Content-Type":"application/json",...(user?{"x-test-user":user}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});assert.equal(r.headers.get("cache-control"),"no-store");return {status:r.status,data:await r.json()}}
try{
  assert.equal((await call("/api/customer/profile","GET",null)).status,401);
  assert.equal((await call("/api/customer/profile","GET","expired")).status,401);
  let r=await call("/api/customer/profile","PATCH","a",{name:"New Name",size:"XL",theme:"dark"});assert.equal(r.status,200);assert.equal(r.data.user.name,"New Name");assert.equal(r.data.user.size,"XL");assert.equal((await call("/api/customer/profile","GET","b")).data.user.name,"Buyer B");
  for(const payload of [{id:"b",name:"Attack"},{email:"b@example.test"},{phone:"9876543211"},{size:"bad"},{avatar:"data:text/html;base64,AAAA"}])assert.equal((await call("/api/customer/profile","PATCH","a",payload)).status,400);
  assert.equal((await call("/api/customer/notifications","PATCH","a",{marketing:true})).data.marketing,true);
  assert.equal((await call("/api/customer/notifications","PATCH","a",{marketing:false})).data.marketing,false);
  assert.equal((await call("/api/customer/notifications","PATCH","a",{marketing:"true"})).status,400);
  assert.equal((await call("/api/customer/orders","GET","b")).data.orders.length,0);
  const ownOrder=(await call("/api/customer/orders","GET","a")).data.orders[0];
  assert.equal(ownOrder.id,"order-a");
  assert.deepEqual(ownOrder.history,[{status:"confirmed",at:"2026-12-10T00:00:00.000Z"}]);
  assert.equal(ownOrder.items[0].productId,"shirt");
  assert.equal((await call("/api/customer/orders/order-a/invoice","GET","b")).status,404);
  const id="00000000-0000-4000-8000-000000000001";addresses.set(id,{id,customer_id:"a",is_default:false});
  assert.equal((await call("/api/customer/addresses/"+id+"/default","PATCH","b",{})).status,404);assert.equal(addresses.get(id).is_default,false);
  assert.equal((await call("/api/customer/addresses/"+id+"/default","PATCH","a",{})).status,200);assert.equal(addresses.get(id).is_default,true);
  console.log("PASS customer account: expired/guest access, owner-only profile updates, field allowlist, marketing consent, isolated orders and invoices, default address ownership");
}finally{server.close()}})().catch(e=>{console.error(e);process.exitCode=1});
