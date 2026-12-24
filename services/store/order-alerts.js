"use strict";
const crypto = require("node:crypto");
const {ownerDetails, escape} = require("./owner-order-email");
const BASE = "/api/admin/order-alerts";
const hash = x => crypto.createHash("sha256").update(x).digest("hex");
const emailValid = x => typeof x === "string" && x.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(x);
const enabled = () => process.env.AERLON_ORDER_ALERTS_ENABLED === "true" && process.env.AERLON_STAGE === "production";
const schema = `
CREATE TABLE IF NOT EXISTS order_alert_recipients (
 id text PRIMARY KEY, email text UNIQUE NOT NULL, staff_id text, active boolean NOT NULL DEFAULT false,
 verified_at timestamptz, token_hash text, token_expires timestamptz, updated_at timestamptz DEFAULT now(),
 events text[] NOT NULL DEFAULT ARRAY['new_order'], removed_at timestamptz
);
CREATE TABLE IF NOT EXISTS order_alert_deliveries (
 id text PRIMARY KEY, recipient_id text NOT NULL REFERENCES order_alert_recipients(id), order_id text NOT NULL,
 event text NOT NULL, status text NOT NULL DEFAULT 'pending', attempts integer NOT NULL DEFAULT 0,
 next_at timestamptz NOT NULL DEFAULT now(), provider_id text, created_at timestamptz DEFAULT now(),
 UNIQUE(recipient_id,order_id,event)
);
CREATE INDEX IF NOT EXISTS order_alert_pending_idx ON order_alert_deliveries(next_at) WHERE status IN ('pending','retry','sending');
`;
async function init(pool) { await pool.query(schema); }
function permitted(staff, can) { return !!staff && staff.active !== false && can(staff,"orders.view"); }
function message(orderId,event,details=null) {
 const link = "https://aerlon.in/admin.html?order=" + encodeURIComponent(orderId);
 const title = event === "new_order" ? "New order received" : "Order status: "+event.replace(/^status_/,'').replaceAll('_',' ');
 const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
 <body style="margin:0;background:#f4f1eb;font-family:Arial,sans-serif;color:#171717">
 <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f4f1eb"><tr><td align="center" style="padding:24px 12px">
 <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;border:1px solid #d8cbb7" bgcolor="#ffffff">
 <tr><td align="center" bgcolor="${details ? "#12283e" : "#191919"}" style="padding:28px 20px;color:#ffffff;border-bottom:4px solid #c5a880"><div style="font-size:26px;font-weight:bold;letter-spacing:5px;color:#ffffff">AERLON&#8482;</div><div style="font-size:10px;letter-spacing:2px;color:#dac4a1;margin-top:8px">${details ? "ORDER DESK" : "COMMERCE / OPERATIONS"}</div></td></tr>
 <tr><td style="padding:${details ? "20px" : "28px 24px"}">${details ? "" : `<div style="font-size:11px;font-weight:bold;letter-spacing:2px;color:#806644">ORDER NOTIFICATION</div>`}<h1 style="font-size:25px;line-height:1.3;margin:${details ? "0 0 16px" : "12px 0"};color:#171717">${escape(title)}</h1>
 ${details ? details.html : `<p style="font-size:15px;line-height:1.6;color:#454545;margin:0 0 20px">An order requires your attention. Review the details in your secure AERLON workspace.</p>
 <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f4f1eb"><tr><td style="padding:16px;color:#171717"><div style="font-size:11px;letter-spacing:1px;color:#665742">ORDER REFERENCE</div><div style="font-size:18px;font-weight:bold;word-break:break-word;margin-top:6px">${escape(orderId)}</div></td></tr></table>`}
 <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:22px"><tr><td align="center" bgcolor="${details ? "#12283e" : "#191919"}" style="border-radius:4px"><a href="${escape(link)}" style="display:block;padding:15px 12px;color:#ffffff;text-decoration:none;font-size:14px;font-weight:bold;letter-spacing:1px">VIEW ORDER &rarr;</a></td></tr></table>
 <p style="font-size:12px;line-height:1.6;color:#666666;margin:18px 0 0">Admin sign-in and order access permission are required.</p></td></tr>
 <tr><td align="center" bgcolor="#f4f1eb" style="padding:18px;font-size:11px;line-height:1.6;color:#665742">AERLON&#8482; &middot; Internal order notification<br>Wear your identity.</td></tr>
 </table></td></tr></table></body></html>`;
 return {
   subject:"AERLON | "+title+(details ? " | "+orderId : ""),
   text:details ? [title, "Order no. "+orderId, details.text, "View order securely: "+link].join("\n\n")
                : title+" — "+orderId+"\nView order securely: "+link,
   html
 };
}
async function send(to, body, key) {
 if (!enabled() || !process.env.RESEND_API_KEY) throw new Error("Delivery disabled");
 const response=await fetch("https://api.resend.com/emails",{method:"POST",headers:{"Authorization":"Bearer "+process.env.RESEND_API_KEY,"Content-Type":"application/json","Idempotency-Key":key},body:JSON.stringify({from:"AERLON <no-reply@aerlon.in>",to:[to],...body}),signal:AbortSignal.timeout(8000)});
 if(!response.ok) throw new Error("Delivery rejected");
 const data=await response.json(); if(!data.id) throw new Error("Missing delivery ID"); return data.id;
}
async function enqueue(client,orderId,event) {
 if(!enabled())return;
 // Savepoint isolates notification failures from the customer order transaction.
 await client.query("SAVEPOINT order_alert");
 try {
 await client.query(`INSERT INTO order_alert_deliveries(id,recipient_id,order_id,event)
 SELECT md5(id||':'||$1||':'||$2),id,$1,$2 FROM order_alert_recipients WHERE active AND verified_at IS NOT NULL AND removed_at IS NULL AND $2=ANY(events)
 ON CONFLICT(recipient_id,order_id,event) DO NOTHING`,[orderId,event]);
 await client.query("RELEASE SAVEPOINT order_alert");
 }catch{await client.query("ROLLBACK TO SAVEPOINT order_alert");await client.query("RELEASE SAVEPOINT order_alert");console.warn("Order alert enqueue deferred");}
}
async function drain(pool,can,orderId=null) {
 if(!enabled())return;
 await pool.query("UPDATE order_alert_deliveries SET status='failed' WHERE status='sending' AND attempts>=5 AND next_at<=now()");
 const result=await pool.query(`WITH candidate AS (
 SELECT id FROM order_alert_deliveries WHERE status IN ('pending','retry','sending') AND next_at<=now()
 AND ($1::text IS NULL OR order_id=$1) AND attempts<5 ORDER BY next_at LIMIT 10 FOR UPDATE SKIP LOCKED
 ) UPDATE order_alert_deliveries d SET status='sending',attempts=attempts+1,next_at=now()+interval '15 minutes'
 FROM candidate c WHERE d.id=c.id RETURNING d.*`,[orderId]);
 for(const row of result.rows){
  const found=await pool.query(`SELECT r.*,s.data AS staff FROM order_alert_recipients r LEFT JOIN staff s ON s.id=r.staff_id WHERE r.id=$1`,[row.recipient_id]);
  const r=found.rows[0];
  if(!r?.active||r.removed_at||!r.verified_at||!r.events.includes(row.event)||(r.staff_id&&!permitted(r.staff,can))){
   await pool.query("UPDATE order_alert_deliveries SET status='cancelled' WHERE id=$1",[row.id]);continue;
  }
  try{
   // Only a verified Owner address (NULL staff_id) receives customer details.
   const details = r.staff_id === null ? await ownerDetails(pool, row.order_id) : null;
   const provider=await send(r.email,message(row.order_id,row.event,details),"order-alert-"+row.id);
   await pool.query("UPDATE order_alert_deliveries SET status='sent',provider_id=$2 WHERE id=$1",[row.id,provider]);
  }catch{
   await pool.query("UPDATE order_alert_deliveries SET status=CASE WHEN attempts>=5 THEN 'failed' ELSE 'retry' END,next_at=now()+interval '15 minutes' WHERE id=$1",[row.id]);
  }
 }
}
function register(app,{pool,requireAdmin,requireOwner,audit,can,getStaff}) {
 const route=(method,path,handler)=>app[method](BASE+path,requireAdmin,requireOwner,async(req,res,next)=>{try{await handler(req,res);}catch(e){next(e);}});
 route("get","/recipients",async(req,res)=>{
  const rows=await pool.query("SELECT id,email,staff_id,active,verified_at,events FROM order_alert_recipients WHERE removed_at IS NULL ORDER BY updated_at DESC");
  const staff=(await getStaff()).filter(s=>permitted(s,can)).map(s=>({id:s.id,name:s.displayName||s.username,role:s.role}));
  res.json({recipients:rows.rows,staff,enabled:enabled()});
 });
 route("post","/recipients",async(req,res)=>{
  const email=String(req.body?.email||"").trim().toLowerCase(),staffId=req.body?.staffId||null;
  if(!emailValid(email)||staffId&&!permitted((await getStaff()).find(s=>s.id===staffId),can))return res.status(400).json({error:"Choose a valid email and authorized staff account."});
  const id=crypto.randomUUID();
  const inserted=await pool.query("INSERT INTO order_alert_recipients(id,email,staff_id) VALUES($1,$2,$3) ON CONFLICT(email) DO UPDATE SET staff_id=EXCLUDED.staff_id,updated_at=now(),removed_at=NULL WHERE order_alert_recipients.removed_at IS NOT NULL RETURNING id",[id,email,staffId]);
  if(!inserted.rowCount)return res.status(409).json({error:"Email already registered."});
  await audit(req.adminSession,"order_alert.recipient.add",{id});res.status(201).json({id:inserted.rows[0].id});
 });
 route("post","/recipients/:id/verify",async(req,res)=>{
  const code=crypto.randomBytes(16).toString("hex");
  const result=await pool.query("UPDATE order_alert_recipients SET token_hash=$2,token_expires=now()+interval '30 minutes',updated_at=now() WHERE id=$1 AND removed_at IS NULL AND (token_expires IS NULL OR updated_at<now()-interval '1 minute') RETURNING email",[req.params.id,hash(code)]);
  if(!result.rowCount)return res.status(429).json({error:"Wait before requesting another verification."});
  await send(result.rows[0].email,{subject:"AERLON email verification",text:"Your verification code: "+code+"\nExpires in 30 minutes."},"verify-"+hash(code));
  res.json({ok:true});
 });
 route("post","/recipients/:id/confirm",async(req,res)=>{
  const code=String(req.body?.code||"");
  if(!/^[a-f0-9]{32}$/.test(code))return res.status(400).json({error:"Invalid code."});
  const result=await pool.query("UPDATE order_alert_recipients SET verified_at=now(),active=true,token_hash=NULL,token_expires=NULL WHERE id=$1 AND removed_at IS NULL AND token_hash=$2 AND token_expires>now() RETURNING id",[req.params.id,hash(code)]);
  if(!result.rowCount)return res.status(400).json({error:"Invalid or expired code."});
  await audit(req.adminSession,"order_alert.recipient.verify",{id:req.params.id});res.json({ok:true});
 });
 route("patch","/recipients/:id",async(req,res)=>{
  if(typeof req.body?.active!=="boolean")return res.status(400).json({error:"Invalid status."});
  const result=await pool.query("UPDATE order_alert_recipients SET active=$2 WHERE id=$1 AND removed_at IS NULL AND ($2=false OR verified_at IS NOT NULL) RETURNING id",[req.params.id,req.body.active]);
  if(!result.rowCount)return res.status(409).json({error:"Verify this email first."});
  await audit(req.adminSession,"order_alert.recipient.toggle",{id:req.params.id,active:req.body.active});res.json({ok:true});
 });
 route("delete","/recipients/:id",async(req,res)=>{
  await pool.query("UPDATE order_alert_recipients SET active=false,verified_at=NULL,token_hash=NULL,token_expires=NULL,removed_at=now() WHERE id=$1",[req.params.id]);
  await audit(req.adminSession,"order_alert.recipient.remove",{id:req.params.id});res.json({ok:true});
 });
 route("patch","/recipients/:id/preferences",async(req,res)=>{
  const events=req.body?.events;
  if(!Array.isArray(events)||events.some(e=>!["new_order","status_confirmed","status_processing","status_shipped","status_delivered","status_cancelled"].includes(e)))return res.status(400).json({error:"Invalid events."});
  const result=await pool.query("UPDATE order_alert_recipients SET events=$2 WHERE id=$1 AND removed_at IS NULL RETURNING id",[req.params.id,[...new Set(events)]]);
  if(!result.rowCount)return res.status(404).json({error:"Recipient not found."});
  await audit(req.adminSession,"order_alert.preferences",{id:req.params.id});res.json({ok:true});
 });
 route("post","/recipients/:id/test",async(req,res)=>{
  const row=(await pool.query("UPDATE order_alert_recipients SET updated_at=now() WHERE id=$1 AND removed_at IS NULL AND verified_at IS NOT NULL AND updated_at<now()-interval '1 minute' RETURNING email,staff_id",[req.params.id])).rows[0];
  if(!row||row.staff_id&&!permitted((await getStaff()).find(s=>s.id===row.staff_id),can))return res.status(409).json({error:"Verify recipient and wait one minute between tests."});
  await send(row.email,{subject:"AERLON | Test alert",text:"Your email connection is working. No real order data is included."},"test-"+crypto.randomUUID());
  res.json({ok:true});
 });
 route("get","/logs",async(req,res)=>{
  const result=await pool.query("SELECT d.id,d.order_id,d.event,d.status,d.attempts,d.created_at,r.email FROM order_alert_deliveries d JOIN order_alert_recipients r ON r.id=d.recipient_id ORDER BY d.created_at DESC LIMIT 100");
  res.json({logs:result.rows});
 });
}
module.exports={register,init,enqueue,drain,message,emailValid,schema};
