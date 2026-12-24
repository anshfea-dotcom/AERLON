const { sendSafeError, publicError } = require("./safe-errors");
const crypto = require("node:crypto");
const Razorpay = require("razorpay");

const alerts = require("./order-alerts");
const { orderEmail } = require("./email-branding");
const { confirmCapturedPayment } = require("./payment");
const { affiliateFromRequest } = require("./advanced-affiliates");
const { rateLimit } = require("express-rate-limit");
const {rateKey,reserveCounter}=require("./rate-policy");
const { addressRoutes, postalAreas, pinPattern } = require("./address");
const reject = (status, message) => publicError(message, status);

module.exports = function registerCheckout(app, { pool, cleanText, requireAdmin, requireOwner, audit, getProducts, ensureCustomerRecord, safeEqual, can, defer }) {
  addressRoutes(app);
  for (const [path,limit,windowMs] of [["/api/orders/cod",8,300000],["/api/payments/razorpay",12,60000],["/api/coupons/validate",24,60000]]) {
    app.use(path,rateLimit({windowMs,limit,message:{error:"Too many checkout requests. Please try again later."}}));
  }

  async function getOffers() {
    const result = await pool.query("SELECT data FROM offers ORDER BY created_at DESC");
    return result.rows.map(row => row.data);
  }
  async function getOfferByCode(code, db = pool, lock = false) {
    const result = await db.query("SELECT data FROM offers WHERE code = $1" + (lock ? " FOR UPDATE" : ""), [String(code || "").trim().toUpperCase()]);
    return result.rows[0]?.data || null;
  }
  // The threshold uses merchandise after sale pricing, before coupon or gift payment.
  const shippingFor = subtotal => subtotal > 0 && subtotal < 2000 ? 79 : 0;
  const roundMoney = n => Math.round(n * 100) / 100;
  const paise = value => {
    if (!["string","number"].includes(typeof value) || String(value).trim()==="") return NaN;
    const n=Math.round(Number(value)*100);
    return Number.isSafeInteger(n) ? n : NaN;
  };
  const MAX_ORDER_PAISE=1000000000; // bounded safety ceiling, not a customer-supplied value
  function checkExpectedTotal(value, total) {
    if (typeof value!=="number" || !Number.isFinite(value) || value<0 || value!==roundMoney(value))
      throw reject(400,"Refresh your bag and confirm the order total.");
    if (paise(value)!==paise(total))
      throw reject(409,"The bag total has changed. Refresh your bag and review the new total.");
  }
  function validateOffer(offer, subtotal, items = []) {
    if (!offer || offer.active === false) throw reject(400, "This coupon code is invalid or inactive.");
    const now = Date.now();
    if (offer.startsAt && now < new Date(offer.startsAt).getTime()) throw reject(400, "This offer is not active yet.");
    if (offer.expiresAt && now > new Date(offer.expiresAt).getTime()) throw reject(400, "This coupon has expired.");
    if (subtotal < Number(offer.minimumSubtotal || 0)) throw reject(400, `Add ₹${roundMoney(Number(offer.minimumSubtotal) - subtotal).toLocaleString('en-IN')} more to reach the ₹${Number(offer.minimumSubtotal).toLocaleString('en-IN')} minimum for this code.`);
    const eligible = offer.productId
      ? items.filter(item => String(item.id) === offer.productId)
        .reduce((sum,item) => sum + item.quantity * item.unitPrice, 0)
      : subtotal;
    if (!eligible) throw reject(400, "This coupon requires an eligible product in your bag.");
    const discount = offer.discountType === "percent"
      ? Math.min(eligible, Math.round(eligible * Number(offer.discountValue)) / 100)
      : Math.min(eligible, roundMoney(Number(offer.discountValue)));
    if (!Number.isFinite(discount) || discount <= 0) throw reject(400, "This coupon does not provide a valid discount.");
    return { couponCode: offer.code, discount, subtotal, shipping: shippingFor(subtotal), total: roundMoney(subtotal - discount + shippingFor(subtotal)) };
  }
  app.get("/api/coupons/validate", async (req, res, next) => {
    try {
      const code = cleanText(req.query?.code, 50).toUpperCase();
      const subtotal = Number(req.query?.subtotal);
      if (!code || !Number.isFinite(subtotal) || subtotal <= 0 || !Number.isSafeInteger(paise(subtotal)) || paise(subtotal)>MAX_ORDER_PAISE) return res.status(400).json({ error: "Enter a coupon code and valid subtotal." });
      const offer = await getOfferByCode(code);
      const result = validateOffer(offer, subtotal);
      res.json({ ok: true, code: result.couponCode, discount: result.discount, subtotal: result.subtotal, shipping: result.shipping, total: result.total, estimate: true, message: "Coupon estimate only. Actual totals are verified from your bag." });
    } catch (error) { sendSafeError(req, res, error); }
  });

  app.get("/api/coupons/public", async (_req,res,next) => {
    try {
      const now = Date.now();
      const { rows } = await pool.query("SELECT data FROM offers WHERE data->>'visible'='true' ORDER BY created_at DESC");
      const offers = rows.map(row => row.data).filter(o =>
        o.visible === true && o.active === true && (!o.startsAt || Date.parse(o.startsAt) <= now) &&
        (!o.expiresAt || Date.parse(o.expiresAt) >= now)
      ).map(({code,title,minimumSubtotal,discountType,discountValue,productId}) =>
        ({code,title,minimumSubtotal,discountType,discountValue,productId}));
      res.json({offers});
    } catch(error) { next(error); }
  });

  async function offerScope(body,offer) {
    if (body?.visible !== undefined) offer.visible = body.visible === true;
    if (body?.productId !== undefined) {
      const id = cleanText(body.productId, 120);
      if (id && id !== offer.productId && !(await getProducts()).some(p => String(p.id) === id))
        throw reject(400, "Select a valid product.");
      offer.productId = id || null;
    }
  }
  app.get("/api/admin/offers", requireAdmin, requireOwner, async (_req, res, next) => {
    try { res.json({ offers: await getOffers() }); } catch (error) { next(error); }
  });
  app.post("/api/admin/offers", requireAdmin, requireOwner, async (req, res, next) => {
    try {
      const code = cleanText(req.body?.code, 32).toUpperCase().replace(/\s+/g, "");
      const title = cleanText(req.body?.title, 100);
      const discountType = req.body?.discountType;
      const discountValue = Number(req.body?.discountValue);
      const minimumSubtotal = Number(req.body?.minimumSubtotal || 0);
      const startsDate = req.body?.startsAt ? new Date(req.body.startsAt) : null;
      const expiresDate = req.body?.expiresAt ? new Date(req.body.expiresAt) : null;
      if ((startsDate && Number.isNaN(startsDate.getTime())) || (expiresDate && Number.isNaN(expiresDate.getTime()))) return res.status(400).json({ error: "Offer dates are invalid." });
      const startsAt = startsDate ? startsDate.toISOString() : null;
      const expiresAt = expiresDate ? expiresDate.toISOString() : null;
      if (!/^[A-Z0-9_-]{3,32}$/.test(code) || title.length < 2 || !["percent", "fixed"].includes(discountType) || !Number.isFinite(discountValue) || discountValue <= 0 || (discountType === "percent" && discountValue > 100) || !Number.isFinite(minimumSubtotal) || minimumSubtotal < 0) return res.status(400).json({ error: "Enter a valid code, title, discount and minimum subtotal." });
      if (startsAt && Number.isNaN(Date.parse(startsAt)) || expiresAt && Number.isNaN(Date.parse(expiresAt))) return res.status(400).json({ error: "Offer dates are invalid." });
      if (startsAt && expiresAt && new Date(expiresAt) <= new Date(startsAt)) return res.status(400).json({ error: "Expiry must be later than the start date." });
      const offer = { id: crypto.randomUUID(), code, title, discountType, discountValue, minimumSubtotal, startsAt, expiresAt, active: req.body?.active !== false, usageCount: 0, createdAt: new Date().toISOString() };
      await offerScope(req.body,offer);
      await pool.query("INSERT INTO offers (id, code, data) VALUES ($1, $2, $3::jsonb)", [offer.id, offer.code, JSON.stringify(offer)]);
      await audit(req.adminSession, "offer.created", { code, discountType, discountValue });
      res.status(201).json({ ok: true, offer });
    } catch (error) {
      if (error.code === "23505") return res.status(409).json({ error: "That coupon code already exists." });
      next(error);
    }
  });
  app.patch("/api/admin/offers/:id", requireAdmin, requireOwner, async (req, res, next) => {
    try {
      const found = await pool.query("SELECT data FROM offers WHERE id = $1", [req.params.id]);
      if (!found.rowCount) return res.status(404).json({ error: "Offer not found." });
      const offer = found.rows[0].data;
      if (req.body?.active !== undefined) offer.active = Boolean(req.body.active);
      if (req.body?.title !== undefined) { const title = cleanText(req.body.title, 100); if (title.length < 2) return res.status(400).json({ error: "Offer title is too short." }); offer.title = title; }
      if (req.body?.discountType !== undefined) { if (!["percent", "fixed"].includes(req.body.discountType)) return res.status(400).json({ error: "Invalid discount type." }); offer.discountType = req.body.discountType; }
      if (req.body?.discountValue !== undefined) { const value = Number(req.body.discountValue); if (!Number.isFinite(value) || value <= 0 || (offer.discountType === "percent" && value > 100)) return res.status(400).json({ error: "Invalid discount value." }); offer.discountValue = value; }
      if (req.body?.minimumSubtotal !== undefined) { const minimum = Number(req.body.minimumSubtotal); if (!Number.isFinite(minimum) || minimum < 0) return res.status(400).json({ error: "Invalid minimum subtotal." }); offer.minimumSubtotal = minimum; }
      for (const key of ["startsAt", "expiresAt"]) {
        if (req.body?.[key] !== undefined) {
          if (req.body[key] === null || req.body[key] === "") offer[key] = null;
          else { const date = new Date(req.body[key]); if (Number.isNaN(date.getTime())) return res.status(400).json({ error: "Offer dates are invalid." }); offer[key] = date.toISOString(); }
        }
      }
      if (offer.startsAt && offer.expiresAt && new Date(offer.expiresAt) <= new Date(offer.startsAt)) return res.status(400).json({ error: "Expiry must be later than the start date." });
      await offerScope(req.body,offer);
      if (offer.discountType === "percent" && offer.discountValue > 100) throw reject(400, "Invalid percentage.");
      const {usageCount, ...changes} = offer;
      await pool.query("UPDATE offers SET data = data || $2::jsonb, updated_at = NOW() WHERE id = $1", [offer.id, JSON.stringify(changes)]);
      await audit(req.adminSession, "offer.updated", { code: offer.code, active: offer.active });
      res.json({ ok: true, offer });
    } catch (error) { next(error); }
  });
  app.delete("/api/admin/offers/:id", requireAdmin, requireOwner, async (req, res, next) => {
    try {
      const result = await pool.query("DELETE FROM offers WHERE id = $1 RETURNING code", [req.params.id]);
      if (!result.rowCount) return res.status(404).json({ error: "Offer not found." });
      await audit(req.adminSession, "offer.deleted", { code: result.rows[0].code });
      res.json({ ok: true });
    } catch (error) { next(error); }
  });

  async function validateAddress(customer = {}) {
    if (!customer || typeof customer !== "object" || Array.isArray(customer)) throw reject(400,"Enter valid delivery details.");
    const name = cleanText(customer.name, 100);
    const email = cleanText(customer.email, 180);
    const phone = cleanText(customer.phone, 32);
    const street = cleanText(customer.address, 180);
    const house = cleanText(customer.house, 100);
    const state = cleanText(customer.state, 100);
    const landmark = cleanText(customer.landmark, 100);
    const addressType = cleanText(customer.addressType, 12);
    const address = [house, street, landmark, state].filter(Boolean).join(", ");
    const city = cleanText(customer.city, 100);
    const postalCode = cleanText(customer.postalCode, 24);

    if (
      !name ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !/^[6-9]\d{9}$/.test(phone) ||
      !house || !state || !street || !["Home", "Work", "Other"].includes(addressType) ||
      !city ||
      !pinPattern.test(postalCode)
    ) {
      const error = new Error(
        "Check your contact details, house, street, city, state, address type and PIN."
      );
      error.status = 400;
      throw error;
    }

    const areas = postalAreas(postalCode);
    const states = areas.map(area => area.state.toLowerCase()).filter(Boolean);
    if (states.length && !states.includes(state.toLowerCase())) throw reject(400, "Check the state for this PIN.");
    const cities = areas.map(area => area.city.toLowerCase()).filter(Boolean);
    // Indian PINs can serve several localities. Flag a different city for fulfilment review.
    const cityNeedsReview = cities.length > 0 && !cities.includes(city.toLowerCase());
    return { name, email, phone, house, street, landmark, state, addressType, address, city, postalCode, cityNeedsReview, pinNeedsReview: !areas.length };
  }

  async function priceBag(body, db = pool, lock = false) {
    if (
      !Array.isArray(body?.items) ||
      body.items.length < 1 ||
      body.items.length > 30 ||
      body.items.some(item=>!item || typeof item!=='object' || !['number','string'].includes(typeof item.id) || !String(item.id).trim() || String(item.id).length>120)
    ) {
      const error = new Error("Your cart is empty or invalid.");
      error.status = 400;
      throw error;
    }

    const ids = [...new Set(body.items.map(item => String(item?.id || "")))];
    // Orders lock canonical catalogue rows in a stable order and price within
    // the stock/order transaction. Quotes are read-only and do not hold locks.
    const products=lock
      ? (await db.query("SELECT data FROM products WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE",[ids])).rows.map(row=>row.data)
      : await getProducts(ids);
    const inventory=await db.query("SELECT product_id, color, size, quantity, id FROM inventory_variants WHERE product_id=ANY($1::text[]) ORDER BY product_id, color, size",[ids]);
    const byProduct = new Map();
    for (const row of inventory.rows) {
      const key = String(row.product_id);
      if (!byProduct.has(key)) byProduct.set(key, []);
      byProduct.get(key).push(row);
    }
    const items = [];
    let totalPaise = 0;
    const reservationPlan=[];

    for (const item of body.items) {
      const product = products.find(
        current =>
          String(current.id) === String(item.id) &&
          current.active !== false
      );

      const quantity = item.quantity;

      if (
        !product ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > 10
      ) {
        const error = new Error("A product or quantity is invalid.");
        error.status = 400;
        throw error;
      }

      // Treat colour/size labels consistently across the storefront, product settings,
      // and inventory ledger. Admin-entered casing/spacing must not reject a valid choice.
      const normalizeVariant = value => cleanText(value, 50).replace(/\s+/g, " ").toLocaleLowerCase("en-US");
      let color = cleanText(item.color, 40).replace(/\s+/g, " ");
      let size = cleanText(item.size, 30).replace(/\s+/g, " ");

      // Inventory ledger is the source of truth whenever a product has inventory rows.
      // Do not first reject the selected colour against possibly stale product.colors or
      // sizesByColor metadata: that caused valid inventory colours to fail at checkout.
      const rows = byProduct.get(String(product.id)) || [];
      const stock = { rows, rowCount: rows.length };
      let variantId=null;
      if (stock.rowCount) {
        const matches = stock.rows.filter(v =>
          normalizeVariant(v.color) === normalizeVariant(color) &&
          normalizeVariant(v.size) === normalizeVariant(size)
        );
        if (matches.length>1) throw reject(409,"Inventory selection needs review. Please choose another variant.");
        const variant=matches[0];
        if (!color || !size || !variant) {
          const error = new Error(`Choose an available colour and size for ${product.name}.`);
          error.status = 400;
          throw error;
        }
        if (Number(variant.quantity) < quantity) {
          const error = new Error(`${product.name} (${variant.color}, size ${variant.size}) is currently out of stock. Please choose another available variant.`);
          error.status = 409;
          throw error;
        }
        // Store the canonical labels from inventory so orders and tracking are consistent.
        color = cleanText(variant.color, 40).replace(/\s+/g, " ");
        size = cleanText(variant.size, 30).replace(/\s+/g, " ");
        variantId=variant.id;
        if(lock && !variantId) throw reject(409,"Inventory selection is unavailable.");
      } else if (Array.isArray(product.colors) && product.colors.length) {
        const configuredColors = product.colors.map(value => {
          if (typeof value === "string") return value;
          return value?.name || value?.color || value?.colour || "";
        }).map(value => cleanText(value, 40).replace(/\s+/g, " ")).filter(Boolean);
        const matchedColor = configuredColors.find(value => normalizeVariant(value) === normalizeVariant(color));
        if (!color || !matchedColor) {
          const error = new Error(`Choose an available colour for ${product.name}.`);
          error.status = 400;
          throw error;
        }
        color = matchedColor;

        const sizesEntry = Object.entries(product.sizesByColor || {}).find(([key]) => normalizeVariant(key) === normalizeVariant(color));
        const allowedSizes = Array.isArray(sizesEntry?.[1]) ? sizesEntry[1] : [];
        const matchedSize = allowedSizes.map(value => cleanText(value, 30).replace(/\s+/g, " ")).find(value => normalizeVariant(value) === normalizeVariant(size));
        if (!size || !matchedSize) {
          const error = new Error(`Choose an available size for ${product.name} in ${color}.`);
          error.status = 400;
          throw error;
        }
        size = matchedSize;
      }
      if (!stock.rowCount && Number.isFinite(Number(product.stock)) && Number(product.stock) < quantity)
        throw reject(409, "This product is currently out of stock.");
      if (items.some(line => String(line.id) === String(product.id) && normalizeVariant(line.color) === normalizeVariant(color) && normalizeVariant(line.size) === normalizeVariant(size)))
        throw reject(400, "Combine duplicate bag items before checking out.");
      const originalPaise = paise(product.price);
      const salePaise = paise(product.salePrice);
      if (!Number.isSafeInteger(originalPaise) || originalPaise<=0 || originalPaise>MAX_ORDER_PAISE)
        throw reject(409,"Product price is unavailable.");
      const unitPaise=Number.isSafeInteger(salePaise) && salePaise>0 && salePaise<originalPaise ? salePaise : originalPaise;
      items.push({
        id: product.id,
        name: require('../catalogue/catalogue').storefrontProduct(product).name,
        color: color || undefined,
        size: size || undefined,
        unitPrice:unitPaise/100,
        originalPrice:originalPaise/100,
        quantity
      });
      reservationPlan.push({variantId,productId:product.id,quantity});
      totalPaise+=unitPaise*quantity;
      if(!Number.isSafeInteger(totalPaise)||totalPaise>MAX_ORDER_PAISE)
        throw reject(400,"Your bag total exceeds the supported limit.");
    }

    const subtotal = totalPaise/100;
    const shipping = shippingFor(subtotal);
    let total = roundMoney(subtotal + shipping);
    const couponCode = cleanText(body.couponCode, 50).toUpperCase();
    let discount = 0;
    let appliedCode = null;
    if (couponCode) {
      const offer = await getOfferByCode(couponCode, db, lock);
      const applied = validateOffer(offer, subtotal, items);
      discount = applied.discount;
      total = applied.total;
      appliedCode = applied.couponCode;
    }
    if(!Number.isSafeInteger(paise(total))||total<0||paise(total)>MAX_ORDER_PAISE)
      throw reject(409,"Order total is unavailable.");
    return {
      items,
      reservationPlan,
      subtotal,
      discount,
      couponCode: appliedCode,
      total,
      shipping,
      currency: "INR"
    };
  }

  app.post("/api/coupons/validate", async (req, res) => {
    try {
      if (!req.body?.couponCode) throw reject(400, "Enter a coupon code.");
      const quote = await priceBag(req.body);
      res.json({ ok: true, code: quote.couponCode, discount: quote.discount, subtotal: quote.subtotal, shipping: quote.shipping, total: quote.total, message: "Coupon applied." });
    } catch (error) {
      sendSafeError(req, res, error, 503);
    }
  });

  function gateway() {
    return new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET });
  }

  function receipt(order) {
    if (["COD","GIFT"].includes(order.paymentMethod)) return {
      ok: true, orderId: order.id,
      message: order.paymentMethod === "GIFT" ? "Gift card payment confirmed. Your order has been placed." : "Order received. Track it using your order reference.",
      receipt: {
        firstName: String(order.customer?.name || "").trim().split(/\s+/)[0] || "",
        createdAt: order.createdAt,
        city: order.customer?.city || "", state: order.customer?.state || "",
        items: (order.items || []).map(({name,color,size,quantity,unitPrice})=>({name,color,size,quantity,unitPrice})),
        subtotal: order.subtotal, discount: order.discount, shipping: order.shipping,
        total: order.total, currency: order.currency, paymentMethod: order.paymentMethod,
        paymentStatus: order.paymentStatus
      }
    };
    return {
      keyId: process.env.RAZORPAY_KEY_ID, razorpayOrderId: order.razorpayOrderId,
      amount: Math.round(order.total * 100), currency: order.currency,
      reservationExpiresAt:order.reservationExpiresAt,
      customer: { name: order.customer.name, email: order.customer.email, phone: order.customer.phone }
    };
  }

  function createOrder(method) {
    return async (req, res) => {
      let client;
      try {
        const { attemptId, ...body } = req.body || {};
        if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(attemptId || "")) throw reject(400, "Refresh checkout and retry.");
        if (method === "Razorpay" && (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET)) throw reject(503, "Online payment is unavailable.");
        const fingerprint = crypto.createHash("sha256").update(JSON.stringify([method, body])).digest("hex");
        async function replay() {
          const found = await pool.query("SELECT a.fingerprint, o.data FROM checkout_attempts a LEFT JOIN orders o ON o.id=a.order_id WHERE a.id=$1", [attemptId]);
          if (!found.rowCount) return false;
          const row = found.rows[0];
          if (row.fingerprint !== fingerprint) throw reject(409, "This attempt belongs to a different order.");
          if (!row.data) throw reject(409, "This order is being confirmed. Keep your bag and retry shortly.");
          if (row.data.orderStatus==="cancelled") throw reject(409,"This checkout attempt was cancelled. Refresh checkout to start a new order.");
          if (row.data.paymentStatus === "paid" && method !== "GIFT") throw reject(409, "This order is already paid.");
          res.json(receipt(row.data));
          return true;
        }
        if (await replay()) return;
        const customer = await validateAddress(body.customer);
        // Reject absent or malformed confirmation before creating an order.
        if(typeof body.expectedTotal!=="number" || !Number.isFinite(body.expectedTotal) || body.expectedTotal < 0 || body.expectedTotal !== roundMoney(body.expectedTotal))
          throw reject(400,"Refresh your bag and confirm the order total.");
        const attribution = await affiliateFromRequest(req,pool);
        const id = "MC-" + crypto.randomBytes(10).toString("hex").toUpperCase();
        const online = method === "Razorpay";
        const gift = method === "GIFT";
        if(gift&&!/^AGC-[A-F0-9]{24}$/.test(String(body.giftCode||"").trim().toUpperCase()))
          throw reject(400,"Enter a valid gift code for an order with a payable total.");
        client = await pool.connect();
        await client.query("BEGIN");
        const claim = await client.query("INSERT INTO checkout_attempts(id,fingerprint,order_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", [attemptId,fingerprint,id]);
        if (!claim.rowCount) { if (client) { await client.query("ROLLBACK"); client.release(); client = null; } await replay(); return; }
        const {reservationPlan,...priced}=await priceBag(body,client,true);
        checkExpectedTotal(body.expectedTotal,priced.total);
        const data={customer,...priced};
        // Count completed checkouts per delivery phone across networks/methods.
        // It commits with the order; rejected quotes do not lock a customer out.
        if(!await reserveCounter(client,rateKey("checkout-contact",customer.phone),5,900)){
          res.set("Retry-After","900");
          throw reject(429,"Too many recent orders for this contact. Please try again later.");
        }
        if(gift&&data.total<=0) throw reject(400,"Enter a valid gift code for an order with a payable total.");
        const order = { ...data, ...(attribution?{affiliateCode:attribution.code,affiliateRate:attribution.rate}:{}), id, paymentMethod: method,
          paymentStatus: online ? "created" : (gift ? "paid" : "pending"),
          orderStatus: online ? "awaiting_payment" : "received", createdAt: new Date().toISOString(), statusHistory: [] };
        if(gift){
          const code=String(body.giftCode||"").trim().toUpperCase();
          const record=await client.query(
            "SELECT id,balance_paise,active,expires_at FROM gift_cards WHERE code=$1 FOR UPDATE",[code]);
          const card=record.rows[0];
          if(!card||!card.active||card.expires_at&&new Date(card.expires_at)<=new Date())
            throw reject(409,"This gift card is invalid, inactive or expired.");
          const paise=Math.round(data.total*100);
          if(!Number.isSafeInteger(paise)||paise<1||Number(card.balance_paise)<paise)
            throw reject(409,"Gift card balance is insufficient for the full order total. Choose Cash on Delivery or use a card with enough balance.");
          await client.query(
            "UPDATE gift_cards SET balance_paise=balance_paise-$2,updated_at=NOW() WHERE id=$1",[card.id,paise]);
          await client.query(
            "INSERT INTO gift_card_redemptions(card_id,reference,amount_paise,actor) VALUES($1,$2,$3,$4)",
            [card.id,id,paise,"customer_checkout"]);
          order.giftCardLast4=code.slice(-4);
        }
        if (online) {
          const result = await gateway().orders.create({ amount: Math.round(order.total * 100), currency: order.currency, receipt: id });
          order.razorpayOrderId = result.id;
          order.reservationExpiresAt=new Date(Date.now()+20*60*1000).toISOString();
        }
        await ensureCustomerRecord(order.customer, client);

        // Atomic stock reservation happens at order placement, never again on payment or delivery.
        // Any failed line rolls back all reservations and the order insert.
        await require("./stock-context").stockContext(client,online?"online_order_reserved":"order_placed","customer_checkout",id);
        order.stockReservations = [];
        for (const [index,item] of order.items.entries()) {
          const quantity = item.quantity;
          const variantId=reservationPlan[index].variantId;
          if (variantId) {
            const taken = await client.query(
              "UPDATE inventory_variants SET quantity=quantity-$3,updated_at=NOW() WHERE id=$1 AND product_id=$2 AND quantity >= $3 RETURNING id",
              [variantId,item.id,quantity]
            );
            if (taken.rowCount!==1) throw reject(409,"Some selected sizes are no longer in stock. Refresh the bag and retry.");
            order.stockReservations.push({kind:"variant",id:taken.rows[0].id,quantity,productId:item.id,color:item.color,size:item.size});
          } else {
            // A pooled item cannot silently fall back if tracked stock was created.
            const taken = await client.query(
              "UPDATE products SET data=jsonb_set(data,'{stock}',to_jsonb((data->>'stock')::int-$2)),updated_at=NOW() WHERE id=$1 AND COALESCE((data->>'stock')::int,0)>=$2 AND NOT EXISTS (SELECT 1 FROM inventory_variants WHERE product_id=$1) RETURNING id",
              [item.id,quantity]
            );
            if (taken.rowCount!==1) throw reject(409,"This product is no longer in stock. Refresh your bag and retry.");
            order.stockReservations.push({kind:"product",id:item.id,quantity});
          }
        }
        await client.query("INSERT INTO orders(id,data) VALUES($1,$2::jsonb)", [id, JSON.stringify(order)]);
        if (!online && order.couponCode) await client.query("UPDATE offers SET data=jsonb_set(data,'{usageCount}',to_jsonb(COALESCE((data->>'usageCount')::int,0)+1)) WHERE code=$1", [order.couponCode]);
        if (!online) await alerts.enqueue(client,id,"new_order");
        await client.query("COMMIT");
        client.release(); client=null;
        if (!online && defer) defer(()=>alerts.drain(pool,can,id));
        res.status(201).json(receipt(order));
        if (!online) void orderEmail(order).catch(() => console.warn("Order email unavailable."));
      } catch (error) {
        if (client) await client.query("ROLLBACK").catch(() => {});
        sendSafeError(req, res, error, 503);
      } finally { client?.release(); }
    };
  }
  app.post("/api/orders/cod", createOrder("COD"));
  app.post("/api/orders/gift",rateLimit({windowMs:60000,limit:10,message:{error:"Too many gift payment attempts. Try again in one minute."}}),createOrder("GIFT"));
  app.post("/api/payments/razorpay/order", createOrder("Razorpay"));

  app.post("/api/payments/razorpay/verify", async (req, res) => {
    try {
      const {
        razorpay_order_id,
        razorpay_payment_id,
        razorpay_signature
      } = req.body || {};

      if (
        !razorpay_order_id ||
        !razorpay_payment_id ||
        !razorpay_signature ||
        !process.env.RAZORPAY_KEY_SECRET
      ) {
        return res.status(400).json({
          error: "Missing payment details."
        });
      }

      const expected = crypto
        .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
        .update(razorpay_order_id + "|" + razorpay_payment_id)
        .digest("hex");

      if (!safeEqual(razorpay_signature, expected)) {
        return res.status(400).json({
          error: "Payment signature verification failed."
        });
      }

      const payment = await gateway().payments.fetch(razorpay_payment_id);
      if (payment.id !== razorpay_payment_id || payment.order_id !== razorpay_order_id)
        throw reject(409, "Payment reference does not match.");
      const result=await confirmCapturedPayment(pool,payment);
      res.status(result.refundRequired?409:200).json(result.refundRequired?{error:result.message,orderId:result.orderId}:result);
    } catch (error) {
      sendSafeError(req, res, error, 503);
    }
  });
};
