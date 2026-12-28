"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { sendSafeError, safeStatus, errorCode, safeErrorBody, isSourceMapPath } = require("../services/store/safe-errors");

function response(error, fallback) {
  const result = { headersSent: false, statusCode: 200, getHeader: () => null };
  result.status = code => { result.statusCode = code; return result; };
  result.json = value => { result.body = value; return result; };
  sendSafeError({requestId: "test-request-id"}, result, error, fallback);
  return result;
}
for (const confidential of [
  "postgres://user:secret@private/db",
  "/srv/app/services/database.js:101",
  "SELECT * FROM customers WHERE email='private@example.com'",
  "Bearer sensitive-token",
  "SMTP_PASS and RESEND_API_KEY missing"
]) {
  const res = response(Object.assign(new Error(confidential), {status:500}));
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, {
    error: "Internal server error",
    code: "INTERNAL_ERROR",
    requestId: "test-request-id"
  });
  assert.ok(!JSON.stringify(res.body).includes(confidential));
}
assert.equal(response({message:"SQL failure",status:409}).body.error,"Request conflict");
assert.equal(response({message:"SQL failure",status:503}).body.error,"Service unavailable");
assert.equal(response({message:"SQL failure",status:799}, 503).statusCode,503);
assert.equal(response({message:"secret",statusCode:400}).statusCode,400);
assert.equal(safeStatus({status:200}),500);
assert.equal(errorCode(429),"RATE_LIMITED");

function walk(dir) {
  return fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry => {
    const full=path.join(dir,entry.name);
    if(entry.isDirectory()) return walk(full);
    return entry.name.endsWith(".js") ? [full] : [];
  });
}
const runtimeFiles = ["server.js", ...walk("services"), ...walk("public/assets/js")];
for (const file of runtimeFiles) {
  const source=fs.readFileSync(file,"utf8");
  const lines=source.split(/\r?\n/);
  lines.forEach((line,index)=>{
    const prefix=`${file}:${index+1}`;
    assert.ok(!/\b(?:err|error|e)\.stack\b/.test(line),prefix+" exposes stack property");
    assert.ok(!/\.json\(\s*\{\s*error\s*:\s*(?:error|err|e)\.message\b/.test(line),prefix+" returns raw exception message");
    assert.ok(!/console\.(?:log|warn|error|info|debug)\([^;\n]*(?:\b(?:err|error|e)\.(?:message|stack)\b|,\s*(?:err|error|e)\s*\)|req\.(?:body|headers|cookies)|JSON\.stringify\(req)/.test(line),prefix+" logs raw exception or request data");
  });
}
const server=fs.readFileSync("server.js","utf8");
assert.match(server,/req\.requestId\s*=\s*crypto\.randomUUID\(\)/);
assert.match(server,/isSourceMapPath\(req\.path\)/);
assert.match(fs.readFileSync("services/production-runtime.js","utf8"),/process\.env\.DEBUG\s*=\s*""/);
for (const url of ["/app.js.map", "/app.js%2emap", "/app.js.MAP", "/app.js.map/", "/%ZZ"]) {
  assert.equal(isSourceMapPath(url), true, url);
}
assert.equal(isSourceMapPath("/app.js"), false);
assert.deepEqual(safeErrorBody(500,"test-id"), {error:"Internal server error",code:"INTERNAL_ERROR",requestId:"test-id"});
assert.deepEqual(safeErrorBody(503,"test-id"), {error:"Service unavailable",code:"UNAVAILABLE",requestId:"test-id"});
for (const entry of ["server.js","services/catalogue/server.js","services/media/server.js"]) {
  assert.match(fs.readFileSync(entry,"utf8"), /production-runtime["']\)\.install\(\)/);
}
for(const file of fs.readdirSync("public",{recursive:true})){
  assert.ok(!String(file).endsWith(".map"),"Public source map cannot ship: "+file);
}
const { safeAuditDetails } = require("../services/production-audit-details");
assert.deepEqual(safeAuditDetails({
  orderId: "ORDER-123", count: 2, active: true, role: "staff",
  password: "test-password", token: "test-token", cookie: "test-cookie",
  email: "private@example.com", title: "private user input",
  reference: "private transaction reference", code: "private code",
  nested: { apiKey: "test-secret" }
}), { orderId: "ORDER-123", count: 2, active: true, role: "staff" });
for (const file of walk("public")) {
  assert.ok(!/sourceMappingURL\s*=/.test(fs.readFileSync(file,"utf8")), file+" contains source-map reference");
}
console.log("Production security response and information-leakage tests passed.");

// Test transport policy using the same wrapper that the production Worker invokes.
(async () => {
  const {enforceProductionHttps} = require("../services/http-policy");
  let handled = 0;
  const handler = () => {
    handled++;
    return new Response("secure page", {headers: {"Cache-Control": "no-store", "Set-Cookie": "fixture=1; Secure; HttpOnly"}});
  };
  for (const host of ["aerlon.in", "www.aerlon.in"]) {
    for (const pathname of ["/", "/admin.html?view=orders", "/assets/js/admin.js?v=1", "/%2F%2Fevil.example"]) {
      for (const method of ["GET", "HEAD"]) {
        const result = await enforceProductionHttps(new Request("http://" + host + pathname, {method,headers:{"X-Forwarded-Proto":"https"}}), true, handler);
        assert.equal(result.status,308);
        assert.equal(result.headers.get("Location"),"https://" + host + pathname);
        assert.equal(result.headers.has("Set-Cookie"),false);
        assert.equal(result.headers.has("Strict-Transport-Security"),false);
      }
    }
    for (const method of ["POST","PUT","DELETE","OPTIONS"]) {
      const result = await enforceProductionHttps(new Request("http://" + host + "/api/admin/login",{method}), true, handler);
      assert.equal(result.status,403);
      assert.equal(result.headers.has("Location"),false);
      assert.equal(result.headers.has("Set-Cookie"),false);
    }
  }
  assert.equal(handled,0,"HTTP requests must not reach the application");
  for (const host of ["aerlon.in","www.aerlon.in"]) {
    const secure = await enforceProductionHttps(new Request("https://" + host + "/admin.html",{headers:{"X-Forwarded-Proto":"http"}}),true,handler);
    assert.equal(secure.status,200);
    assert.equal(secure.headers.get("Strict-Transport-Security"),"max-age=31536000");
    assert.equal(secure.headers.get("Set-Cookie"),"fixture=1; Secure; HttpOnly");
    assert.equal(await secure.text(),"secure page");
    const cached = await enforceProductionHttps(new Request("https://" + host + "/assets/js/admin.js"),true,()=>new Response(null,{status:304,headers:{"ETag":"fixture"}}));
    assert.equal(cached.status,304);
    assert.equal(cached.headers.get("ETag"),"fixture");
    assert.ok(cached.headers.has("Strict-Transport-Security"));
  }
  for (const [url,production] of [["http://localhost:3000/admin.html",false],["https://aerlon-production.example.workers.dev/health",true]]) {
    const result = await enforceProductionHttps(new Request(url),production,handler);
    assert.equal(result.status,200);
    assert.equal(result.headers.has("Strict-Transport-Security"),false);
  }
  assert.match(fs.readFileSync("worker/index.mjs","utf8"),/return policyHelpers\.enforceProductionHttps\(request, live\(\), async/);
  console.log("Production HTTPS redirect, plaintext rejection and HSTS tests passed.");
})().catch(error => {console.error(error);process.exitCode=1;});
