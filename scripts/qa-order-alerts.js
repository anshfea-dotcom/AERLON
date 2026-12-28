"use strict";
const assert=require("node:assert/strict");
const alerts=require("../services/store/order-alerts");
(async()=>{
assert(alerts.emailValid("owner@example.com"));
assert(!alerts.emailValid("bad address@example.com"));
const msg=alerts.message("MC-123","new_order");
assert(msg.html.includes("https://aerlon.in/admin.html?order=MC-123"));
assert(!msg.html.includes("customer"));
assert(msg.html.includes("ORDER REFERENCE") && msg.html.includes("MC-123"));
assert(msg.html.includes("Admin sign-in") && msg.html.includes("#c5a880"));
assert(!alerts.message("<img src=x>","status_<script>").html.includes("<img src=x>"));
assert(!alerts.message("<img src=x>","status_<script>").html.includes("<script>"));
process.env.AERLON_STAGE="production";process.env.AERLON_ORDER_ALERTS_ENABLED="true";process.env.RESEND_API_KEY="mock";
const sent=[];
global.fetch=async(_url,opts)=>{
  sent.push({key:opts.headers["Idempotency-Key"],...JSON.parse(opts.body)});
  return {ok:true,json:async()=>({id:"mock-id"})};
};
const order={
  id:"MC-123",createdAt:"2026-12-23T21:00:00Z",
  customer:{name:"Sample <Buyer>",phone:"9876543210",email:"private@example.invalid",
    house:"22B",street:"Market Road",landmark:"Park & Plaza",city:"Noida",state:"UP",postalCode:"201301",
    address:"22B, Market Road, Park & Plaza, UP"},
  items:[
    {id:"p",name:"Blue <Shirt>",color:"Blue",size:"M",quantity:2,unitPrice:900},
    {id:"p",name:"Blue <Shirt>",size:"L",quantity:1,unitPrice:900},
    {id:"q",name:"Black Hoodie",quantity:1,unitPrice:1000},
    {id:"z",name:"No photo",quantity:1,unitPrice:1000}
  ],
  subtotal:4700,shipping:0,discount:470,total:4230,paymentMethod:"COD",paymentStatus:"pending"
};
const recipient={email:"owner@example.invalid",staff_id:null,active:true,verified_at:new Date(),events:["new_order","status_shipped"]};
const [source,key]=Object.entries(require("../services/catalogue/photo-index.json"))[0];
const local="/product-media/"+"a".repeat(64)+".webp";
const delivery={id:"qa",recipient_id:"r",order_id:order.id,event:"new_order"};
const queries=[];
const pool={query:async(sql,args)=>{
  queries.push([sql,args]);
  if(sql.includes("WITH candidate"))return {rows:[delivery]};
  if(sql.includes("LEFT JOIN staff"))return {rows:[recipient]};
  if(sql.includes("FROM orders WHERE"))return {rows:[{data:order}]};
  if(sql.includes("FROM products WHERE"))return {rows:[
    {id:"p",image:source},{id:"q",image:"javascript:alert(1)",first_image:local},
    {id:"z",image:"//external.invalid/x",first_image:"https://aerlon.in.evil.test/file.jpg"}]};
  return {rows:[]};
}};
await alerts.drain(pool,()=>true);
assert.equal(sent.length,1);
const owner=sent[0];
assert.equal(owner.key,"order-alert-qa");
assert.deepEqual(owner.to,[recipient.email]);
assert(queries.some(([s])=>s.includes("status='sent'")));
assert.deepEqual(queries.filter(([s])=>s.includes("FROM products")).map(([,a])=>a),[[["p","q","z"]]]);
for(const field of ["MC-123","9876543210","22B, Market Road","Noida","201301","Size M","Qty 2","₹1,800","₹4,230","Cash on delivery","Black Hoodie","No photo","24 Dec 2026"]){
  assert(owner.html.includes(field) && owner.text.includes(field),field);
}
assert.equal(owner.text.split("Park & Plaza").length,2);
assert(owner.html.includes("tel:+919876543210"));
assert(owner.html.includes("Sample &lt;Buyer&gt;") && owner.html.includes("Blue &lt;Shirt&gt;"));
assert(owner.html.includes("https://aerlon.in/assets/images/catalogue/"+key+"-160.webp"));
assert(owner.html.includes("https://aerlon.in"+local));
assert.equal(owner.html.match(/<img /g).length,3);
assert.doesNotMatch(owner.html,/<Buyer>|<Shirt>|javascript:|external\.invalid|evil\.test|private@example/);
assert.doesNotMatch(owner.subject,/Sample|9876543210|Market Road/);
delivery.event="status_shipped";
order.customer={name:"Sample",address:"9 Park Road",city:"Noida",postalCode:"201301"};
await alerts.drain(pool,()=>true);
assert(sent.at(-1).html.includes("9 Park Road") && sent.at(-1).text.includes("shipped"));
order.archivedAt="2026-12-25";
await alerts.drain(pool,()=>true);
assert(!sent.at(-1).html.includes("9 Park Road"));
delete order.archivedAt;
queries.length=0;
recipient.staff_id="s";
recipient.staff={active:true};
await alerts.drain(pool,()=>true);
assert.equal(sent.length,4);
assert(!JSON.stringify(sent.at(-1)).includes("9 Park Road"));
assert(sent.at(-1).html.includes("ORDER REFERENCE"));
await alerts.drain(pool,()=>false);
recipient.staff_id=null;
recipient.active=false;
await alerts.drain(pool,()=>true);
recipient.active=true;
recipient.verified_at=null;
await alerts.drain(pool,()=>true);
assert.equal(sent.length,4);
assert(!queries.some(([s])=>s.includes("FROM orders")||s.includes("FROM products")));
recipient.verified_at=new Date();
process.env.AERLON_ORDER_ALERTS_ENABLED="false";
await alerts.drain(pool,()=>true);
assert.equal(sent.length,4);
console.log("PASS owner order emails, safe photos, delivery details, staff isolation and delivery gates (mock only)");
})().catch(e=>{console.error(e);process.exitCode=1});
