"use strict";
const assert = require("node:assert/strict");
const {emailTemplate,welcome,orderEmail,LOGO} = require("../services/store/email-branding");
const registerCustomers = require("../services/store/customers");
const {confirmCapturedPayment} = require("../services/store/payment");

(async () => {
  const saved = {...process.env};
  const originalFetch = global.fetch;
  const sent = [];
  try {
    for (const key of ["GMAIL_USER","SMTP_USER","EMAIL_USER","GMAIL_APP_PASSWORD","SMTP_PASS","EMAIL_PASS","TRANSACTIONAL_FROM"]) delete process.env[key];
    process.env.RESEND_API_KEY = "mock-only";
    process.env.PASSWORD_RESET_FROM = "AERLON <qa@example.test>";
    process.env.PASSWORD_RESET_BASE_URL = "https://aerlon.in";
    global.fetch = async (url,opts) => {
      assert.equal(url,"https://api.resend.com/emails");
      sent.push({payload:JSON.parse(opts.body),headers:opts.headers});
      return {ok:true};
    };
    const html = emailTemplate({title:"<script>",message:"Hello <img src=x>\nSecond line",action:"Shop",url:"javascript:alert(1)",unsubscribe:"https://aerlon.in/newsletter/unsubscribe?token=a.b"});
    assert.ok(html.includes(LOGO));
    assert.ok(html.includes("&lt;script&gt;") && html.includes("&lt;img src=x&gt;"));
    assert.ok(!html.includes("javascript:"));
    assert.ok(html.includes("Unsubscribe from marketing emails"));
    const routes = {};
    const app = {post:(path,...handlers)=>routes[path]=handlers.at(-1),get:()=>{},delete:()=>{},patch:()=>{},put:()=>{}};
    const customer = {id:"cus_test",name:"QA <User>",email:"qa@example.test",phone:"9876543210"};
    const pool = {query:async sql => {
      if (sql.includes("SELECT id, email, phone")) return {rowCount:0,rows:[]};
      if (sql.includes("INSERT INTO customers")) return {rowCount:1,rows:[customer]};
      if (sql.includes("SELECT id FROM customers")) return {rowCount:1,rows:[customer]};
      if (sql.includes("password_reset_tokens")) return {rowCount:1,rows:[]};
      throw Error("Unexpected QA query");
    }};
    registerCustomers(app,{pool,cleanText:(str,max)=>String(str||"").slice(0,max),hashPassword:()=>({salt:"qa",hash:"qa"})});
    const body = {...customer,password:"test-password"};
    const session = {regenerate:cb=>cb(),save:cb=>cb()};
    const res = {status(code){this.code=code;return this;},json(body){this.body=body;return this;}};
    const next = error => {throw error;};
    await routes["/api/auth/signup"]({body,session},res,next);
    assert.equal(res.code,201);
    assert.equal(sent.length,1);
    assert.ok(sent[0].payload.html.includes("QA &lt;User&gt;"));
    assert.equal(sent[0].headers["Idempotency-Key"],"welcome/cus_test");
    await routes["/api/auth/forgot-password"]({body},res,next);
    assert.equal(sent.length,2);
    assert.match(sent[1].payload.html,/reset-password\.html\?token=[a-f0-9]{64}/);
    assert.ok(sent[1].payload.html.includes("30 minutes"));
    assert.ok(sent[1].payload.text.includes("30 minutes"));
    const order={id:"MC-QA",customer,paymentMethod:"COD",paymentStatus:"pending"};
    await orderEmail(order);
    await orderEmail(order,true);
    assert.equal(sent[2].headers["Idempotency-Key"],"order/MC-QA");
    assert.equal(sent[3].headers["Idempotency-Key"],"shipment/MC-QA");
    assert.ok(sent[3].payload.html.includes("Track your order"));
    const paidOrder={...order,paymentMethod:"Razorpay",paymentStatus:"created",orderStatus:"awaiting_payment",total:100,currency:"INR"};
    const payPool={connect:async()=>({query:async sql => sql.startsWith("SELECT id,data")?{rows:[{id:paidOrder.id,data:paidOrder}]}:{},release(){}})};
    const payment={id:"pay_test",order_id:"rz_test",status:"captured",amount:10000,currency:"INR"};
    await confirmCapturedPayment(payPool,payment);
    await confirmCapturedPayment(payPool,payment);
    assert.equal(sent.length,5,"captured payment replay must not send duplicate confirmation");
    for(const {payload} of sent) {
      assert.ok(payload.html.includes(LOGO));
      assert.ok(payload.html.includes("AERLON&#8482;"));
      assert.ok(payload.text);
      assert.deepEqual(payload.to,["qa@example.test"]);
    }
    global.fetch=async()=>({ok:false});
    assert.equal(await welcome(customer),false);
    console.log("PASS branded email: signup, secure reset, order, shipment, replay, HTML escaping, provider failure (mock only)");
  } finally {
    global.fetch=originalFetch;
    for(const key of Object.keys(process.env)) if(!(key in saved)) delete process.env[key];
    Object.assign(process.env,saved);
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
