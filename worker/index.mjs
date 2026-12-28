import { env } from "cloudflare:workers";
import { httpServerHandler } from "cloudflare:node";
import { AsyncLocalStorage } from "node:async_hooks";
import ratePolicy from "../services/store/rate-policy.js";
import policyHelpers from "../services/http-policy.js";
import { createApp } from "../server.js";
import { createPool } from "../services/database.js";
import orderAlerts from "../services/store/order-alerts.js";
import createAccessControls from "../services/store/security.js";
import automationJobs from "../services/store/advanced-automations.js";
import { isSourceMapPath } from "../services/store/safe-errors.js";
import account from "../views/account.html";
import customerAccount from "../views/customer-account.html";
import home from "../public/index.html";
import admin from "../public/admin.html";
import robots from "../public/robots.txt";
import sitemap from "../public/sitemap.xml";

const scope = new AsyncLocalStorage();
const templates = { account, customerAccount, home, admin, "robots.txt": robots, "sitemap.xml": sitemap };
const live = () => env.AERLON_STAGE === "production";
const liveHost = hostname => ["aerlon.in", "www.aerlon.in"].includes(hostname);
const productionHosts = new Set(["ep-jolly-hat-b4ub1awy.c-6.us-east-2.aws.neon.tech", "ep-jolly-hat-b4ub1awy-pooler.c-6.us-east-2.aws.neon.tech"]);
const failure = () => Response.json({ error: "Service unavailable" }, { status: 503, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" } });
let handler;

// Require the intended database before initializing the application.
function configurationIssue() {
  if (!["staging", "production"].includes(env.AERLON_STAGE)) return "invalid_stage";
  const required = ["SESSION_SECRET", "ADMIN_USERNAME", "ADMIN_PASSWORD", "DATABASE_URL"];
  if (!live()) required.push("AERLON_TEST_DB_HOST");
  const missing = required.filter(key => !env[key]);
  if (missing.length) return "missing:" + missing.join(",");
  if (["SMTP_PASS", "EMAIL_PASS", "GMAIL_APP_PASSWORD", "CATALOGUE_SERVICE_URL", "MEDIA_SERVICE_URL"].some(key => env[key])) return "external_service_configured";
  if (live()) {
    if (env.AERLON_EMAIL_MODE !== "password-reset-only") return "invalid_email_mode";
    if (env.PASSWORD_RESET_BASE_URL !== "https://aerlon.in" || env.PASSWORD_RESET_FROM !== "AERLON <no-reply@aerlon.in>") return "invalid_reset_configuration";
    if (["RAZORPAY_KEY_ID","RAZORPAY_KEY_SECRET","RAZORPAY_WEBHOOK_SECRET","AERLON_RESET_TEST_EMAIL","AERLON_TEST_DB_HOST"].some(key => env[key])) return "unexpected_test_or_payment_config";
  } else if (env.RAZORPAY_KEY_ID && !env.RAZORPAY_KEY_ID.startsWith("rzp_test_")) return "non_test_payment_key";
  try {
    const url = new URL(env.DATABASE_URL);
    if (!["postgres:", "postgresql:"].includes(url.protocol)) return "invalid_database_url";
    if (live() ? !productionHosts.has(url.hostname) || url.pathname !== "/neondb" : url.hostname !== env.AERLON_TEST_DB_HOST || productionHosts.has(url.hostname)) return "database_host_mismatch";
    return null;
  } catch {
    return "invalid_database_url";
  }
}
function localPool() {
  const state = scope.getStore();
  if (!state) throw new Error("Database access outside request");
  if (!state.pool) state.pool = createPool(4, { worker: true });
  return state.pool;
}
// A socket must never be reused across Workers requests.
const pool = {
  query: (...args) => localPool().query(...args),
  connect: (...args) => localPool().connect(...args)
};

function stagingRobots(request) {
  if (!["GET", "HEAD"].includes(request.method)) return null;
  const path = new URL(request.url).pathname.toLowerCase().replace(/\/+$/, "");
  const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Content-Type": "text/plain; charset=utf-8" };
  if (path === "/robots.txt") return new Response(request.method === "HEAD" ? null : "User-agent: *\nDisallow: /\n", { headers });
  if (path === "/sitemap.xml") return new Response(request.method === "HEAD" ? null : "Not found", { status: 404, headers });
  return null;
}

function trackResponse(_req, res, next) {
  const state = scope.getStore();
  if (state) {
    state.finished = new Promise(resolve => {
      res.once("finish", resolve);
      res.once("close", resolve);
    });
  }
  next();
}

function assetMiddleware(req, res, next) {
  if (!["GET", "HEAD"].includes(req.method) || /^\/api(?:\/|$)/i.test(req.path) || isSourceMapPath(req.path)) return next();
  const state = scope.getStore();
  if (!state) return next();
  const original = new URL(req.originalUrl, state.url);
  const candidates = [original.pathname];
  if (original.pathname.startsWith("/editorial/")) candidates.unshift("/assets/images" + original.pathname);
  if (/^\/[^/]+\.css$/i.test(original.pathname)) candidates.unshift("/assets/css" + original.pathname);
  if (/^\/[^/]+\.js$/i.test(original.pathname)) candidates.unshift("/assets/js" + original.pathname);
  (async () => {
    for (const pathname of candidates) {
      const url = new URL(original);
      url.pathname = pathname;
      const response = await env.ASSETS.fetch(new Request(url, { method: req.method }));
      if (response.status === 404) { await response.body?.cancel(); continue; }
      for (const [name, value] of response.headers) {
        if (!["content-length", "content-encoding", "transfer-encoding", "connection"].includes(name)) res.setHeader(name, value);
      }
      res.status(response.status);
      if (req.method === "HEAD" || !response.body) return res.end();
      return res.end(Buffer.from(await response.arrayBuffer()));
    }
    next();
  })().catch(next);
}

function getHandler() {
  if (!handler) {
    const { app } = createApp({ worker: true, pool, templates, assetMiddleware, onResponse: trackResponse, defer: fn => {const state=scope.getStore(); if(state) state.tasks.push(Promise.resolve().then(fn).catch(()=>console.warn("Order alert delivery deferred")));} });
    app.listen(3000);
    handler = httpServerHandler({ port: 3000 });
  }
  return handler;
}

export default {
  async scheduled(_controller, _bindings, ctx) {
    if (!live() || configurationIssue()) return;
    const state = {pool:null};
    ctx.waitUntil(scope.run(state, async () => {
      try {
        const db = localPool();
        // Prune even when optional analytics/alert automations are disabled.
        await db.query("DELETE FROM user_sessions WHERE sid IN (SELECT sid FROM user_sessions WHERE expire < NOW() LIMIT 500)");
        await db.query("DELETE FROM customer_login_limits WHERE key IN (SELECT key FROM customer_login_limits WHERE expires < NOW() ORDER BY expires LIMIT 2000)");
        if(env.AERLON_AUTOMATIONS_ENABLED === "true"){
          await automationJobs.evaluate(db);
          if(env.AERLON_ORDER_ALERTS_ENABLED === "true") await orderAlerts.drain(db,createAccessControls({pool:db,getStaff:async()=>[]}).can);
        }
        console.log("AERLON scheduled maintenance completed");
      } catch {
        console.warn("AERLON scheduled maintenance deferred");
      } finally {
        if (state.pool) await state.pool.end().catch(()=>{});
      }
    }));
  },
  async fetch(request, bindings, ctx) {
    const url = new URL(request.url);
    return policyHelpers.enforceProductionHttps(request, live(), async () => {
    // Production data is never exposed on the workers.dev or preview hostname.
    // Only an anonymous, fixed health response is allowed prior to DNS cutover.
    if (live() && !liveHost(url.hostname) && !(url.pathname === "/health" && ["GET","HEAD"].includes(request.method))) {
      return new Response("Not found", {status:404,headers:{"Cache-Control":"no-store","X-Robots-Tag":"noindex, nofollow"}});
    }
    const issue = configurationIssue();
    if (issue) {
      // Fixed codes and variable names only; never log connection details or secrets.
      console.warn("AERLON_WORKER_CONFIG", issue);
      return failure();
    }
    const crawlerResponse = live() ? null : stagingRobots(request);
    if (crawlerResponse) return crawlerResponse;
    // Public static assets bypass Express/session/DB and retain CDN validators.
    // Only explicit non-HTML asset paths are eligible; never cache admin/API responses.
    try {
    const path = policyHelpers.assetPath(url.pathname);
    if (live() && path && ["GET", "HEAD"].includes(request.method) && !isSourceMapPath(url.pathname)) {
      const target = new URL(url);
      target.pathname = path;
      const asset = await bindings.ASSETS.fetch(path === url.pathname ? request : new Request(target, request));
      if (asset.ok || asset.status === 304) {
        const headers = new Headers(asset.headers);
        const photo = /^\/assets\/images\/catalogue\/[a-f0-9]{24}-(?:160|480|1280)\.webp$/.test(path);
        headers.set("Cache-Control", photo ? "public, max-age=2592000, immutable" : "public, max-age=300, must-revalidate");
        headers.set("X-Content-Type-Options", "nosniff");
        return new Response(asset.body, {status:asset.status, headers});
      }
      await asset.body?.cancel();
    }
    } catch {
      // Fall through to the normal guarded application on asset binding failure.
    }
    const state = { pool: null, finished: null, tasks: [], url: request.url };
    const blocked = seconds => Response.json({ error: "Too many requests. Please try again later.", code:"RATE_LIMITED" }, {
      status: 429, headers: { "Retry-After": String(seconds), "Cache-Control": "no-store" }
    });
    try {
      const headers = new Headers(request.headers);
      headers.delete("x-forwarded-for");
      headers.delete("forwarded");
      const ip = headers.get("cf-connecting-ip");
      if (ip) headers.set("x-forwarded-for", ip);
      headers.set("x-forwarded-proto", new URL(request.url).protocol.slice(0,-1));
      const normalized = new Request(request, { headers });
      const network = ratePolicy.networkIdentity(ip);
      const edge = ratePolicy.edgeGroup(url.pathname);
      const policy = ratePolicy.strictPolicy(request.method,url.pathname);
      if ((edge || policy) && !network) return failure();
      // Coarse Cloudflare prefilter avoids hitting PostgreSQL under a burst.
      // Critical operations also use the exact database counter below.
      if (edge && bindings.AERLON_API_BURST) {
        const result = await bindings.AERLON_API_BURST.limit({key:ratePolicy.rateKey("aerlon:"+env.AERLON_STAGE+":"+edge, network, env.SESSION_SECRET)});
        if (!result.success) return blocked(60);
      }
      const response = await scope.run(state, async () => {
        if (edge && !bindings.AERLON_API_BURST && !await ratePolicy.reserveCounter(pool,ratePolicy.rateKey("worker:edge:"+edge,network,env.SESSION_SECRET),300,60)) return blocked(60);
        if (policy) {
          const [group,limit,seconds]=policy;
          if (!await ratePolicy.reserveCounter(pool,ratePolicy.rateKey("worker:"+group,network,env.SESSION_SECRET),limit,seconds)) return blocked(seconds);
        }
        return getHandler().fetch(normalized, bindings, ctx);
      });
      const safeHeaders = new Headers(response.headers);
      if (!live() || !liveHost(url.hostname)) safeHeaders.set("X-Robots-Tag", "noindex, nofollow");
      const publicMedia = live() && ["GET","HEAD"].includes(request.method) &&
        response.status === 200 && !safeHeaders.has("Set-Cookie") &&
        /^\/product-media\/[a-f0-9]{64}\.webp$/.test(url.pathname) &&
        safeHeaders.get("Content-Type")?.startsWith("image/webp");
      if (!publicMedia) safeHeaders.set("Cache-Control", "no-store");
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers: safeHeaders });
    } catch {
      console.error("AERLON_WORKER_RUNTIME_FAILURE");
      return failure();
    } finally {
      if (state.pool) ctx.waitUntil((state.finished || Promise.resolve()).then(() => Promise.allSettled(state.tasks)).then(() => state.pool.end()).catch(() => {}));
    }
    });
  }
};
