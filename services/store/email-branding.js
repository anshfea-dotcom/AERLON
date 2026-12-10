"use strict";

const nodemailer = require("nodemailer");
const SHOP = "https://aerlon.in";
const LOGO = SHOP + "/favicon.png";
const escape = value => String(value ?? "").replace(/[&<>"']/g, ch => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[ch]);
function safeUrl(value) {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
  } catch { return ""; }
}
function emailTemplate({ title, message, action, url, footer, unsubscribe }) {
  const href = safeUrl(url), optOut = safeUrl(unsubscribe);
  const paragraphs = escape(message).replace(/\r\n/g, "\n").replace(/\r/g, "\n").split(/\n\n+/).map(p =>
    '<p style="margin:0 0 18px;line-height:1.65;color:#333333;font-size:15px;">'+p.replace(/\n/g,"<br>")+'</p>').join("");
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+escape(title)+'</title></head><body style="margin:0;padding:0;background:#faf9f6;font-family:Arial,sans-serif;color:#111111;">'+
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#faf9f6;"><tr><td align="center" style="padding:24px 12px;">'+
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:540px;background:#ffffff;border:1px solid #e7e3dc;">'+
    '<tr><td align="center" style="background:#111111;padding:24px 16px;color:#ffffff;"><img src="'+LOGO+'" width="72" height="72" alt="AERLON logo" style="display:block;margin:auto;border:0;"><div style="font-size:23px;font-weight:bold;letter-spacing:5px;color:#ffffff;">AERLON&#8482;</div><div style="font-size:10px;letter-spacing:2px;color:#c5a880;padding-top:8px;">WEAR YOUR IDENTITY</div></td></tr>'+
    '<tr><td style="padding:28px 24px;"><h1 style="font-size:23px;line-height:1.3;margin:0 0 20px;color:#111111;">'+escape(title)+'</h1>'+paragraphs+
    (href&&action?'<table role="presentation" cellspacing="0" cellpadding="0"><tr><td bgcolor="#111111" style="padding:13px 22px;"><a href="'+escape(href)+'" style="color:#ffffff;font-size:14px;font-weight:bold;text-decoration:none;">'+escape(action)+'</a></td></tr></table>':'')+
    (footer?'<p style="font-size:13px;color:#626262;line-height:1.5;margin:20px 0 0;">'+escape(footer)+'</p>':'')+
    '</td></tr><tr><td align="center" style="border-top:1px solid #e7e3dc;padding:18px;color:#626262;font-size:12px;line-height:1.7;">&copy; '+new Date().getUTCFullYear()+' AERLON&#8482; &middot; <a href="'+SHOP+'" style="color:#333333;">aerlon.in</a>'+
    (optOut?'<br><a href="'+escape(optOut)+'" style="color:#626262;">Unsubscribe from marketing emails</a>':'')+
    '</td></tr></table></td></tr></table></body></html>';
}

// Transactional notifications must never affect successful signup, checkout or order updates.
async function sendTransactional({ to, subject, title, message, action, url, footer, key }) {
  if ((process.env.AERLON_STAGE === "staging" || process.env.AERLON_EMAIL_MODE === "password-reset-only")) return false;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(to || ""))) return false;
  const smtpUser = (process.env.GMAIL_USER || process.env.SMTP_USER || process.env.EMAIL_USER || "").trim();
  const smtpPassword = String(process.env.GMAIL_APP_PASSWORD || process.env.SMTP_PASS || process.env.EMAIL_PASS || "").replace(/\s+/g, "");
  const resend = process.env.RESEND_API_KEY;
  const from = (process.env.TRANSACTIONAL_FROM || process.env.PASSWORD_RESET_FROM || (smtpUser ? "AERLON <"+smtpUser+">" : "")).trim();
  if (!from || (!(smtpUser && smtpPassword) && !resend) || /onboarding@resend\.dev/i.test(from)) return false;
  const html = emailTemplate({ title, message, action, url, footer });
  const text = [title, message, url && action ? action+": "+url : "", footer].filter(Boolean).join("\n\n");
  let transport;
  try {
    if (smtpUser && smtpPassword) {
      const port = Number(process.env.SMTP_PORT || 465);
      transport = nodemailer.createTransport({ host:process.env.SMTP_HOST || "smtp.gmail.com", port, secure:process.env.SMTP_SECURE===undefined?port===465:String(process.env.SMTP_SECURE).toLowerCase()==="true", auth:{user:smtpUser,pass:smtpPassword}, connectionTimeout:5000,greetingTimeout:5000,socketTimeout:5000,logger:false,debug:false });
      const result = await transport.sendMail({ from, to, subject, text, html });
      return Boolean(result.accepted?.length);
    }
    const response = await fetch("https://api.resend.com/emails", { method:"POST", headers:{Authorization:"Bearer "+resend,"Content-Type":"application/json",...(key?{"Idempotency-Key":key}:{})}, body:JSON.stringify({from,to:[to],subject,text,html}), signal:AbortSignal.timeout(6000) });
    if (!response.ok) throw Error("Provider rejected transactional email");
    return true;
  } catch {
    console.warn("AERLON transactional email delivery unavailable.");
    return false;
  } finally { transport?.close(); }
}
function welcome(customer) {
  return sendTransactional({to:customer.email,subject:"Welcome to AERLON",title:"Welcome to AERLON",message:"Hello "+(customer.name||"there")+",\n\nYour AERLON account is ready. Discover our collection and manage your orders from your account.",action:"Explore the collection",url:SHOP,key:"welcome/"+customer.id});
}
function orderEmail(order, shipped=false) {
  return sendTransactional({to:order.customer?.email,subject:shipped?"Your AERLON order has shipped":"Your AERLON order is confirmed",title:shipped?"Your order is on its way":"Thank you for your order",message:"Hello "+(order.customer?.name||"there")+",\n\n"+(shipped?"Your AERLON order has been dispatched.":"Your AERLON order has been received.")+"\n\nOrder reference: "+order.id+"\nPayment: "+(order.paymentStatus==="paid"?"Paid":order.paymentMethod==="COD"?"Cash on delivery":"Pending"),action:"Track your order",url:SHOP+"/track-order.html#order="+encodeURIComponent(order.id),key:(shipped?"shipment/":"order/")+order.id});
}
module.exports={emailTemplate,sendTransactional,welcome,orderEmail,LOGO};
