import { env } from "cloudflare:workers";
import { httpServerHandler } from "cloudflare:node";
import { AsyncLocalStorage } from "node:async_hooks";
import { createApp } from "../server.js";
import { createPool } from "../services/database.js";
import { isSourceMapPath } from "../services/store/safe-errors.js";
import account from "../views/account.html";
import customerAccount from "../views/customer-account.html";
import home from "../public/index.html";
import admin from "../public/admin.html";
import robots from "../public/robots.txt";
import sitemap from "../public/sitemap.xml";

const scope = new AsyncLocalStorage();
const templates = { account, customerAccount, home, admin, "robots.txt": robots, "sitemap.xml": sitemap };
const failure = () => Response.json({ error: "Service unavailable" }, { status: 503, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" } });
let handler;

// Never connect a branch with an unexpected host. Test credentials must be
// distinct from the production connection and verified independently in Neon.
function configured() {
  if (env.AERLON_STAGE !== "staging" || !env.AERLON_TEST_DB_HOST || !env.SESSION_SECRET || !env.ADMIN_USERNAME || !env.ADMIN_PASSWORD) return false;
  // Do not let a staging copy send real email or reach production helper services.
  if (["RESEND_API_KEY", "SMTP_PASS", "EMAIL_PASS", "GMAIL_APP_PASSWORD", "CATALOGUE_SERVICE_URL", "MEDIA_SERVICE_URL"].some(key => env[key])) return false;
  if (env.RAZORPAY_KEY_ID && !env.RAZORPAY_KEY_ID.startsWith("rzp_test_")) return false;
  try {
    return new URL(env.DATABASE_URL).hostname === env.AERLON_TEST_DB_HOST;
  } catch {
    return false;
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
    const { app } = createApp({ worker: true, pool, templates, assetMiddleware, onResponse: trackResponse });
    app.listen(3000);
    handler = httpServerHandler({ port: 3000 });
  }
  return handler;
}

export default {
  async fetch(request, bindings, ctx) {
    if (!configured()) return failure();
    const state = { pool: null, finished: null, url: request.url };
    try {
      const headers = new Headers(request.headers);
      headers.delete("x-forwarded-for");
      headers.delete("forwarded");
      const ip = headers.get("cf-connecting-ip");
      if (ip) headers.set("x-forwarded-for", ip);
      headers.set("x-forwarded-proto", new URL(request.url).protocol.slice(0,-1));
      const normalized = new Request(request, { headers });
      const response = await scope.run(state, () => getHandler().fetch(normalized, bindings, ctx));
      const safeHeaders = new Headers(response.headers);
      safeHeaders.set("X-Robots-Tag", "noindex, nofollow");
      safeHeaders.set("Cache-Control", "no-store");
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers: safeHeaders });
    } catch {
      return failure();
    } finally {
      if (state.pool) ctx.waitUntil((state.finished || Promise.resolve()).then(() => state.pool.end()).catch(() => {}));
    }
  }
};
