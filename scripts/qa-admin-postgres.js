"use strict";
// Only invoked by the localhost-only inventory_test harness. All fixture tables
// are connection-local and this connection is discarded when the checks finish.
const assert=require("node:assert/strict");
module.exports=async function checkAdminTransactions(pool){
  const db=await pool.connect();
  try{
    await db.query(`CREATE TEMP TABLE customers(id text PRIMARY KEY,name text,email text,phone text,created_at timestamptz);
      CREATE TEMP TABLE orders(id text PRIMARY KEY,data jsonb,created_at timestamptz);
      INSERT INTO customers SELECT 'c'||n,'Fixture '||n,'client'||n||'@example.test','900000000'||n,now()
        FROM generate_series(1,51) n;
      CREATE TEMP TABLE staff(id text PRIMARY KEY,username text,data jsonb,updated_at timestamptz);
      CREATE TEMP TABLE user_sessions(sid text PRIMARY KEY,sess json);
      CREATE TEMP TABLE audit_logs(actor text, role text, action text, details jsonb, created_at timestamptz,
          CONSTRAINT simulate_unavailable CHECK (false));`);
    const customer={email:" Client1@example.test ",phone:"9000000001",address:"Example lane"};
    for(const [id,contact] of [
      ["match1",customer],["match2",customer],
      ["email-only",{...customer,phone:"9000000002"}],["phone-only",{...customer,email:"other@example.test"}]
    ]){
      await db.query("INSERT INTO orders VALUES($1,$2::jsonb,now())",[id,JSON.stringify({customer:contact,items:[],total:100})]);
    }
    const handlers={};
    const app=Object.fromEntries(["get","post","patch","delete"].map(method=>[method,(path,...fns)=>handlers[method+path]=fns.at(-1)]));
    const call=async(route,req={})=>{
      let out;
      await handlers[route](req,{set(){return this},json(value){out=value}},e=>{throw e});
      return out;
    };
    require("../services/store/customer-directory")(app,{pool:db,requireAdmin(){},requirePermission:()=>()=>{}});
    const first=await call("get/api/admin/customers");
    assert.equal(first.customers.length,50);
    const second=await call("post/api/admin/customers/search",{body:{after:first.next}});
    assert.equal(second.customers.length,1);
    assert.equal(second.next,null);
    assert.equal(new Set([...first.customers,...second.customers].map(c=>c.id)).size,51);
    const found=await call("post/api/admin/customers/search",{body:{search:"CLIENT1@example.test"}});
    assert.equal(found.customers.length,1);
    assert.equal(found.customers[0].orderCount,2);
    assert.ok(!("orders" in found.customers[0]));
    assert.ok(!JSON.stringify(found).includes("Example lane"));
    const history=await call("get/api/admin/customers/:id/orders",{params:{id:"c1"},query:{}});
    assert.deepEqual(history.orders.map(o=>o.id).sort(),["match1","match2"]);
    assert.equal(history.orders[0].address,customer.address);
    console.log("PASS: paged directory, exact contact matching and separate histories in PostgreSQL");

    const pinned={query:db.query.bind(db),connect:async()=>({query:db.query.bind(db),release(){}})};
    const repo=require("../services/store/repository")({pool:pinned});
    const access=require("../services/store/security")({pool:pinned,getStaff:repo.getStaff});
    require("../services/store/staff")(app,{pool:pinned,...repo,...access,hashPassword:()=>({hash:"new-fixture",salt:"new-salt"})});
    await repo.putStaff({id:"fixture",username:"qa",role:"staff",passwordHash:"old-fixture"});
    for(const staffId of ["fixture","fixture-other"]){
      await db.query("INSERT INTO user_sessions VALUES ($1,$2::json)",[staffId,JSON.stringify({admin:{staffId}})]);
    }
    const reset=()=>call("post/api/admin/staff/:id/reset-password",{
      adminSession:{role:"owner",username:"QA"},params:{id:"fixture"},
      body:{password:"fixture-only",confirmPassword:"fixture-only"}
    });
    const sessionIds=async()=> (await db.query("SELECT sid FROM user_sessions ORDER BY sid")).rows.map(r=>r.sid);
    await assert.rejects(reset(),e=>e.constraint==="simulate_unavailable");
    assert.equal((await repo.getStaff())[0].passwordHash,"old-fixture");
    assert.deepEqual(await sessionIds(),["fixture","fixture-other"]);
    await db.query("ALTER TABLE audit_logs DROP CONSTRAINT simulate_unavailable");
    assert.equal((await reset()).ok,true);
    assert.equal((await repo.getStaff())[0].passwordHash,"new-fixture");
    assert.deepEqual(await sessionIds(),["fixture-other"]);
    assert.deepEqual((await db.query("SELECT action FROM audit_logs")).rows,[{action:"staff.password_reset"}]);
    console.log("PASS: staff updates, exact session revocation and audit records commit or roll back together");
  }finally{db.release(true)}
};
