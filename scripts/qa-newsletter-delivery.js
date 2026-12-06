"use strict";
const assert=require("node:assert/strict");
const {createDeliveryTracker,campaignHash}=require("../services/store/newsletter-delivery");
module.exports=async()=>{
  const date="2026-12-06T13:00:00Z",subject="Collection",body="QA body";
  const text=body+"\n\nExplore AERLON: https://aerlon.in\n\nUnsubscribe: https://aerlon.in/newsletter/unsubscribe?token=1.signature";
  const campaign=campaignHash(subject,body);
  const emails=[
    {campaign,email:"a@example.test",status:"sent",created_at:date,provider_id:null},
    {campaign,email:"b@example.test",status:"sent",created_at:date,provider_id:"bb"},
    {campaign,email:"c@example.test",status:"sent",created_at:date,provider_id:null}
  ];
  const provider=[
    {id:"aa",to:["a@example.test"],created_at:date,subject,text,last_event:"delivered"},
    {id:"bb",to:["b@example.test"],created_at:date,subject,text,last_event:"bounced"},
    {id:"cc",to:["c@example.test"],created_at:date,subject:"Unrelated password reset",text:"reset",last_event:"delivered"}
  ];
  const updates=[];
  const pool={query:async(sql,args)=>{
    if(sql.startsWith("SELECT"))return {rows:emails};
    assert.match(sql,/UPDATE newsletter_deliveries SET provider_id/);updates.push(args);return {};
  }};
  const tracker=createDeliveryTracker(pool,{pause:async()=>{},fetcher:async(url,options)=>{
    assert.ok(!options.method||options.method==="GET","reconciliation must not send mail");
    if(url.endsWith("?limit=100"))return {ok:true,json:async()=>({data:provider.map(({text,...rest})=>rest)})};
    const id=url.split("/").at(-1);return {ok:true,json:async()=>provider.find(x=>x.id===id)};
  }});
  assert.deepEqual(await tracker.refresh(),{checked:2,warning:null});
  assert.deepEqual(updates,[[campaign,"a@example.test","aa","delivered"],[campaign,"b@example.test","bb","bounced"]]);
  const denied=createDeliveryTracker(pool,{pause:async()=>{},fetcher:async()=>({ok:false,status:403})});
  assert.match((await denied.refresh()).warning,/does not allow reading/);
  console.log("PASS newsletter provider reconciliation: exact campaign match, delivered/bounced, unrelated email excluded, read-only API, restricted key");
};
