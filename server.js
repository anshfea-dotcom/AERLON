
function createApp(options = {}) {
if (!options.worker) {
  require("./services/production-runtime").install();
  require("dotenv").config({ quiet: true, debug: false });
  require("./services/production-runtime").disableDebug();
}

const express = require("express");
const path = require("path");
const crypto = require("crypto");
const { createPool } = require("./services/database");
const { sendSafeError, safeStatus, errorCode, safeErrorBody, isSourceMapPath } = require("./services/store/safe-errors");
const { cleanText, normalizeProductFamilyValue, getProducts: listProducts, readCatalogue, catalogueResponse } = require("./services/catalogue/catalogue");
const { createCatalogueClient } = require("./services/catalogue/client");
const session = require("express-session");
const PgSession = require("connect-pg-simple")(session);

const app = express();
const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const SESSION_COOKIE = "mc_admin_session";
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

if (
  !process.env.DATABASE_URL ||
  !process.env.ADMIN_USERNAME ||
  !process.env.ADMIN_PASSWORD
) {
  console.error(
    "Required startup configuration missing"
  );
  if (options.worker) throw new Error("Required startup configuration missing");
  process.exit(1);
}

const pool = options.pool || createPool(8);
const catalogue = createCatalogueClient(() => readCatalogue(pool));
const {applyPolicy} = require("./services/http-policy");
const createAccessControls = require("./services/store/security");
const initDatabase = require("./services/store/schema");
const createRepository = require("./services/store/repository");
const registerCustomers = require("./services/store/customers");
const registerCustomerAddresses = require("./services/store/customer-addresses");
const registerStorefront = require("./services/store/storefront");
const registerStaff = require("./services/store/staff");
const registerOrderManagement = require("./services/store/orders");
const registerProductManagement = require("./services/store/products");
const registerInvoices = require("./services/store/invoices");
const registerGSTInvoices = require("./services/store/gst-invoices");
const registerAdminOperations = require("./services/store/admin-operations");
const registerWarehouses = require("./services/store/warehouses");
const registerAdminCatalogue = require("./services/store/admin-catalogue");
const registerInventory = require("./services/store/inventory");
const registerAdminNotifications = require("./services/store/admin-notifications");
const registerCheckout = require("./services/store/checkout");
const registerSEO = require("./services/store/advanced-seo");
const registerAffiliates = require("./services/store/advanced-affiliates");
const registerGiftCards = require("./services/store/advanced-gifts");
const automations = require("./services/store/advanced-automations");

const repository = createRepository({ listProducts, pool, cleanText });
const access = createAccessControls({ getStaff: repository.getStaff, pool });
const { safeEqual, requireAdmin, requireOwner, audit } = access;
const context = {
  ...repository, ...access, pool, cleanText, normalizeProductFamilyValue,
  SESSION_COOKIE, defer: options.defer
};

app.disable("x-powered-by");
if (options.onResponse) app.use(options.onResponse);
app.use((req, res, next) => {
  req.requestId = crypto.randomUUID();
  applyPolicy(res, req.path);
  res.setHeader("X-Request-Id", req.requestId);
  const sendJson = res.json.bind(res);
  res.json = body => {
    if (/^\/api(?:\/|$)/i.test(req.path) && res.statusCode >= 400) {
      if (res.statusCode >= 500 || !body || typeof body.error !== "string") {
        return sendJson(safeErrorBody(res.statusCode, req.requestId));
      }
      return sendJson({ ...body, code: errorCode(res.statusCode), requestId: req.requestId });
    }
    return sendJson(body);
  };
  const sendStatus = res.sendStatus.bind(res);
  res.sendStatus = status => /^\/api(?:\/|$)/i.test(req.path) && status >= 400
    ? res.status(status).json(safeErrorBody(status, req.requestId)) : sendStatus(status);
  if (isSourceMapPath(req.path)) return res.status(404).json(safeErrorBody(404, req.requestId));
  next();
});
app.set("trust proxy", 1);

// Public crawler endpoints must not depend on session or database middleware.
for (const filename of ["robots.txt", "sitemap.xml"]) {
  app.get("/" + filename, (_req, res) => {
    if (options.templates) return res.type(filename.endsWith(".xml") ? "application/xml" : "text/plain").set("Cache-Control", "public, max-age=300").send(options.templates[filename]);
    res.sendFile(path.join(ROOT, "public", filename), { maxAge: 300000 });
  });
}

app.use((req, res, next) => {
  const allowed = (process.env.ALLOWED_ORIGIN || "")
    .split(",")
    .map(value => value.trim())
    .filter(Boolean);

  const origin = req.headers.origin;

  if (origin && allowed.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, X-Razorpay-Signature"
    );
    res.setHeader(
      "Access-Control-Allow-Methods",
      "GET, POST, PATCH, DELETE, OPTIONS"
    );
  }

  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }

  next();
});

// Razorpay webhook requires the unparsed request body.
app.post(
  "/api/razorpay/webhook",
  express.raw({ type: "application/json", limit: "1mb" }),
  async (req, res) => {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;

    if (!secret) {
      return sendSafeError(req, res, { status: 503 });
    }

    if (!Buffer.isBuffer(req.body)) return sendSafeError(req, res, { status: 400 });
    const signature = req.get("X-Razorpay-Signature") || "";
    const expected = crypto
      .createHmac("sha256", secret)
      .update(req.body)
      .digest("hex");

    if (!safeEqual(signature, expected)) {
      return sendSafeError(req, res, { status: 400 });
    }

    let event;

    try {
      event = JSON.parse(req.body.toString("utf8"));
    } catch {
      return sendSafeError(req, res, { status: 400 });
    }

    if (event.event === "payment.captured") {
      try { await require("./services/store/payment").confirmCapturedPayment(pool, event.payload?.payment?.entity); }
      catch (error) { return sendSafeError(req, res, error, 503); }
    }
    return res.json({ received: true });
  }
);

