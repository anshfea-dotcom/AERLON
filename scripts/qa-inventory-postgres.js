"use strict";
const assert=require("node:assert/strict");
const {Pool}=require("pg");
const install=require("../services/store/inventory-ledger");
const {restoreStock}=require("../services/store/stock-restoration");
const {stockContext}=require("../services/store/stock-context");
(async()=>{
 // CI creates a disposable database. Never accept DATABASE_URL or production credentials.
 if(!process.env.INVENTORY_TEST_DATABASE_URL)throw Error("Set INVENTORY_TEST_DATABASE_URL to a disposable database.");
 const url=new URL(process.env.INVENTORY_TEST_DATABASE_URL);
 if(!["localhost","127.0.0.1"].includes(url.hostname)||url.pathname!=="/inventory_test")throw Error("Inventory QA only runs against local inventory_test.");
 const pool=new Pool({connectionString:url.href,max:6});
 try{
  await require("./qa-admin-postgres")(pool);
  await pool.query(`CREATE TABLE products(id text PRIMARY KEY,data jsonb NOT NULL,updated_at timestamptz DEFAULT NOW());
    CREATE TABLE orders(id text PRIMARY KEY,data jsonb NOT NULL,updated_at timestamptz DEFAULT NOW());
    CREATE TABLE inventory_variants(id text PRIMARY KEY,product_id text NOT NULL REFERENCES products(id),color text NOT NULL,size text NOT NULL,quantity int NOT NULL CHECK(quantity>=0),updated_at timestamptz DEFAULT NOW());
    INSERT INTO products VALUES('p','{}');
    INSERT INTO inventory_variants(id,product_id,color,size,quantity) VALUES('v','p','Coffee Brown','XL',10);`);
  await install(pool);await install(pool);
  const qty=async()=>Number((await pool.query("SELECT quantity FROM inventory_variants WHERE id='v'")).rows[0].quantity);
  assert.equal(await qty(),10,"migration preserves existing units");
  const tx=async fn=>{const db=await pool.connect();try{await db.query("BEGIN");const result=await fn(db);await db.query("COMMIT");return result;}catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}};
  const reserve=async(id,n)=>tx(async db=>{
   await stockContext(db,"order_placed","qa",id);
   const taken=await db.query("UPDATE inventory_variants SET quantity=quantity-$2 WHERE id=$1 AND quantity>=$2 RETURNING id",["v",n]);
   if(!taken.rowCount)return false;
   const order={id,stockReservations:[{kind:"variant",id:"v",quantity:n}]};
   await db.query("INSERT INTO orders(id,data) VALUES($1,$2::jsonb)",[id,JSON.stringify(order)]);return true;
  });
  const release=async(id,operationId,items=null)=>tx(async db=>{
   const order=(await db.query("SELECT data FROM orders WHERE id=$1 FOR UPDATE",[id])).rows[0].data;
   const result=await restoreStock(db,order,{operationId,items,reason:"test_return",actor:"qa"});
   await db.query("UPDATE orders SET data=$2::jsonb WHERE id=$1",[id,JSON.stringify(order)]);return result;
  });
  assert.equal(await reserve("order1",2),true);assert.equal(await qty(),8);
  assert.equal((await release("order1","partial-one",[{lineIndex:0,quantity:1}])).restored,1);assert.equal(await qty(),9);
  assert.equal((await release("order1","partial-one",[{lineIndex:0,quantity:1}])).replayed,true);assert.equal(await qty(),9);
  await assert.rejects(release("order1","too-many",[{lineIndex:0,quantity:2}]));
  await release("order1","full-cancel");assert.equal(await qty(),10);
  await release("order1","full-cancel");assert.equal(await qty(),10);
  const movements=(await pool.query("SELECT delta,reason,actor,order_id FROM stock_movements WHERE order_id='order1' ORDER BY id")).rows;
  assert.deepEqual(movements.map(x=>x.delta),[-2,1,1]);assert.ok(movements.every(x=>x.actor==="qa"));
  await pool.query("UPDATE inventory_variants SET quantity=1 WHERE id='v'");
  const winners=await Promise.all([reserve("race1",1),reserve("race2",1)]);
  assert.equal(winners.filter(Boolean).length,1);assert.equal(await qty(),0);
  await assert.rejects(pool.query("DELETE FROM inventory_variants WHERE id='v'"));
  await assert.rejects(tx(async db=>{await db.query("UPDATE inventory_variants SET quantity=10 WHERE id='v'");throw Error("rollback");}));
  assert.equal(await qty(),0);
  await release(winners[0]?"race1":"race2","full-cancel");assert.equal(await qty(),1);
  await assert.rejects(pool.query("UPDATE inventory_variants SET quantity=-1 WHERE id='v'"));
  console.log("PASS PostgreSQL migration, 10→8→10, partial return/replay, rollback, actor/order log, concurrent last unit and protected variant deletion.");
  const {expireOrder}=require("../services/store/payment-reservations");
  const {confirmCapturedPayment}=require("../services/store/payment");
  assert.equal(await reserve("online1",1),true);assert.equal(await qty(),0);
  const online=(await pool.query("SELECT data FROM orders WHERE id='online1'")).rows[0].data;
  Object.assign(online,{orderStatus:"awaiting_payment",paymentStatus:"created",razorpayOrderId:"order_qa",total:100,currency:"INR",reservationExpiresAt:"2020-01-01T00:00:00.000Z"});
  await pool.query("UPDATE orders SET data=$1 WHERE id='online1'",[online]);
  const failed={id:"pay_failed",order_id:"order_qa",status:"failed"};
  const gateway={orders:{fetch:async()=>({id:"order_qa",status:"attempted",amount_paid:0}),fetchPayments:async()=>({count:1,items:[{...failed,status:"authorized"}]})}};
  assert.equal(await expireOrder(pool,gateway,"online1"),false);assert.equal(await qty(),0);
  gateway.orders.fetchPayments=async()=>({count:1,items:[failed]});
  assert.equal(await expireOrder(pool,gateway,"online1"),true);assert.equal(await qty(),1);
  assert.equal(await expireOrder(pool,gateway,"online1"),false);assert.equal(await qty(),1);
  const payment={id:"pay_late",order_id:"order_qa",status:"captured",currency:"INR",amount:10000};
  assert.equal((await confirmCapturedPayment(pool,payment)).refundRequired,true);
  assert.equal((await confirmCapturedPayment(pool,payment)).refundRequired,true);
  assert.equal(await qty(),1);
  assert.equal((await pool.query("SELECT data FROM orders WHERE id='online1'")).rows[0].data.paymentStatus,"refund_required");
  console.log("PASS expired unpaid hold, authorization protection, repeated expiry and late capture reconciliation.");
  await require("./qa-rate-postgres")(pool);
  // Exercise the owner routes with real PostgreSQL and isolated data only.
  const db=await pool.connect();
  try{
    await db.query("BEGIN");
    await db.query(`CREATE TEMP TABLE orders(id text primary key,data jsonb) ON COMMIT DROP;
      CREATE TEMP TABLE inventory_release_events(order_id text,reason text,created_at timestamptz) ON COMMIT DROP;
      CREATE TEMP TABLE store_settings(key text primary key,data jsonb,updated_at timestamptz) ON COMMIT DROP`);
    for(const [id,at,paymentStatus] of [["included","2026-11-30T18:30:00.000Z","paid"],["previous","2026-11-30T18:29:59.999Z","paid"],["pending","2026-12-01T10:00:00.000Z","pending"]]){
      const order={orderStatus:"delivered",paymentStatus,statusHistory:[{status:"delivered",at}],total:599.99,items:[{id:"p1",quantity:2}]};
      await db.query("INSERT INTO orders VALUES ($1,$2)",[id,order]);
    }
    const handlers={};
    require("../services/store/profit")({get:(path,...args)=>handlers.get=args.at(-1),put:(path,...args)=>handlers.put=args.at(-1)},{pool:db,audit:async()=>{}});
    const month="2026-12",response={set(){return this},status(status){this.code=status;return this},json(payload){this.data=payload}};
    const fail=e=>{throw e};
    await handlers.get({query:{month}},response,fail);
    assert.equal(response.data.count,1);
    assert.equal(response.data.gross,59999);
    const {labels}=require("../public/assets/js/admin-profit");
    const body={month,revision:0,basis:response.data.basis,units:[{id:"p1",cost:"201.05"}],expenses:Object.fromEntries(Object.keys(labels).map(k=>[k,"0"]))};
    await handlers.put({body},response,fail);
    assert.equal(response.data.revision,1);
    await handlers.put({body:{...body,revision:1,expenses:{...body.expenses,shipping:"42.35"}}},response,fail);
    await handlers.get({query:{month}},response,fail);
    assert.equal(response.data.products[0].cost,20105);
    assert.equal(response.data.expenses.shipping,4235);
    assert.equal(response.data.revision,2);
    assert.equal(response.data.changed,false);
    await handlers.put({body},response,fail);
    assert.equal(response.code,409);
    console.log("PASS owner P&L IST boundary, pending exclusion, PostgreSQL saves, reload and conflicts");
  }finally{await db.query("ROLLBACK");db.release()}
 }finally{await pool.end();}
})().catch(error=>{console.error(error);process.exitCode=1;});
