"use strict";
const crypto=require("node:crypto");
const express=require("express");
const nodemailer=require("nodemailer");
const {emailTemplate}=require("./email-branding");
const {createDeliveryTracker,campaignHash,ID}=require("./newsletter-delivery");

module.exports=function registerNewsletter(app,{pool,requireAdmin,requireOwner,newsletterTracker=createDeliveryTracker(pool)}) {
  const shop="https://aerlon.in";
  const secret=()=>process.env.SESSION_SECRET||process.env.ADMIN_PASSWORD;
  const sign=value=>crypto.createHmac("sha256",secret()).update("newsletter:"+value).digest("base64url");
  function tokenFor(id){const value=String(id);return value+"."+sign(value);}
  function verify(token){
    if(!secret()||typeof token!=="string"||token.length>512||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))return null;
    const [value,signature]=token.split("."),expected=sign(value);
    if(signature.length!==expected.length||!crypto.timingSafeEqual(Buffer.from(signature),Buffer.from(expected)))return null;
    return /^[0-9]{1,19}$/.test(value)?value:null;
  }
  function screen(res,content,status=200){
    res.status(status).set({"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}).type("html").send('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AERLON email preferences</title><main style="max-width:460px;margin:60px auto;padding:24px;font:16px/1.5 system-ui"><h1>AERLON.</h1>'+content+'<p><a href="/">Return to the store</a></p></main></html>');
  }
  app.get("/newsletter/unsubscribe",(req,res)=>{
    if(!verify(req.query.token))return screen(res,"<p>This link is invalid.</p>",400);
    screen(res,'<h2>Email preferences</h2><p>Stop receiving new collection and exclusive offer emails?</p><form method="post"><input type="hidden" name="token" value="'+req.query.token+'"><button type="submit">Unsubscribe</button></form>');
  });
  app.post("/newsletter/unsubscribe",express.urlencoded({extended:false,limit:"2kb"}),async(req,res,next)=>{
    try{
      const id=verify(req.body?.token);if(!id)return screen(res,"<p>This link is invalid.</p>",400);
      await pool.query("UPDATE newsletter_subscribers SET status='unsubscribed',updated_at=NOW() WHERE id=$1",[id]);
      screen(res,"<h2>Unsubscribed</h2><p>You will no longer receive AERLON marketing emails. Essential order communications are unaffected.</p>");
    }catch(e){next(e);}
  });
  app.get("/api/admin/newsletter/deliveries",requireAdmin,requireOwner,async(_req,res,next)=>{
    try{
      const result=await pool.query(`SELECT email,status,provider_event,provider_checked_at,failure_reason,created_at
        FROM newsletter_deliveries ORDER BY created_at DESC LIMIT 200`);
      res.set("Cache-Control","no-store").json({deliveries:result.rows});
    }catch(error){next(error);}
  });
  app.post("/api/admin/newsletter/deliveries/refresh",requireAdmin,requireOwner,async(_req,res,next)=>{
    try{res.set("Cache-Control","no-store").json(await newsletterTracker.refresh());}catch(error){next(error);}
  });
  app.post("/api/admin/newsletter/send",requireAdmin,requireOwner,async(req,res,next)=>{
    let transport;
    try{
      if((process.env.AERLON_STAGE==="staging"||process.env.AERLON_EMAIL_MODE==="password-reset-only"))return res.status(403).json({error:"Marketing email is disabled in this deployment."});
      const subject=String(req.body?.subject||"").trim(),message=String(req.body?.message||"").trim();
      if(req.body?.confirmed!==true||!subject||subject.length>120||/[\r\n]/.test(subject)||!message||message.length>3000)
        return res.status(400).json({error:"Enter a valid subject and message, and confirm sending."});
      const smtpUser=(process.env.GMAIL_USER||process.env.SMTP_USER||process.env.EMAIL_USER||"").trim();
      const smtpPassword=String(process.env.GMAIL_APP_PASSWORD||process.env.SMTP_PASS||process.env.EMAIL_PASS||"").replace(/\s+/g,"");
      const resend=process.env.RESEND_API_KEY;
      const from=(process.env.MARKETING_FROM||process.env.PASSWORD_RESET_FROM||(smtpUser?"AERLON <"+smtpUser+">":"")).trim();
      if(!secret()||!from||(!resend&&!(smtpUser&&smtpPassword))||(!smtpPassword&&/onboarding@resend\.dev/i.test(from)))
        return res.status(503).json({error:"Marketing email requires a configured, verified sender address."});
      if(smtpUser&&smtpPassword){
        const port=Number(process.env.SMTP_PORT||465);
        transport=nodemailer.createTransport({host:process.env.SMTP_HOST||"smtp.gmail.com",port,secure:process.env.SMTP_SECURE===undefined?port===465:process.env.SMTP_SECURE==="true",auth:{user:smtpUser,pass:smtpPassword},connectionTimeout:5000,greetingTimeout:5000,socketTimeout:5000});
      }
      const campaign=campaignHash(subject,message);
      const eligible=`SELECT n.email,n.id FROM newsletter_subscribers n WHERE n.status='subscribed' AND n.consent_at IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM newsletter_deliveries d WHERE d.campaign=$1 AND d.email=n.email)`;
      const {rows}=await pool.query(eligible+" ORDER BY n.id LIMIT 5",[campaign]);
      let sent=0,failed=0;
      for(const {email,id} of rows){
        // Claim one recipient atomically; duplicate clicks cannot send twice.
        const claim=await pool.query(`INSERT INTO newsletter_deliveries(campaign,email,status)
          SELECT $1,email,'sending' FROM newsletter_subscribers WHERE email=$2 AND status='subscribed'
          ON CONFLICT DO NOTHING RETURNING email`,[campaign,email]);
        if(!claim.rowCount)continue;
        let status="failed",providerId=null,providerEvent=null,failureReason=null;
        try{
          const unsubscribe=shop+"/newsletter/unsubscribe?token="+tokenFor(id);
          const text=message+"\n\nExplore AERLON: "+shop+"\n\nUnsubscribe: "+unsubscribe;
          const html=emailTemplate({title:subject,message,action:"Shop AERLON",url:shop,unsubscribe});
          if(transport){
            const result=await transport.sendMail({from,to:email,subject,text,html,headers:{"List-Unsubscribe":"<"+unsubscribe+">"}});
            if(!result.accepted?.length){failureReason="recipient_rejected";throw Error("rejected");}
            providerEvent="smtp_accepted";
          }
          else{
            const response=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+resend,"Content-Type":"application/json","Idempotency-Key":"newsletter/"+campaign+"/"+id},body:JSON.stringify({from,to:[email],subject,text,html,headers:{"List-Unsubscribe":"<"+unsubscribe+">"}}),signal:AbortSignal.timeout(6000)});
            if(!response.ok){failureReason=response.status===429?"rate_limited":response.status===401||response.status===403?"provider_authorization":response.status>=500?"provider_unavailable":"provider_rejected";throw Error("Mail provider rejected request");}
            const receipt=await response.json().catch(()=>null);
            if(receipt&&ID.test(receipt.id||""))providerId=receipt.id;
            providerEvent="accepted";
            await new Promise(r=>setTimeout(r,600));
          }
          status="sent";sent++;
        }catch{failed++;failureReason=failureReason||"delivery_uncertain";}
        await pool.query("UPDATE newsletter_deliveries SET status=$3,provider_id=$4,provider_event=$5,failure_reason=$6 WHERE campaign=$1 AND email=$2",[campaign,email,status,providerId,providerEvent,failureReason]);
      }
      const remaining=await pool.query("SELECT COUNT(*)::int AS count FROM ("+eligible+") AS pending",[campaign]);
      res.json({sent,failed,remaining:remaining.rows[0].count});
    }catch(error){next(error);}finally{transport?.close();}
  });
};
