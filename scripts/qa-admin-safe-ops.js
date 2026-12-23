"use strict";
/* Focused isolated regression: legacy HEX migration, RBAC and password rotation. */
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const source=fs.readFileSync(path.join(__dirname,"../services/store/products.js"),"utf8");
const start=source.indexOf("  function validateColors("),end=source.indexOf("  async function assertCategory",start);
assert.ok(start>=0&&end>start);
const validate=Function("publicError",source.slice(start,end)+"return validateColors;")(message=>new Error(message));
const asObject=x=>Object.fromEntries(Object.entries(x));
assert.deepEqual(asObject(validate(["Chocolate"],{"Chocolate":"#abc"}).colorHexes),{"Chocolate":"#AABBCC"});
assert.deepEqual(asObject(validate(["Legacy"],{}, {},["Legacy"]).colorHexes),{});
assert.deepEqual(asObject(validate(["Legacy","New"],{"New":"#345"}, {},["Legacy"]).colorHexes),{"New":"#334455"});
assert.deepEqual(asObject(validate(["Legacy"],undefined, {},["Legacy"]).colorHexes),{});
assert.throws(()=>validate(["Legacy","New"],{}, {},["Legacy"]),/HEX/);
assert.throws(()=>validate(["New"],{"New":"#badhex"}),/HEX/);
console.log("PASS: 3/6-digit HEX, only changed shades, and untouched legacy colours");
const createAccess=require("../services/store/security");
const access=createAccess({getStaff:async()=>[],pool:{}});
function response(){
  return {statusCode:200,body:null,status(code){this.statusCode=code;return this;},
    set(){return this;},json(value){this.body=value;return this;}};
}
{
  const res=response();let next=false;
  access.requirePermission("staff.password.reset")({adminSession:{role:"staff",permissions:[]}},res,()=>{next=true});
  assert.equal(res.statusCode,403);assert.equal(next,false);
}
{
  const res=response();let next=false;
  access.requirePermission("staff.password.reset")({adminSession:{role:"staff",permissions:["staff.password.reset"]}},res,()=>{next=true});
  assert.equal(next,false);assert.equal(res.statusCode,403);
  assert.equal(access.validatePermissions(["staff.password.reset"]),null);
  assert.equal(access.can({role:"owner"},"staff.password.reset"),true);
}
(async()=>{
  const rows=[
    {id:"s1",username:"team1",displayName:"Team 1",role:"staff",active:true,salt:"old",passwordHash:"old",permissions:[]},
    {id:"s2",username:"team2",displayName:"Team 2",role:"staff",active:true,salt:"old",passwordHash:"old",permissions:[]},
    {id:"m1",username:"lead",displayName:"Lead",role:"manager",active:true,salt:"old",passwordHash:"old",permissions:[]}
  ];
  const handlers={post:new Map(),get:new Map(),patch:new Map(),delete:new Map()},deletes=[],audit=[];
  const app=Object.fromEntries(Object.keys(handlers).map(method=>[method,(route,...functions)=>handlers[method].set(route,functions.at(-1))]));
  require("../services/store/staff")(app,{
    pool:{connect:async()=>({release(){},query:async(sql,params)=>{
      if(sql.includes("DELETE FROM user_sessions")){
        assert.ok(sql.includes("sess->'admin'->>'staffId'=$1"));
        deletes.push(params[0]);
      }
      return {rowCount:1,rows:[]};
    }})},
    cleanText:(value,length)=>String(value||"").trim().slice(0,length),
    safeEqual:(a,b)=>a===b,getStaff:async()=>rows,verifyPassword:()=>true,
    effectivePermissions:user=>user.permissions||[],audit:async(...args)=>audit.push(args),
    requireAdmin:(req,res,next)=>next(),SESSION_COOKIE:"admin",
    requireOwner:(req,res,next)=>next(),publicStaff:user=>({id:user.id,role:user.role,username:user.username,displayName:user.displayName}),
    ROLE_PERMISSIONS:access.ROLE_PERMISSIONS,validatePermissions:access.validatePermissions,
    hashPassword:value=>({salt:"rotated",hash:"hashed:"+value}),
    putStaff:async user=>{const old=rows.find(r=>r.id===user.id);Object.assign(old,user);},
    removeStaff:async()=>{},requirePermission:()=>((_req,_res,next)=>next())
  });
  const reset=handlers.post.get("/api/admin/staff/:id/reset-password");
  assert.ok(reset,"Dedicated reset route is registered");
  const execute=async(id,role,password,confirmPassword,staffId)=>{
    const res=response();await reset({params:{id},body:{password,confirmPassword},adminSession:{role,staffId,username:"tester"}},res,err=>{if(err)throw err});return res;
  };
  assert.equal((await execute("s2","owner","StrongEnough11","different")).statusCode,400);
  assert.equal(rows[1].passwordHash,"old");
  assert.equal((await execute("m1","manager","StrongEnough11","StrongEnough11","s1")).statusCode,403);
  assert.equal((await execute("s1","staff","StrongEnough11","StrongEnough11","s1")).statusCode,403);
  assert.equal((await execute("s2","manager","StrongEnough11","StrongEnough11","s1")).statusCode,403);
  assert.equal(rows[1].passwordHash,"old");
  assert.equal(deletes.length,0);
  assert.equal((await execute("s2","owner","StrongEnough11","StrongEnough11")).statusCode,200);
  assert.equal(rows[1].passwordHash,"hashed:StrongEnough11");
  assert.equal((await execute("m1","owner","OwnerReset987","OwnerReset987")).statusCode,200);
  assert.deepEqual(deletes,["s2","m1"]);
  assert.ok(audit.every(entry=>entry[1]==="staff.password_reset"));
  const getList=handlers.get.get("/api/admin/staff");
  const staffRes=response();await getList({adminSession:{role:"staff"}},staffRes,err=>{if(err)throw err});
  assert.ok(staffRes.body.staff.every(u=>u.role==="staff"));
  console.log("PASS: owner-only password reset, two-password confirmation and session revocation");
  const queries=[];
  const autoHandlers={get:new Map()};
  require("../services/store/advanced-automations")(
    {get:(route,...fns)=>autoHandlers.get.set(route,fns.at(-1)),post:()=>{},patch:()=>{}},
    {pool:{query:async sql=>{queries.push(sql);return sql.includes("FROM automation_rules")?{rows:[]}:{rows:[{id:"alert1",product_id:"p1",product_name:"Shirt",sku:"AE1",color:"Brown",size:"M",quantity:0}]};}},
     requireAdmin:()=>{},requireOwner:()=>{},audit:async()=>{}}
  );
  const res=response();
  await autoHandlers.get.get("/api/admin/automations")({},res,err=>{if(err)throw err});
  assert.equal(res.body.alerts[0].product_id,"p1");
  assert.ok(queries.some(q=>q.includes("LEFT JOIN inventory_variants")&&q.includes("LEFT JOIN products")));
  console.log("PASS: stock automation returns actionable real product identity");
})().catch(err=>{console.error(err);process.exitCode=1;});
