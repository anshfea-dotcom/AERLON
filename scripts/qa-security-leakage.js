"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { sendSafeError, safeStatus, errorCode } = require("../services/store/safe-errors");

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
assert.match(server,/\.map\$\/i\.test\(req\.path\)/);
assert.match(server,/process\.env\.DEBUG\s*=\s*""/);
for(const file of fs.readdirSync("public",{recursive:true})){
  assert.ok(!String(file).endsWith(".map"),"Public source map cannot ship: "+file);
}
console.log("Production security response and information-leakage tests passed.");