app.use(express.json({ limit: "100kb" }));

app.use(
  session({
    name: SESSION_COOKIE,
    store: new PgSession({
      pool,
      tableName: "user_sessions",
      createTableIfMissing: false,
      ...(options.worker ? { pruneSessionInterval: false } : {}),
      ttl: Math.floor(SESSION_TTL_MS / 1000)
    }),
    secret: process.env.SESSION_SECRET || process.env.ADMIN_PASSWORD,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: SESSION_TTL_MS
    }
  })
);

require('./services/store/account-pages')(app, options.templates?.account);
app.get('/account', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  if (options.templates) return res.type('html').send(options.templates.customerAccount);
  return res.sendFile(path.join(ROOT, 'views', 'customer-account.html'));
});

// Keep published asset URLs usable by cached HTML and existing product records.
if (!options.worker) {
  app.use("/editorial", express.static(path.join(ROOT, "public/assets/images/editorial")));
  for (const directory of ["css", "js"]) {
    app.use(express.static(path.join(ROOT, "public/assets", directory)));
  }
}
if (options.templates) registerSEO(app,context,null,options.templates.home);
else registerSEO(app,context,path.join(ROOT,"public","index.html"));
// Never serve a stale admin shell: old HTML may reference old scripts after a release.
app.get("/admin.html", (_req, res) => {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.set("Pragma", "no-cache");
  res.set("Expires", "0");
  if (options.templates) return res.type("html").send(options.templates.admin);
  res.sendFile(path.join(ROOT, "public", "admin.html"));
});
if (options.assetMiddleware) app.use(options.assetMiddleware);
else app.use(express.static(path.join(ROOT, "public")));

app.get("/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");

    res.json({
      ok: true,
      database: "connected"
    });
  } catch {
    res.status(503).json({
      ok: false,
      database: "unavailable"
    });
  }
});

app.get("/api/products", async (_req, res, next) => {
  try {
    // Product data is the source of truth for the storefront. Inventory is
    // supplemental: a stock-table read problem must never blank the catalogue.
    res.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.set("Pragma", "no-cache");
    res.set("Expires", "0");

    const [data,collections]=await Promise.all([catalogue.read(),require('./services/store/collections').publicCollectionCards(pool).catch(()=>undefined)]);
    const response=collections===undefined?data:{...data,collections};
    res.json(catalogueResponse(response,_req.get("X-Aerlon-Catalogue")));
  } catch (error) {
    next(error);
  }
});

app.get("/api/config", (_req, res) => {
  res.json({
    razorpayEnabled: Boolean(
      process.env.RAZORPAY_KEY_ID &&
      process.env.RAZORPAY_KEY_SECRET
    ),
    keyId: process.env.RAZORPAY_KEY_ID || ""
  });
});

const media = require('./services/media/routes')(app, pool, requireAdmin, requireOwner, audit);
registerCustomers(app, context);
registerCustomerAddresses(app, context);
require("./services/store/customer-account")(app, context);
const newsletterTracker=require("./services/store/newsletter-delivery").createDeliveryTracker(pool);
registerStorefront(app, {...context,newsletterTracker});
registerStaff(app, context);
registerOrderManagement(app, context);
require("./services/store/insights")(app, context);
require("./services/store/profit")(app, context);
registerProductManagement(app, context);
require('./services/media/product-images')(app, context);
registerInvoices(app, context);
registerGSTInvoices(app, context);
registerAdminOperations(app, context);
registerWarehouses(app, context);
registerAdminCatalogue(app, context);
registerInventory(app, context);
registerAdminNotifications(app, context);
require("./services/store/order-alerts").register(app, context);
registerCheckout(app, context);
registerAffiliates(app, context);
registerGiftCards(app, context);
automations(app, context);

app.use((req, res, next) => {
  if (/^\/api(?:\/|$)/i.test(req.path)) {
    return res.status(404).json({
      error: "API endpoint not found."
    });
  }

  if (options.templates) return res.type("html").send(options.templates.home);
  res.sendFile(
    path.join(ROOT, "public", "index.html"),
    error => {
      if (error) next(error);
    }
  );
});

app.use((error, req, res, next) => {
  const status = safeStatus(error);
  console.error("Request failed", { requestId: req.requestId, status });
  if (res.headersSent) { res.destroy(); return; }
  return sendSafeError(req, res, error);

});

async function start() {
  await initDatabase(pool);
  // Read-only provider lookup (no sending), then persist verified delivery receipts.
  newsletterTracker.refresh().then(result=>console.log("Newsletter delivery reconciliation",{checked:result.checked,warning:result.warning||null})).catch(()=>console.warn("Newsletter delivery reconciliation unavailable."));
  const stopAutomations=automations.start(pool);
  const stopPaymentReservations=require("./services/store/payment-reservations").start(pool);
  process.once("SIGTERM",stopPaymentReservations);
  process.once("SIGTERM",stopAutomations);
  catalogue.start();
  media.start();

  app.listen(PORT, () => {
    console.log(`AERLON running on port ${PORT}`);
  });
}

return { app, start, pool, catalogue, media, newsletterTracker };
}

if (require.main === module) {
const { start, pool, catalogue, media } = createApp();
start().catch(error => {
  console.error("Could not start AERLON:");
  process.exit(1);
});

process.on("SIGTERM", async () => {
  try {
    catalogue.stop();
    media.stop();
    await pool.end();
  } finally {
    process.exit(0);
  }
});

}
module.exports = { createApp };
