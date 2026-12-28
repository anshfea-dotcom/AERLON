"use strict";
const assert = require("node:assert/strict");
const {emailTemplate,welcome,orderEmail,LOGO} = require("../services/store/email-branding");
const registerCustomers = require("../services/store/customers");
const registerNewsletter = require("../services/store/newsletter");
const {createDeliveryTracker} = require("../services/store/newsletter-delivery");
const {confirmCapturedPayment} = require("../services/store/payment");

(async () => {
  const saved = {...process.env};
  const originalFetch = global.fetch;
  const sent = [];
  try {
    for (const key of ["GMAIL_USER","SMTP_USER","EMAIL_USER","GMAIL_APP_PASSWORD","SMTP_PASS","EMAIL_PASS","TRANSACTIONAL_FROM"]) delete process.env[key];
    delete process.env.AERLON_STAGE;
    delete process.env.AERLON_EMAIL_MODE;
    process.env.RESEND_API_KEY = "mock-only";
    process.env.SESSION_SECRET="local-email-fixture-only";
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
    let guest=false;
    const pool = {query:async sql => {
      if(sql.startsWith("INSERT INTO customer_login_limits"))return{rows:[{window_end:"fixture-window"}]};
      if (sql.includes("SELECT id, email, phone")) return guest?{rowCount:1,rows:[{...customer,password_enabled:false}]}:{rowCount:0,rows:[]};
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
    guest=true;
    await routes["/api/auth/signup"]({body,session:{regenerate:()=>{throw Error("Guest must not be signed in")}}},res,next);
    assert.equal(res.code,409);assert.match(res.body.error,/Forgot password/);assert.equal(sent.length,1);
    guest=false;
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
    // Staging must never reach the copied customer database for an unapproved recipient.
    process.env.AERLON_STAGE = "staging";
    process.env.PASSWORD_RESET_FROM = "AERLON <no-reply@aerlon.in>";
    process.env.AERLON_RESET_TEST_EMAIL = "qa@example.test";
    const stageRoutes = {};
    const stageApp = {...app,post:(path,...handlers)=>stageRoutes[path]=handlers.at(-1)};
    const calls = [];
    let qaAccount = true;
    const stagePool = {
      query:async(sql,params)=>{
        calls.push({sql,params});
        if(sql.startsWith("INSERT INTO customer_login_limits"))return{rows:[{window_end:"fixture-window"}]};
        if(sql.startsWith("SELECT id FROM customers")) {
          assert.deepEqual(params,["qa@example.test","AERLON QA"]);
          return {rowCount:qaAccount?1:0,rows:qaAccount?[{id:"cus_test"}]:[]};
        }
        if(sql.includes("password_reset_tokens"))return {rowCount:1,rows:[]};
        throw Error("Unexpected staging query");
      },
      connect:async()=>({release(){},query:async(sql,params)=>{
        calls.push({sql,params});
        if(sql.startsWith("SELECT customer_id"))return {rowCount:1,rows:[{customer_id:"cus_test"}]};
        if(sql.startsWith("SELECT id FROM customers")) {
          assert.deepEqual(params,["cus_test","qa@example.test","AERLON QA"]);
          return {rowCount:qaAccount?1:0,rows:[]};
        }
        return {rowCount:1,rows:[]};
      }})
    };
    registerCustomers(stageApp,{pool:stagePool,cleanText:(str,max)=>String(str||"").slice(0,max),hashPassword:()=>({salt:"qa",hash:"qa"})});
    registerNewsletter(stageApp,{pool:stagePool,requireAdmin:()=>{},requireOwner:()=>{}});
    let stageSent = [];
    global.fetch = async(url,opts)=>{assert.equal(url,"https://api.resend.com/emails");stageSent.push(JSON.parse(opts.body));return {ok:true};};
    await stageRoutes["/api/auth/forgot-password"]({body:{email:"other@example.test"}},res,next);
    assert.equal(calls.length,0);
    await welcome(customer); await orderEmail(order); await orderEmail(order,true);
    await stageRoutes["/api/admin/newsletter/send"]({body:{confirmed:true,subject:"test",message:"test"}},res,next);
    assert.equal(res.code,403);
    assert.equal((await createDeliveryTracker(stagePool).refresh()).checked,0);
    assert.equal(calls.length,0);
    assert.equal(stageSent.length,0);
    qaAccount=false;
    await stageRoutes["/api/auth/forgot-password"]({body:{email:"qa@example.test"}},res,next);
    assert.equal(stageSent.length,0);
    await stageRoutes["/api/auth/reset-password"]({body:{token:"test",password:"new-password"}},res,next);
    assert.equal(res.code,400);
    assert.ok(!calls.some(c=>c.sql.startsWith("UPDATE customers")));
    qaAccount=true;
    await stageRoutes["/api/auth/forgot-password"]({body:{email:"qa@example.test"}},res,next);
    assert.equal(stageSent.length,1);
    assert.deepEqual(stageSent[0].to,["qa@example.test"]);
    assert.match(stageSent[0].text,/https:\/\/aerlon\.anshfea\.workers\.dev\/reset-password\.html\?token=/);
    await stageRoutes["/api/auth/reset-password"]({body:{token:"test",password:"new-password"}},res,next);
    assert.equal(res.body.ok,true);
    assert.ok(calls.some(c=>c.sql.startsWith("UPDATE customers")));
    delete process.env.AERLON_RESET_TEST_EMAIL;
    const before=calls.length;
    await stageRoutes["/api/auth/forgot-password"]({body:{email:"qa@example.test"}},res,next);
    assert.equal(calls.length,before);
    assert.equal(stageSent.length,1);
    // Production Worker must send reset links to the canonical domain, but no other emails.
    process.env.AERLON_STAGE = "production";
    process.env.AERLON_EMAIL_MODE = "password-reset-only";
    process.env.PASSWORD_RESET_BASE_URL = "https://aerlon.in";
    const beforeLive=stageSent.length;
    await welcome(customer); await orderEmail(order);
    await stageRoutes["/api/admin/newsletter/send"]({body:{confirmed:true,subject:"test",message:"test"}},res,next);
    assert.equal(res.code,403);
    assert.equal(stageSent.length,beforeLive);
    await routes["/api/auth/forgot-password"]({body},res,next);
    assert.equal(stageSent.length,beforeLive+1);
    assert.match(stageSent.at(-1).text,/https:\/\/aerlon\.in\/reset-password\.html\?token=/);
    console.log("PASS production password-reset-only isolation (mock only)");
    console.log("PASS staging password reset isolation: allowlisted QA only; welcome/order/newsletter blocked (mock only)");
    console.log("PASS branded email: signup, secure reset, order, shipment, replay, HTML escaping, provider failure (mock only)");
  } finally {
    global.fetch=originalFetch;
    for(const key of Object.keys(process.env)) if(!(key in saved)) delete process.env[key];
    Object.assign(process.env,saved);
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
