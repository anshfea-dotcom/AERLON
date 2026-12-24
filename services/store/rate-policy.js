"use strict";
const { createHmac } = require("node:crypto");
const { isIP } = require("node:net");
const { ipKeyGenerator } = require("express-rate-limit");

// Keep attacker-controlled identifiers out of the stored keys. Prefixes are fixed,
// bounded operation names, never arbitrary request paths, IDs or query strings.
function rateKey(group, identity, secret = process.env.SESSION_SECRET || process.env.ADMIN_PASSWORD) {
  if (!secret) throw new Error("Rate limit configuration unavailable");
  return group + ":" + createHmac("sha256", secret).update(String(identity)).digest("hex");
}
function networkIdentity(ip) {
  return typeof ip === "string" && isIP(ip) ? ipKeyGenerator(ip) : null;
}
function pathKey(path) { return path.toLowerCase().replace(/\/+$/, "") || "/"; }
function strictPolicy(method, pathname) {
  const path = pathKey(pathname);
  const under = prefix => path === prefix || path.startsWith(prefix + "/");
  const read = ["GET","HEAD"].includes(method);
  if (method === "OPTIONS") return null;
  if (under("/api/coupons/validate")) return ["coupon-quote",24,60];
  if (under("/api/checkout/address")) return ["address",15,60];
  if (path === "/api/orders/cod" && method === "POST") return ["cod-order",8,300];
  if (path === "/api/orders/gift" && method === "POST") return ["gift-payment",10,60];
  if (under("/api/payments/razorpay")) return ["online-pay",12,60];
  if (read && /^\/r\/[^/]+$/.test(path)) return ["affiliate",90,60];
  if (method === "POST") {
    const fixed = {
      "/api/admin/login": ["admin-login",10,900],
      "/api/admin/login-challenge": ["admin-challenge",60,900],
      "/api/auth/login": ["customer-login",60,900],
      "/api/auth/signup": ["signup",10,900],
      "/api/auth/forgot-password": ["forgot",5,900],
      "/api/auth/reset-password": ["reset",10,900],
      "/api/storefront/newsletter": ["newsletter",5,900],
      "/api/storefront/insights": ["journey",60,60],
      "/api/orders/track": ["track",25,900],
      "/api/gift-cards/check": ["gift-check",12,60],
      "/api/admin/product-media": ["upload",24,60],
      "/newsletter/unsubscribe": ["unsubscribe",20,60]
    };
    if (Object.hasOwn(fixed,path)) return fixed[path];
    if (/^\/api\/orders\/[^/]+\/cancel$/.test(path)) return ["order-cancel",12,300];
    if (/^\/api\/products\/[^/]+\/(reviews|stock-notifications)$/.test(path)) return ["product-feedback",20,300];
  }
  if (!read && under("/api/admin")) return ["admin-write",120,60];
  if (!read && (under("/api/customer") || under("/api/wishlist") || under("/api/auth"))) return ["customer-write",90,60];
  // Webhook signatures remain the authority; the high generic edge budget applies.
  if (!read && under("/api") && path !== "/api/razorpay/webhook") return ["api-write",90,60];
  return null;
}
function edgeGroup(pathname) {
  const path = pathKey(pathname);
  if (path === "/api" || path.startsWith("/api/")) return "api";
  if (path.startsWith("/product-media/")) return "media";
  if (path === "/" || path === "/product-sitemap.xml" || path.startsWith("/product/") ||
      path.startsWith("/r/") || path === "/newsletter/unsubscribe") return "page";
  return null;
}
// One atomic SQL statement: overlapping requests share a hard limit across
// isolates and locations. The database clock defines the window.
async function reserveCounter(db,key,limit,seconds) {
  const result = await db.query(
    `INSERT INTO customer_login_limits AS l (key, attempts, expires)
       VALUES ($1, 1, NOW() + $3::integer * interval '1 second')
       ON CONFLICT (key) DO UPDATE SET
         attempts = CASE WHEN l.expires <= NOW() THEN 1 ELSE l.attempts + 1 END,
         expires = CASE WHEN l.expires <= NOW() THEN EXCLUDED.expires ELSE l.expires END
       WHERE l.expires <= NOW() OR l.attempts < $2
       RETURNING expires::text AS window_end`, [key,limit,seconds]);
  return result.rows[0]?.window_end || null;
}
async function releaseCounter(db,key,windowEnd) {
  await db.query("UPDATE customer_login_limits SET attempts=GREATEST(0,attempts-1) WHERE key=$1 AND expires=$2",[key,windowEnd]);
}
module.exports={rateKey,networkIdentity,strictPolicy,edgeGroup,reserveCounter,releaseCounter};
