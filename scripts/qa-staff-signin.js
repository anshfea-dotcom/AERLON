'use strict';
// Real local Express session and staff authentication; synthetic accounts only.
const assert=require('node:assert/strict'),express=require('express'),session=require('express-session');
const createAccess=require('../services/store/security'),register=require('../services/store/staff');
process.env.SESSION_SECRET="local-staff-fixture-only";
const buckets=new Map();
const app=express(),store=new session.MemoryStore(),challenges=new Map();
app.use(express.json());
app.use(session({name:'qa_admin',secret:'local-qa-not-production',store,resave:false,saveUninitialized:false,cookie:{httpOnly:true,sameSite:'lax',maxAge:3600000}}));
let passwordChecks=0,loginAudits=0;
const pool={query:async(sql,args)=>{
  const sid=args[0];
  if(sql.startsWith('INSERT INTO customer_login_limits')){
    const n=buckets.get(sid)||0;
    if(n>=args[1])return{rows:[]};
    buckets.set(sid,n+1);return{rows:[{window_end:"fixture-window"}]};
  }
  if(sql.startsWith('UPDATE customer_login_limits')){buckets.set(sid,Math.max(0,(buckets.get(sid)||0)-1));return{rowCount:1};}
  if(sql.includes('SET admin_challenge_hash = $2')){
    if(!store.sessions[sid])return {rowCount:0};
    challenges.set(sid,{hash:args[1],expires:Date.now()+300000});return {rowCount:1};
  }
  if(sql.includes('SET admin_challenge_hash = NULL')){
    const entry=challenges.get(sid);
    if(!store.sessions[sid]||!entry||entry.hash!==args[1]||entry.expires<=Date.now())return {rowCount:0};
    challenges.delete(sid);return {rowCount:1};
  }
  if(sql.includes('remaining')&&sql.includes('user_sessions'))return {rows:[{remaining:1800000}]};
  throw Error('Unexpected test query');
}};
let accounts=[];
const access=createAccess({getStaff:async()=>accounts,pool});
const manager=access.hashPassword('local-manager-test');
accounts=[{id:'local-manager',username:'qa-manager',displayName:'Test manager',role:'manager',active:true,salt:manager.salt,passwordHash:manager.hash,permissions:['dashboard.view','orders.view']}];
register(app,{...access,pool,getStaff:async()=>accounts,cleanText:(v,max)=>String(v||'').trim().slice(0,max),verifyPassword:(...args)=>{passwordChecks++;return access.verifyPassword(...args)},audit:async(_user,event)=>{if(event==='login')loginAudits++},SESSION_COOKIE:'qa_admin'});
app.use((err,_req,res,_next)=>res.status(500).json({error:'Local test error'}));
const server=app.listen(0,'127.0.0.1',async()=>{
 const base='http://127.0.0.1:'+server.address().port;
 function browser(){
  let cookie='';
  async function req(path,opts={}){
   const r=await fetch(base+path,{...opts,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...opts.headers}});
   const set=r.headers.get('set-cookie');if(set)cookie=set.split(';')[0];
   return {status:r.status,data:await r.json().catch(()=>({}))};
  }
  return {
   challenge:()=>req('/api/admin/login-challenge',{method:'POST',headers:{'X-Admin-Login':'1'}}),
   login:(token,password='local-manager-test')=>req('/api/admin/login',{method:'POST',headers:{'X-Admin-Login-Token':token},body:JSON.stringify({username:'qa-manager',password})}),
   req,forget:()=>cookie=''
  };
 }
 try{
  let fresh=browser();const first=await fresh.challenge();assert.equal(first.status,200);assert.equal((await fresh.login(first.data.token)).status,200);
  const me=await fresh.req('/api/admin/me');assert.equal(me.status,200);assert.equal(me.data.role,'manager');assert.equal(me.data.isOwner,false);assert.deepEqual(me.data.permissions,['dashboard.view','orders.view']);
  assert.equal((await fresh.req('/api/admin/staff')).status,403);
  // A normal overlapping challenge in the same browser supersedes the older request.
  const overlap=browser();const a=await overlap.challenge();await overlap.challenge();
  const before=passwordChecks;const expired=await overlap.login(a.data.token);assert.equal(expired.status,403);assert.equal(expired.data.reason,'admin_challenge_expired');assert.equal(passwordChecks,before);
  const renewed=await overlap.challenge();assert.equal((await overlap.login(renewed.data.token)).status,200);
  const wrong=browser(),w=await wrong.challenge(),bad=await wrong.login(w.data.token,'not-the-password');assert.equal(bad.status,401);assert.equal(bad.data.reason,undefined);
  const replay=await wrong.login(w.data.token);assert.equal(replay.status,403);assert.equal(replay.data.reason,'admin_challenge_expired');
  const cookiesBlocked=browser(),cb=await cookiesBlocked.challenge();cookiesBlocked.forget();assert.equal((await cookiesBlocked.login(cb.data.token)).status,403);
  // Wrong passwords count before expensive authentication; fresh challenges do not bypass shared counters.
  for(let i=0;i<9;i++){const f=browser(),token=await f.challenge();assert.equal((await f.login(token.data.token,"wrong")).status,401);}
  const blocked=browser(),bc=await blocked.challenge();const checks=passwordChecks;
  assert.equal((await blocked.login(bc.data.token)).status,429);assert.equal(passwordChecks,checks);
  assert.equal(loginAudits,2);console.log('PASS real local manager sign-in, role restrictions, expired challenge recovery, bad password, one-time use and required session cookie');
 }catch(e){console.error(e);process.exitCode=1}finally{server.close()}
});
