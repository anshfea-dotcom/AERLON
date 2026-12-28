"use strict";
const crypto=require("node:crypto");
const ID=/^[a-zA-Z0-9_-]{1,100}$/;
const EVENTS=new Set(["sent","delivered","delivery_delayed","bounced","complained","opened","clicked","failed","suppressed","queued","scheduled","canceled"]);
const eventName=value=>EVENTS.has(value)?value:"unknown";
const campaignHash=(subject,message)=>crypto.createHash("sha256").update(JSON.stringify([subject,message])).digest("hex");
const suffix="\n\nExplore AERLON: https://aerlon.in\n\nUnsubscribe: https://aerlon.in/newsletter/unsubscribe?token=";
const delay=()=>new Promise(resolve=>setTimeout(resolve,600));
function hashFromEmail(mail){
  if(typeof mail?.subject!=="string"||typeof mail?.text!=="string")return null;
  const split=mail.text.lastIndexOf(suffix);
  if(split<0||! /^[0-9]{1,19}\.[A-Za-z0-9_-]+$/.test(mail.text.slice(split+suffix.length)))return null;
  return campaignHash(mail.subject,mail.text.slice(0,split));
}
function matchesRecipient(mail,row){
  return Array.isArray(mail.to)&&mail.to.length===1&&String(mail.to[0]).toLowerCase()===String(row.email).toLowerCase();
}
function matchesTime(mail,row){
  const delta=Date.parse(mail.created_at)-Date.parse(row.created_at);
  return Number.isFinite(delta)&&delta>=-10000&&delta<=5*60*1000;
}
function createDeliveryTracker(pool,{fetcher=(...args)=>fetch(...args),pause=delay}={}){
  let inFlight=null;
  async function refresh(){
    if((process.env.AERLON_STAGE==="staging"||process.env.AERLON_EMAIL_MODE==="password-reset-only"))return {checked:0,warning:"Delivery tracking is disabled in this deployment."};
    const key=process.env.RESEND_API_KEY;
    if(!key)return {checked:0,warning:"Resend not configured; delivery confirmation is unavailable."};
    const rows=(await pool.query(`SELECT campaign,email,status,provider_id,provider_event,created_at
      FROM newsletter_deliveries WHERE status='sent' AND (provider_id IS NULL OR provider_event IS NULL OR provider_event NOT IN ('delivered','opened','clicked','bounced','complained','suppressed','failed'))
      ORDER BY created_at DESC LIMIT 15`)).rows;
    if(!rows.length)return {checked:0,warning:null};
    let calls=0,checked=0,warning=null;
    async function get(path){
      if(calls++)await pause();
      const response=await fetcher("https://api.resend.com/emails"+path,{headers:{Authorization:"Bearer "+key},signal:AbortSignal.timeout(4000)});
      if(!response.ok){
        const err=new Error("provider_read");
        err.httpStatus=response.status;throw err;
      }
      return response.json();
    }
    try{
      let list=[];
      if(rows.some(row=>!row.provider_id)){
        list=(await get("?limit=100")).data;
        if(!Array.isArray(list))throw Error("provider_response");
      }
      for(const row of rows){
        let mail;
        if(row.provider_id&&ID.test(row.provider_id)){
          mail=await get("/"+encodeURIComponent(row.provider_id));
          if(!matchesRecipient(mail,row)||mail.id!==row.provider_id)continue;
        }else{
          // Legacy sends lack a provider ID. Only associate an exact campaign hash,
          // single recipient and timestamp match; never guess or resend.
          const candidates=list.filter(item=>ID.test(item.id||"")&&matchesRecipient(item,row)&&matchesTime(item,row));
          if(candidates.length!==1)continue;
          const candidate=await get("/"+encodeURIComponent(candidates[0].id));
          if(!matchesRecipient(candidate,row)||!matchesTime(candidate,row)||hashFromEmail(candidate)!==row.campaign)continue;
          mail=candidate;
        }
        if(!ID.test(mail.id||""))continue;
        const event=eventName(mail.last_event);
        await pool.query("UPDATE newsletter_deliveries SET provider_id=$3,provider_event=$4,provider_checked_at=NOW() WHERE campaign=$1 AND email=$2 AND status='sent'",[row.campaign,row.email,mail.id,event]);
        checked++;
      }
    }catch(err){
      warning=[401,403].includes(err.httpStatus)?"Resend API key does not allow reading delivery events; check the Resend Emails dashboard.":err.httpStatus===429?"Resend rate limit reached; refresh again later.":"Delivery status could not be refreshed; accepted emails are not automatically resent.";
    }
    return {checked,warning};
  }
  return {refresh(){if(!inFlight)inFlight=refresh().finally(()=>{inFlight=null;});return inFlight;}};
}
module.exports={createDeliveryTracker,campaignHash,hashFromEmail,eventName,ID};
