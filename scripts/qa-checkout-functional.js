"use strict";
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
process.env.SESSION_SECRET="local-checkout-fixture-only";

const cleanText=(s,n)=>typeof s==="string"?s.trim().slice(0,n):"";
const product={id:"test-shirt",name:"AERLON Classic Shirt",category:"Shirts",price:1000,
  stock:10,active:true,colors:["Black"],sizesByColor:{Black:["M"]}};
const customer={name:"Test Customer",email:"customer@example.test",phone:"9876543210",
  address:"Main Road",house:"24",state:"Uttar Pradesh",landmark:"",addressType:"Home",
  city:"Varanasi",postalCode:"221001"};
const giftCode="AGC-"+("A".repeat(24));
function reply(){
  return {statusCode:200,body:null,headers:{},
    status(n){this.statusCode=n;return this;},json(x){this.body=x;return this;},
    set(k,v){this.headers[k]=v;return this;},sendStatus(n){this.statusCode=n;return this;}};
}
function recorder(){
  const routes=new Map();
  const register=(kind)=>(path,...handlers)=>routes.set(kind+" "+path,handlers.at(-1));
  return {routes,app:{get:register("GET"),post:register("POST"),put:register("PUT"),
    patch:register("PATCH"),delete:register("DELETE"),use:()=>{}}};
}
async function checkoutTest(){
  const {app,routes}=recorder(),attempts=new Map(),orders=new Map(),ledger=[];
  let balance=107900,updates=0,commits=0,rollbacks=0,available=5,stockDebits=0,contactCount=0;
  const pool={
    async query(sql,args=[]){
      if(sql.startsWith("SELECT a.fingerprint, o.data FROM checkout_attempts")){
        const a=attempts.get(args[0]);
        return{rowCount:a?1:0,rows:a?[{fingerprint:a.fingerprint,data:orders.get(a.id)||null}]:[]};
      }
      if(sql.startsWith("SELECT product_id, color, size, quantity, id FROM inventory_variants")){
        assert.deepEqual(args[0], [product.id]);
        return{rows:[{product_id:product.id,color:"Black",size:"M",quantity:5,id:"inv-test"}],rowCount:1};
      }
      throw Error("Unexpected global checkout query: "+sql.slice(0,150));
    },
    async connect(){
      const changes={claim:null,order:null,debit:0,ledger:null,stockDebit:0,contact:0};
      return {
        async query(sql,args=[]){
          if(sql==="BEGIN")return{rows:[],rowCount:0};
          if(sql.startsWith("SELECT set_config(")){changes.stockContext=args;return{rows:[],rowCount:1};}
          if(sql==="ROLLBACK"){rollbacks++;return{rows:[],rowCount:0};}
          if(sql==="COMMIT"){
            commits++;
            contactCount+=changes.contact;
            if(changes.claim)attempts.set(changes.claim.attemptId,{fingerprint:changes.claim.fp,id:changes.claim.id});
            if(changes.debit)balance-=changes.debit;
            if(changes.stockDebit){available-=changes.stockDebit;stockDebits++;}
            if(changes.ledger)ledger.push(changes.ledger);
            if(changes.order)orders.set(changes.order.id,changes.order);
            return{rows:[],rowCount:0};
          }
          if(sql.startsWith("INSERT INTO checkout_attempts")){
            if(attempts.has(args[0]))return{rowCount:0};
            changes.claim={attemptId:args[0],fp:args[1],id:args[2]};return{rowCount:1};
          }
          if(sql.startsWith("SELECT data FROM products WHERE id=ANY")) {
            assert.match(sql,/ORDER BY id FOR UPDATE/);
            return {rows:args[0].includes(product.id)?[{data:product}]:[],rowCount:1};
          }
          if(sql.startsWith("SELECT product_id, color, size, quantity, id FROM inventory_variants")) {
            return{rows:[{product_id:product.id,color:"Black",size:"M",quantity:available,id:"inv-test"}],rowCount:1};
          }
          if(sql.startsWith("SELECT data FROM offers WHERE code"))return{rows:[{data:deal}],rowCount:1};
          if(sql.startsWith("INSERT INTO customer_login_limits")){
            assert.match(args[0],/^checkout-contact:[a-f0-9]{64}$/);
            assert.equal(args[1],5);assert.equal(args[2],900);
            if(contactCount>=5)return {rows:[]};changes.contact=1;return {rows:[{window_end:"test-window"}]};
          }
          if(sql.startsWith("SELECT id,balance_paise,active,expires_at FROM gift_cards WHERE code=")){
            return args[0]===giftCode?{rowCount:1,rows:[{id:"card1",balance_paise:balance,active:true,expires_at:null}]}:{rowCount:0,rows:[]};
          }
          if(sql.startsWith("UPDATE gift_cards SET balance_paise=balance_paise-$2")){
            changes.debit+=args[1];updates++;return{rowCount:1};
          }
          if(sql.startsWith("INSERT INTO gift_card_redemptions")){
            changes.ledger={id:args[0],orderId:args[1],paise:args[2],actor:args[3]};
            return{rowCount:1};
          }
          if(sql.startsWith("UPDATE inventory_variants SET quantity=quantity-$3")){
            assert.deepEqual(args.slice(0,2),["inv-test",product.id]);
            const qty=Number(args[2]);
            if(available-changes.stockDebit<qty)return{rowCount:0,rows:[]};
            changes.stockDebit+=qty;return{rowCount:1,rows:[{id:"inv-test"}]};
          }
          if(sql.startsWith("INSERT INTO orders(id,data)")){
            changes.order=JSON.parse(args[1]);assert.equal(changes.stockContext[2],changes.order.id,"Stock ledger must identify the order");return{rowCount:1};
          }
          throw Error("Unexpected transactional checkout query: "+sql.slice(0,100));
        },
        release(){}
      };
    }
  };
  require("../services/store/checkout")(app,{
    pool,cleanText,requireAdmin:()=>{},requireOwner:()=>{},audit:async()=>{},
    getProducts:async()=>[product],ensureCustomerRecord:async()=>{},
    safeEqual:(a,b)=>a===b
  });
  const deal={code:'AER10',active:true,visible:true,minimumSubtotal:2500,discountType:'percent',discountValue:10};
  const originalQuery=pool.query;
  pool.query=async(sql,args)=>{
    if(sql.startsWith('SELECT data FROM offers WHERE code'))return {rows:[{data:deal}]};
    if(sql.startsWith('SELECT data FROM offers WHERE data'))return {rows:[deal,{...deal,visible:false},{...deal,expiresAt:'2020-01-01'},{...deal,active:false}].map(data=>({data}))};
    return originalQuery(sql,args);
  };
  const pub=reply();
  await routes.get('GET /api/coupons/public')({},pub,e=>{throw e});
  assert.deepEqual(pub.body.offers.map(o=>o.code),['AER10']);
  for(const [price,shipping,discount] of [[1999,79,0],[2000,0,0],[2499,0,0],[2500,0,250],[2599,0,259.9]]){
    product.price=price;
    const res=reply();
    await routes.get('POST /api/coupons/validate')({body:{couponCode:'AER10',items:[{id:product.id,color:'Black',size:'M',quantity:1}],subtotal:99999}},res);
    if(!discount){
      assert.equal(res.statusCode,400);
      assert.ok(res.body.error.includes('Add ₹'+(2500-price)+' more'));
    }
    else {
      assert.equal(res.body.discount,discount);
      assert.equal(res.body.total,price-discount);
      assert.equal(res.body.shipping,shipping);
    }
    const quote=reply();
    deal.minimumSubtotal=0;
    await routes.get('GET /api/coupons/validate')({query:{code:'AER10',subtotal:price}},quote,e=>{throw e});
    assert.equal(quote.body.shipping,shipping);assert.equal(quote.body.estimate,true);
    deal.minimumSubtotal=2500;
  }
  product.price=1000;
  pool.query=originalQuery;
  console.log('PASS offer visibility, eligibility, paise, shipping thresholds and server-priced coupon checks');
  async function send(method,attemptId,extra={}){
    const body={attemptId,customer,items:[{id:product.id,color:"Black",size:"M",quantity:1}],
      expectedTotal:1079,...extra};
    const res=reply(),route=routes.get("POST "+(method==="GIFT"?"/api/orders/gift":"/api/orders/cod"));
    assert.equal(typeof route,"function");
    await route({body,headers:{},ip:"127.0.0.1"},res,e=>{throw e;});
    return res;
  }
  // All attack-shaped requests use synthetic records only. Nothing is committed
  // when the displayed price is missing, tampered or the line is invalid.
  for (const [extra,status] of [
    [{expectedTotal:undefined},400],
    [{expectedTotal:1,subtotal:1,discount:99999,shipping:0,total:1},409],
    [{expectedTotal:"1079"},400],
    [{expectedTotal:NaN},400],
    [{items:[{id:product.id,color:"Black",size:"M",quantity:-1}]},400],
    [{items:[{id:product.id,color:"Black",size:"M",quantity:true}]},400],
    [{items:[{id:product.id,color:"Black",size:"M",quantity:1.5}]},400],
    [{items:[{id:"missing",color:"Black",size:"M",quantity:1}]},400],
    [{items:[{id:product.id,color:"Black",size:"M",quantity:1},{id:product.id,color:" black ",size:"m",quantity:1}]},400],
    [{couponCode:"AER10",expectedTotal:1,subtotal:2500},400]
  ]){
    const result=await send("COD",crypto.randomUUID(),extra);
    assert.equal(result.statusCode,status,JSON.stringify(result.body));
    assert.equal(orders.size,0);assert.equal(available,5);assert.equal(balance,107900);assert.equal(contactCount,0);
  }
  product.price=1100;
  assert.equal((await send("COD",crypto.randomUUID())).statusCode,409);
  product.price=0;
  assert.equal((await send("COD",crypto.randomUUID(),{expectedTotal:0})).statusCode,409);
  product.price=1000;
  assert.equal((await send("GIFT",crypto.randomUUID(),{giftCode,expectedTotal:1})).statusCode,409);
  assert.equal(balance,107900);
  const first=await send("GIFT",crypto.randomUUID(),{giftCode});
  assert.equal(first.statusCode,201,JSON.stringify(first.body));
  assert.equal(first.body.ok,true);
  assert.equal(first.body.receipt.total,1079);
  assert.equal(first.body.receipt.paymentStatus,"paid");
  assert.equal(first.body.receipt.items[0].quantity,1);
  assert.equal(first.body.receipt.firstName,orders.get(first.body.orderId).customer.name.split(/\s+/)[0]);
  assert.ok(!JSON.stringify(first.body.receipt).includes(giftCode));
  assert.ok(!Object.hasOwn(first.body.receipt,"email") && !Object.hasOwn(first.body.receipt,"phone"));
  assert.equal(balance,0);
  assert.equal(ledger.length,1);
  assert.equal(ledger[0].paise,107900);
  const order=orders.get(first.body.orderId);
  assert.equal(order.shipping,79);
  assert.equal(order.total,1079);
  assert.equal(order.paymentStatus,"paid");
  assert.equal(order.paymentMethod,"GIFT");
  assert.equal(order.orderStatus,"received");
  assert.equal(order.giftCardLast4,"AAAA");
  assert.ok(!JSON.stringify(order).includes(giftCode),"Raw gift code must not be stored in the order");

  // Same id and matching body must replay the existing order without another debit.
  const attempt=[...attempts.keys()][0];
  const repeated=await send("GIFT",attempt,{giftCode});
  assert.equal(repeated.body.orderId,first.body.orderId);
  assert.equal(balance,0);
  assert.equal(updates,1);
  assert.equal(ledger.length,1);

  const insufficient=await send("GIFT",crypto.randomUUID(),{giftCode});
  assert.equal(insufficient.statusCode,409);
  assert.match(insufficient.body.error,/insufficient/i);
  assert.equal(balance,0);assert.equal(orders.size,1);
  assert.ok(rollbacks>0);

  const invalid=await send("GIFT",crypto.randomUUID(),{giftCode:"not-valid"});
  assert.equal(invalid.statusCode,400);
  assert.equal(orders.size,1);

  const cod=await send("COD",crypto.randomUUID(),{
    items:[{id:product.id,color:"Black",size:"M",quantity:1,price:1,unitPrice:1,name:"forged",originalPrice:1}],
    subtotal:1,shipping:0,total:1,discount:9999,paymentStatus:"paid",orderStatus:"delivered",currency:"USD"
  });
  assert.equal(cod.statusCode,201,JSON.stringify(cod.body));
  assert.equal(orders.get(cod.body.orderId).paymentStatus,"pending");
  const placed=orders.get(cod.body.orderId);
  assert.equal(placed.total,1079);assert.equal(placed.subtotal,1000);assert.equal(placed.discount,0);
  assert.equal(placed.items[0].unitPrice,1000);assert.equal(placed.currency,"INR");assert.equal(placed.orderStatus,"received");
  assert.equal(contactCount,2,"only completed orders count, not replays or failures");
  assert.equal(cod.body.receipt.paymentStatus,"pending");
  assert.equal(cod.body.receipt.shipping,79);
  assert.equal(balance,0);
  assert.equal(ledger.length,1);
  assert.ok(commits>=2);
  assert.equal(available,3,'One GIFT and one COD order must reserve one unit each');
  assert.equal(stockDebits,2,'Checkout idempotency must not double-debit stock');
  contactCount=5;
  const limited=await send("COD",crypto.randomUUID());
  assert.equal(limited.statusCode,429);assert.equal(limited.headers["Retry-After"],"900");
  assert.equal(available,3);assert.equal(orders.size,2);
  console.log("PASS price tampering, mandatory confirmation, server-priced totals, exact stock variant and per-contact order limit");
  console.log("PASS checkout: funded gift-only orders debit once and rollback insufficient/invalid codes; COD still works");
}
async function addressesTest(){
  const {app,routes}=recorder(),records=new Map();
  const pool={async query(sql,args=[]){
    if(sql.startsWith("SELECT id,data,is_default FROM customer_addresses")){
      const rows=[...records.values()].filter(x=>x.user===args[0]).map(x=>({id:x.id,data:x.data,is_default:false}));
      return{rows,rowCount:rows.length};
    }
    if(sql.startsWith("SELECT COUNT(*)::integer AS n FROM customer_addresses")){
      return{rows:[{n:[...records.values()].filter(x=>x.user===args[0]).length}],rowCount:1};
    }
    if(sql.startsWith("INSERT INTO customer_addresses")){
      const [id,user,json]=args;const data=JSON.parse(json);
      records.set(id,{id,user,data});return{rows:[{id,data}],rowCount:1};
    }
    if(sql.startsWith("UPDATE customer_addresses")){
      const [id,user,json]=args,found=records.get(id);
      if(!found||found.user!==user)return{rows:[],rowCount:0};
      found.data=JSON.parse(json);return{rows:[{id,data:found.data}],rowCount:1};
    }
    if(sql.startsWith("DELETE FROM customer_addresses")){
      const [id,user]=args,found=records.get(id);
      if(!found||found.user!==user)return{rows:[],rowCount:0};
      records.delete(id);return{rows:[{id}],rowCount:1};
    }
    throw Error("Unexpected address DB query: "+sql);
  }};
  require("../services/store/customer-addresses")(app,{pool,cleanText});
  const call=async(method,path,user,body,params={})=>{
    const res=reply(),fn=routes.get(method+" "+path);
    await fn({session:{customer:{id:user}},body,params},res,e=>{throw e;});
    return res;
  };
  const first=await call("POST","/api/customer/addresses","cust-a",customer);
  assert.equal(first.statusCode,201,JSON.stringify(first.body));
  const id=first.body.address.id;
  assert.equal((await call("GET","/api/customer/addresses","cust-a")).body.addresses.length,1);
  assert.equal((await call("GET","/api/customer/addresses","cust-b")).body.addresses.length,0);
  const forbidden=await call("POST","/api/customer/addresses","cust-b",{...customer,id,city:"Other"});
  assert.equal(forbidden.statusCode,404);
  const leak=await call("DELETE","/api/customer/addresses/:id","cust-b",null,{id});
  assert.equal(leak.statusCode,404);
  const update=await call("POST","/api/customer/addresses","cust-a",{...customer,id,landmark:"Near Gate"});
  assert.equal(update.statusCode,200);
  assert.equal(update.body.address.landmark,"Near Gate");
  const invalid=await call("POST","/api/customer/addresses","cust-a",{...customer,postalCode:"abc"});
  assert.equal(invalid.statusCode,400);
  const removed=await call("DELETE","/api/customer/addresses/:id","cust-a",null,{id});
  assert.equal(removed.body.ok,true);
  assert.equal((await call("GET","/api/customer/addresses","cust-a")).body.addresses.length,0);
  console.log("PASS checkout: saved customer addresses are account-isolated, validated, editable and deletable");
}
(async()=>{await checkoutTest();await addressesTest();console.log("2/2 functional customer checkout API suites passed.");})().catch(e=>{console.error(e.stack||e);process.exitCode=1;});
