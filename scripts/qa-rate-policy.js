"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {rateKey,networkIdentity,strictPolicy,edgeGroup,reserveCounter,releaseCounter}=require("../services/store/rate-policy");
(async()=>{
 const secret="synthetic-rate-test";
 assert.equal(networkIdentity("192.0.2.1"),"192.0.2.1");
 assert.equal(networkIdentity("not-an-ip"),null);
 assert.equal(networkIdentity("2001:db8:abcd:1200::1"),networkIdentity("2001:db8:abcd:1200::9"));
 const identity="test@example.invalid";
 const a=rateKey("account",identity,secret);
 assert.match(a,/^account:[a-f0-9]{64}$/);
 assert.ok(!a.includes(identity));assert.notEqual(a,rateKey("other",identity,secret));
 assert.notEqual(a,rateKey("account",identity,"another-secret"));
 for(const [method,path,group] of [
  ["POST","/api/orders/cod","cod-order"],["POST","/API/ORDERS/COD/","cod-order"],
  ["POST","/api/orders/gift","gift-payment"],["GET","/api/coupons/validate","coupon-quote"],
  ["POST","/api/coupons/validate","coupon-quote"],["POST","/api/auth/login","customer-login"],
  ["POST","/api/admin/login","admin-login"],["POST","/api/auth/forgot-password","forgot"],
  ["POST","/api/storefront/newsletter","newsletter"],["POST","/api/orders/fixture/cancel","order-cancel"],
  ["POST","/api/products/fixture/reviews","product-feedback"],["PATCH","/api/admin/products/a","admin-write"],
  ["POST","/api/customer/addresses","customer-write"],["DELETE","/api/wishlist/test","customer-write"]
 ])assert.equal(strictPolicy(method,path)[0],group);
 assert.notEqual(strictPolicy("POST","/api/orders/cod")[0],strictPolicy("POST","/api/coupons/validate")[0]);
 assert.equal(strictPolicy("GET","/api/products"),null);assert.equal(strictPolicy("OPTIONS","/api/orders/cod"),null);
 assert.equal(edgeGroup("/api/products"),"api");assert.equal(edgeGroup("/product-media/a.webp"),"media");
 assert.equal(edgeGroup("/product/test"),"page");assert.equal(edgeGroup("/assets/js/storefront.js"),null);assert.equal(edgeGroup("/health"),null);
 let args;
 const db={query:async(sql,p)=>{args=p;assert.match(sql,/ON CONFLICT \(key\) DO UPDATE/);assert.match(sql,/l.attempts < \$2/);return {rows:[{window_end:"test-window"}]}}};
 assert.equal(await reserveCounter(db,a,5,900),"test-window");assert.deepEqual(args,[a,5,900]);
 assert.equal(await reserveCounter({query:async()=>({rows:[]})},a,5,900),null);
 await releaseCounter({query:async(sql,p)=>{assert.match(sql,/expires=\$2/);assert.deepEqual(p,[a,"test-window"])}},a,"test-window");
 const worker=fs.readFileSync("worker/index.mjs","utf8");
 assert.ok(worker.indexOf("AERLON_API_BURST.limit")<worker.indexOf("const response = await scope.run(state"));
 assert.match(worker,/ratePolicy\.strictPolicy\(request.method,url.pathname\)/);
 assert.match(worker,/"Retry-After": String\(seconds\)/);
 assert.match(fs.readFileSync("wrangler.jsonc","utf8"),/"name":"AERLON_API_BURST"/);
 console.log("PASS operation-specific rate limits, hashed network identities, edge prefilter and atomic counter contract");
})().catch(e=>{console.error(e);process.exitCode=1});
