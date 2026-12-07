"use strict";
const assert=require("node:assert/strict");
const express=require("express");
const register=require("../services/store/newsletter");
const crypto=require("node:crypto");
const realFetch=global.fetch;
(async()=>{
 const sent=[],deliveries=new Map(),subscribers=new Map([["qa@example.test","subscribed"],["optout@example.test","unsubscribed"]]);
 process.env.SESSION_SECRET="qa-only-test-secret";process.env.RESEND_API_KEY="qa-only-test-key";process.env.MARKETING_FROM="AERLON <qa@example.test>";
 delete process.env.GMAIL_APP_PASSWORD;delete process.env.SMTP_PASS;delete process.env.EMAIL_PASS;
 const app=express();app.use(express.json());
 const pool={query:async(sql,args)=>{
   const [campaign,email,status]=args||[];
   const eligible=()=>[...subscribers].filter(([mail,state])=>state==="subscribed"&&!deliveries.has(campaign+mail)).map(([email])=>({email,id:email==="qa@example.test"?"1":"2"}));
   if(sql.startsWith("SELECT email,status,provider_event"))return {rows:[{email:"qa@example.test",status:"sent",provider_event:"accepted"}]};
   if(sql.startsWith("SELECT COUNT"))return {rows:[{count:eligible().length}]};
   if(sql.startsWith("SELECT n.email"))return {rows:eligible()};
   if(sql.includes("INSERT INTO newsletter_deliveries")){const key=campaign+email;if(subscribers.get(email)!=="subscribed"||deliveries.has(key))return {rowCount:0};deliveries.set(key,"sending");return {rowCount:1};}
   if(sql.startsWith("UPDATE newsletter_deliveries")){deliveries.set(campaign+email,status);return {};}
   if(sql.startsWith("UPDATE newsletter_subscribers")){subscribers.set(campaign==="1"?"qa@example.test":"optout@example.test","unsubscribed");return {};}
   throw Error(sql);
 }};
 register(app,{pool,requireAdmin:(q,r,n)=>q.headers.authorization==="qa-admin"?n():r.sendStatus(401),requireOwner:(q,r,n)=>q.headers["x-owner"]==="yes"?n():r.sendStatus(403)});
 const server=app.listen(0,"127.0.0.1");await new Promise(r=>server.once("listening",r));
 const base="http://127.0.0.1:"+server.address().port;
 global.fetch=async(url,opts)=>{assert.equal(url,"https://api.resend.com/emails");sent.push(JSON.parse(opts.body));return {ok:true,json:async()=>({id:"qa-provider-id"})};};
 try{
  const headers={"Content-Type":"application/json",authorization:"qa-admin","x-owner":"yes"};
  const body=JSON.stringify({subject:"QA collection",message:"QA only",confirmed:true});
  const send=(h=headers,b=body)=>realFetch(base+"/api/admin/newsletter/send",{method:"POST",headers:h,body:b});
  assert.equal((await send({"Content-Type":"application/json"})).status,401);
  assert.equal((await send({...headers,"x-owner":"no"})).status,403);
  assert.equal((await send(headers,JSON.stringify({subject:"QA",message:"QA",confirmed:false}))).status,400);
  assert.deepEqual(await (await send()).json(),{sent:1,failed:0,remaining:0});
  assert.deepEqual(await (await send()).json(),{sent:0,failed:0,remaining:0});
  assert.equal(sent.length,1);assert.deepEqual(sent[0].to,["qa@example.test"]);assert.ok(sent[0].headers["List-Unsubscribe"]);assert.ok(sent[0].html.includes("https://aerlon.in/favicon.png"));assert.ok(sent[0].html.includes("Unsubscribe from marketing emails"));
  assert.equal((await realFetch(base+"/api/admin/newsletter/deliveries")).status,401);
  assert.equal((await realFetch(base+"/api/admin/newsletter/deliveries",{headers:{...headers,"x-owner":"no"}})).status,403);
  assert.equal((await (await realFetch(base+"/api/admin/newsletter/deliveries",{headers})).json()).deliveries[0].provider_event,"accepted");
  const url=new URL(sent[0].text.match(/https:\/\/aerlon\.in\/newsletter\/unsubscribe\?token=\S+/)[0]);
  assert.equal((await realFetch(base+url.pathname+url.search)).status,200);
  assert.equal(subscribers.get("qa@example.test"),"subscribed","GET must never unsubscribe");
  const unsubscribe=await realFetch(base+url.pathname,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({token:url.searchParams.get("token")})});
  assert.equal(unsubscribe.status,200);assert.equal(subscribers.get("qa@example.test"),"unsubscribed");
  assert.equal((await realFetch(base+url.pathname+"?token=invalid")).status,400);
  assert.deepEqual(await (await send(headers,JSON.stringify({subject:"Another collection",message:"New pieces",confirmed:true}))).json(),{sent:0,failed:0,remaining:0});
  await require("./qa-newsletter-delivery")();
  console.log("PASS newsletter: owner-only, explicit confirmation, consent, deduplication, signed unsubscribe, no live email");
 }finally{global.fetch=realFetch;server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
