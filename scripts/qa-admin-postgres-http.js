"use strict";
// Full HTTP and real PostgreSQL, using a separate disposable CI database only.
const assert=require("node:assert/strict"), crypto=require("node:crypto"), net=require("node:net"), {spawn}=require("node:child_process"), {Pool}=require("pg");
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const url=new URL(process.env.INVENTORY_TEST_DATABASE_URL||"");
 if(!["localhost","127.0.0.1"].includes(url.hostname)||url.pathname!=="/inventory_test")throw Error("Local CI database required");
 const control=new Pool({connectionString:url.href});
 let db,child;
 try{
  await control.query("CREATE DATABASE admin_qa");
  url.pathname="/admin_qa";url.hostname="localhost";
  db=new Pool({connectionString:url.href});
  const sock=net.createServer();await new Promise(r=>sock.listen(0,"127.0.0.1",r));const port=sock.address().port;await new Promise(r=>sock.close(r));
  const ownerPassword="QA-owner-"+crypto.randomBytes(12).toString("hex");
  child=spawn(process.execPath,["server.js"],{env:{PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:"test",PORT:String(port),DATABASE_URL:url.href,ADMIN_USERNAME:"qa-owner",ADMIN_PASSWORD:ownerPassword,SESSION_SECRET:crypto.randomBytes(32).toString("hex")},stdio:["ignore","pipe","pipe"]});
  let logs="";child.stdout.on("data",b=>{logs+=b});child.stderr.on("data",b=>{logs+=b});
  const base="http://127.0.0.1:"+port;
  let healthy=false;for(let i=0;i<100;i++){if(child.exitCode!==null)throw Error("Test server exited: "+logs);try{if((await fetch(base+"/health")).ok){healthy=true;break;}}catch{}await sleep(200);}
  assert.ok(healthy,"Test server startup: "+logs);
  function client(){
   let cookie="";
   return async(path,method="GET",body,headers={})=>{
    const response=await fetch(base+path,{method,headers:{"Content-Type":"application/json",...(cookie?{Cookie:cookie}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
    for(const c of response.headers.getSetCookie())if(c.startsWith("mc_admin_session="))cookie=c.split(";")[0];
    const data=await response.json().catch(()=>({}));return {status:response.status,data};
   };
  }
  async function login(c,username,password){
   const challenge=await c("/api/admin/login-challenge","POST",{},{"X-Admin-Login":"1"});assert.equal(challenge.status,200);
   return c("/api/admin/login","POST",{username,password},{"X-Admin-Login-Token":challenge.data.token});
  }
  const owner=client();assert.equal((await login(owner,"qa-owner",ownerPassword)).status,200);
  for(const role of ["staff","manager"]){
   const username="qa-"+role,oldPassword="QA-old-"+role+"-123",newPassword="QA-new-"+role+"-456";
   const created=await owner("/api/admin/staff","POST",{username,displayName:"QA "+role,password:oldPassword,role});assert.equal(created.status,201);
   const id=created.data.staff.id;
   const oldClient=client();assert.equal((await login(oldClient,username,oldPassword)).status,200);
   assert.equal((await oldClient("/api/admin/staff/"+id,"PATCH",{password:newPassword})).status,403);
   const reset=await owner("/api/admin/staff/"+id,"PATCH",{password:newPassword});assert.equal(reset.status,200);assert.equal(reset.data.staff.role,role);assert.ok(!reset.data.staff.passwordHash);
   assert.equal((await oldClient("/api/admin/me")).status,401);
   assert.equal((await login(client(),username,oldPassword)).status,401);
   const newClient=client();assert.equal((await login(newClient,username,newPassword)).status,200);assert.equal((await newClient("/api/admin/me")).data.role,role);
  }
  await db.query("INSERT INTO products(id,data) VALUES('qa-product',$1)",[{id:"qa-product",name:"QA Shirt",category:"Shirts",stock:1,price:999,active:true}]);
  await db.query("INSERT INTO inventory_variants(id,product_id,color,size,quantity) VALUES('qa-variant','qa-product','Black','M',1)");
  const rule=await owner("/api/admin/automations","POST",{name:"Out Of Stocks",type:"low_stock",threshold:0});assert.equal(rule.status,201);
  assert.equal((await owner("/api/admin/automations/run","POST",{})).data.created,0);
  await db.query("UPDATE inventory_variants SET quantity=0,updated_at=NOW() WHERE id='qa-variant'");
  const scan=await require("../services/store/advanced-automations").evaluate(db);assert.equal(scan.created,1);
  const stock=await owner("/api/admin/inventory/alerts","GET",undefined,{"X-Admin-Passive":"1"});
  assert.equal(stock.status,200);const stockAlert=stock.data.alerts.find(a=>a.id==="qa-variant");assert.equal(stockAlert.productName,"QA Shirt");assert.equal(stockAlert.quantity,0);assert.ok(stockAlert.updatedAt);
  const history=await owner("/api/admin/automations","GET");assert.equal(history.status,200);const alert=history.data.alerts.find(a=>a.product_id==="qa-product");assert.equal(alert.product_name,"QA Shirt");assert.equal(alert.quantity,0);assert.equal(alert.acknowledged,false);
  assert.equal((await owner("/api/admin/automations/alerts/"+alert.id,"PATCH",{})).status,200);
  assert.equal((await owner("/api/admin/automations","GET")).data.alerts.find(a=>a.id===alert.id).acknowledged,true);
  assert.equal((await require("../services/store/advanced-automations").evaluate(db)).created,0);
  const activity=async()=>String((await db.query("SELECT last_activity FROM user_sessions WHERE sess::jsonb->'admin'->>'role'='owner'")).rows[0].last_activity);
  const before=await activity();await sleep(1200);assert.equal((await owner("/api/admin/inventory/alerts","GET",undefined,{"X-Admin-Passive":"1"})).status,200);assert.equal(await activity(),before,"passive notification must not extend the idle deadline");
  console.log("PASS full HTTP + PostgreSQL: both account resets, login with new passwords, old sessions revoked, owner-only access, stock alert scan, name/quantity join, acknowledge persistence and passive expiry.");
 }finally{
  if(child&&child.exitCode===null){child.kill("SIGTERM");await Promise.race([new Promise(r=>child.once("exit",r)),sleep(5000)]);if(child.exitCode===null)child.kill("SIGKILL");}
  if(db)await db.end();await control.end();
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
