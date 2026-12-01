"use strict";
const assert=require("node:assert/strict"), fs=require("node:fs"), vm=require("node:vm"), crypto=require("node:crypto");
const read=p=>fs.readFileSync(p,"utf8");
const core=read("public/assets/js/admin.js"), advanced=read("public/assets/js/admin-advanced.js"), bell=read("public/assets/js/admin-final.js"), html=read("public/admin.html");
for(const code of [core,advanced,bell])new vm.Script(code);
const start=core.indexOf("function normalizeAccent"),end=core.indexOf("function applyAdminAccent");
const ctx=vm.createContext({});vm.runInContext(core.slice(start,end)+";globalThis.normalize=normalizeAccent;globalThis.contrast=accentContrast;",ctx);
assert.equal(ctx.normalize("#F53"),"#FF5533");assert.equal(ctx.normalize("#FF5733"),"#FF5733");assert.equal(ctx.normalize("#12345"),null);assert.equal(ctx.normalize("red"),null);assert.equal(ctx.normalize("#ffffff;display:none"),null);
for(const c of ["#000000","#FFFFFF","#FF5733","#777777","#0080FF"])assert.ok(Math.max(ctx.contrast(c,"#000000"),ctx.contrast(c,"#FFFFFF"))>=4.5);
assert.ok(html.includes('id="customAdminColor"')&&html.includes('id="resetAdminColor"'));assert.ok(core.includes("localStorage.setItem(accentKey,color)"));assert.ok(core.includes("b.dataset.password||b.dataset.id"));assert.ok(core.includes("resetStaffPassword(u)"));assert.ok(advanced.includes("View Product")&&advanced.includes("Current quantity: ")&&advanced.includes("Acknowledged"));assert.ok(bell.includes("viewAdminProduct(item.productId)")&&bell.includes("setTimeout(refreshNotices,30000)"));
function recorder(){const routes=new Map();return {routes,app:Object.fromEntries(["get","post","patch","delete","put"].map(m=>[m,(p,...handlers)=>routes.set(m+" "+p,handlers)]))};}
function response(){return {code:200,body:null,headers:{},status(n){this.code=n;return this},set(k,v){this.headers[k]=v;return this},json(v){this.body=v;return this}};}
async function call(routes,key,req){const res=response();await routes.get(key).at(-1)(req,res,e=>{throw e});return res;}
(async()=>{
const staff=recorder();const users=[{id:"s1",role:"staff",active:true},{id:"m1",role:"manager",active:true}], revoked=[], audits=[];
const hashPassword=p=>({salt:"test-salt",hash:crypto.createHash("sha256").update(p).digest("hex")});
const ownerGuard=()=>{};
require("../services/store/staff")(staff.app,{pool:{query:async(sql,args)=>{assert.ok(sql.includes("->>'staffId'"));revoked.push(args[0]);return {rowCount:1};}},getStaff:async()=>users,putStaff:async()=>{},hashPassword,publicStaff:u=>({id:u.id,role:u.role}),requireAdmin:()=>{},requireOwner:ownerGuard,requirePermission:()=>()=>{},audit:async(...args)=>audits.push(args)});
const route="patch /api/admin/staff/:id";assert.equal(staff.routes.get(route)[1],ownerGuard);
for(const u of users){const good=await call(staff.routes,route,{params:{id:u.id},body:{password:"Test-password-123"},adminSession:{role:"owner"}});assert.equal(good.code,200);assert.equal(good.body.staff.role,u.role);assert.equal(u.passwordHash,hashPassword("Test-password-123").hash);assert.equal(good.body.staff.passwordHash,undefined);}
assert.deepEqual(revoked,["s1","m1"]);assert.equal(audits.length,2);assert.equal((await call(staff.routes,route,{params:{id:"s1"},body:{password:"short"}})).code,400);
const automation=recorder();let acknowledged=false,inserted=false;
const pool={query:async(sql,args)=>{
if(sql.startsWith("SELECT id,type,threshold"))return {rows:[{id:"rule",type:"low_stock",threshold:0}]};
if(sql.startsWith("SELECT id AS key"))return {rows:[{key:"inv_test",detail:"0"}]};
if(sql.startsWith("INSERT INTO automation_alerts")){if(inserted)return {rowCount:0};inserted=true;return {rowCount:1};}
if(sql.startsWith("SELECT id,name,type"))return {rows:[]};
if(sql.startsWith("SELECT a.id")){assert.ok(sql.includes("LEFT JOIN inventory_variants")&&sql.includes("a.acknowledged ASC"));return {rows:[{id:"alert",product_id:"p1",product_name:"Test Shirt",quantity:0,detail:"0",acknowledged}]};}
if(sql.startsWith("UPDATE automation_alerts")){acknowledged=true;return {rowCount:1};}
throw Error("Unexpected SQL");
}};
const automations=require("../services/store/advanced-automations");automations(automation.app,{pool,requireAdmin:()=>{},requireOwner:ownerGuard,audit:async()=>{}});
assert.equal((await automations.evaluate(pool)).created,1);assert.equal((await automations.evaluate(pool)).created,0);
const get="get /api/admin/automations";assert.equal((await call(automation.routes,get,{})).body.alerts[0].product_name,"Test Shirt");
assert.equal((await call(automation.routes,"patch /api/admin/automations/alerts/:id",{params:{id:"alert"}})).body.ok,true);
assert.equal((await call(automation.routes,get,{})).body.alerts[0].acknowledged,true);
console.log("PASS: HEX validation/contrast, UI wiring, both password reset handlers, zero-stock automation and acknowledgement (isolated route mocks).");
})().catch(e=>{console.error(e);process.exitCode=1;});
