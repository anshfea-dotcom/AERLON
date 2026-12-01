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
 }finally{await pool.end();}
})().catch(error=>{console.error(error);process.exitCode=1;});
