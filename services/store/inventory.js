const { sendSafeError } = require("./safe-errors");
const crypto = require("node:crypto");
const nodemailer = require("nodemailer");
const { emailTemplate } = require("./email-branding");

module.exports = function registerInventory(app, { pool, requireAdmin, requireOwner, requirePermission, cleanText, getProduct, audit }) {
  // Inventory variants: persisted independently in PostgreSQL; protected by existing product permissions.
  const {stockContext}=require("./stock-context");
  async function withStockActor(req,reason,fn){const db=await pool.connect();try{await db.query("BEGIN");await stockContext(db,reason,req.adminSession.username);const result=await fn(db);await db.query("COMMIT");return result;}catch(error){await db.query("ROLLBACK").catch(()=>{});throw error;}finally{db.release();}}
  async function notifyRestockedVariant(productId, color, size) {
    if ((process.env.AERLON_STAGE === "staging" || process.env.AERLON_EMAIL_MODE === "password-reset-only")) return;
    try {
      const subscribers = await pool.query(
        `SELECT sn.id, c.email, c.name, p.data->>'name' AS product_name
         FROM stock_notifications sn
         JOIN customers c ON c.id=sn.customer_id
         JOIN products p ON p.id=sn.product_id
         WHERE sn.product_id=$1 AND LOWER(sn.color)=LOWER($2) AND LOWER(sn.size)=LOWER($3)`,
        [productId, color, size]
      );
      if (!subscribers.rowCount) return;
      const smtpUser = (process.env.GMAIL_USER || process.env.SMTP_USER || process.env.EMAIL_USER || "").trim();
      const smtpPassword = String(process.env.GMAIL_APP_PASSWORD || process.env.SMTP_PASS || process.env.EMAIL_PASS || "").replace(/\s+/g, "");
      const resendApiKey = process.env.RESEND_API_KEY;
      const fromEmail = (process.env.PASSWORD_RESET_FROM || (smtpUser ? `AERLON <${smtpUser}>` : "onboarding@resend.dev")).trim();
      if (!((smtpUser && smtpPassword) || resendApiKey)) {
        console.warn("Back-in-stock subscribers are queued; notification transport unavailable.");
        return;
      }
      const shopUrl = process.env.STOREFRONT_URL || process.env.RENDER_EXTERNAL_URL;
      const subject = `Back in stock: ${subscribers.rows[0].product_name || "AERLON product"}`;
      const textBody = `${subscribers.rows[0].product_name || "Your AERLON product"} is back in stock in ${color}, size ${size}.${shopUrl ? ` Visit ${shopUrl} to shop.` : ""}`;
      const htmlBody = emailTemplate({title:subject,message:textBody,action:"Shop AERLON",url:shopUrl || "https://aerlon.in"});
      if (smtpUser && smtpPassword) {
        const port = Number(process.env.SMTP_PORT || 465);
        const transporter = nodemailer.createTransport({ host: process.env.SMTP_HOST || "smtp.gmail.com", port, secure: process.env.SMTP_SECURE === undefined ? port === 465 : String(process.env.SMTP_SECURE).toLowerCase() === "true", auth: { user: smtpUser, pass: smtpPassword } });
        for (const subscriber of subscribers.rows) await transporter.sendMail({ from: fromEmail, to: subscriber.email, subject, text: textBody, html: htmlBody });
        transporter.close();
      } else {
        for (const subscriber of subscribers.rows) {
          const response = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${resendApiKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: fromEmail, to: [subscriber.email], subject, text: textBody, html: htmlBody }) });
          if (!response.ok) throw new Error(`Resend returned ${response.status}`);
        }
      }
      await pool.query("DELETE FROM stock_notifications WHERE product_id=$1 AND LOWER(color)=LOWER($2) AND LOWER(size)=LOWER($3)", [productId, color, size]);
    } catch (error) { console.error("Back-in-stock notification failed."); }
  }

  // Restricted exports: no PII is exposed to ordinary inventory-view staff.
  const csvCell=value=>{let s=String(value??"");if(/^[\s]*[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
  app.get("/api/admin/inventory/movements",requireAdmin,requirePermission("products.view"),async(req,res,next)=>{
    try{
      const productId=cleanText(req.query.productId,120),before=String(req.query.before||"");
      if(before&&!/^\d{1,19}$/.test(before))return res.status(400).json({error:"Invalid history cursor."});
      const rows=(await pool.query(`SELECT * FROM stock_movements WHERE ($1='' OR product_id=$1)
        AND ($2='' OR id<NULLIF($2,'')::bigint) ORDER BY id DESC LIMIT 101`,[productId,before])).rows;
      res.set("Cache-Control","no-store");res.json({movements:rows.slice(0,100),next:rows.length>100?String(rows[99].id):null});
    }catch(error){next(error);}
  });
  app.get("/api/admin/inventory/restock-requests",requireAdmin,requireOwner,async(req,res,next)=>{
    try{
      const productId=cleanText(req.query.productId,120);
      const rows=(await pool.query(`SELECT sn.id,sn.product_id,p.data->>'name' AS product_name,sn.color,sn.size,c.email,sn.created_at
       FROM stock_notifications sn JOIN customers c ON c.id=sn.customer_id JOIN products p ON p.id=sn.product_id
       WHERE ($1='' OR sn.product_id=$1) ORDER BY sn.id DESC LIMIT 10001`,[productId])).rows;
      if(rows.length>10000)return res.status(400).json({error:"Select a specific product to narrow the export."});
      res.set("Cache-Control","no-store");
      if(req.query.format==="csv"){
        const fields=["id","product_id","product_name","color","size","email","created_at"];
        res.set({"Content-Type":"text/csv; charset=utf-8","Content-Disposition":'attachment; filename="aerlon-restock-requests.csv"'});
        return res.send([fields.join(","),...rows.map(row=>fields.map(key=>csvCell(row[key])).join(","))].join("\r\n"));
      }
      res.json({requests:rows});
    }catch(error){next(error);}
  });

  app.get("/api/admin/inventory/alerts", requireAdmin, requirePermission("products.view"), async (req, res, next) => {
    try {
      const raw = Number(req.query.threshold ?? require("./stock-policy").lowStockThreshold());
      const threshold = Number.isInteger(raw) ? Math.max(0, Math.min(100, raw)) : 3;
      const result = await pool.query(
        `SELECT v.id, v.product_id, p.data->>'name' AS product_name, v.color, v.size, v.sku, v.quantity
         FROM inventory_variants v JOIN products p ON p.id=v.product_id
         WHERE v.quantity <= $1 ORDER BY v.quantity ASC, p.data->>'name' ASC, v.color, v.size`,
        [threshold]
      );
      res.json({ threshold, count: result.rowCount, alerts: result.rows.map(row => ({ id: row.id, productId: row.product_id, productName: row.product_name || "Unknown product", color: row.color, size: row.size, sku: require("./stock-policy").variantSku(row.id, row.sku), quantity: row.quantity })) });
    } catch (error) { next(error); }
  });

  app.get("/api/admin/inventory", requireAdmin, requirePermission("products.view"), async (_req, res, next) => {
    try {
      const result = await pool.query(`
        SELECT v.id, v.product_id, v.color, v.size, v.sku, v.quantity,
               v.created_at, v.updated_at, p.data->>'name' AS product_name
        FROM inventory_variants v
        JOIN products p ON p.id = v.product_id
        ORDER BY p.data->>'name', v.color, v.size
      `);
      const threshold=require("./stock-policy").lowStockThreshold();
      res.json({ threshold, inventory: result.rows.map(row => ({
        id: row.id, productId: row.product_id, productName: row.product_name || "Unknown product",
        color: row.color, size: row.size, sku: require("./stock-policy").variantSku(row.id, row.sku), quantity: row.quantity,
        createdAt: row.created_at, updatedAt: row.updated_at
      })) });
    } catch (error) { next(error); }
  });

  // Relative adjustments are safer than overwriting a stale absolute stock total.
  app.post("/api/admin/inventory/:id/adjust",requireAdmin,requirePermission("products.manage"),async(req,res,next)=>{
    let db;
    try{
      const requestId=String(req.body?.requestId||""),delta=req.body?.delta,reason=cleanText(req.body?.reason,160),actor=req.adminSession.username;
      if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId)||!Number.isSafeInteger(delta)||!delta||Math.abs(delta)>1000000||!reason)return res.status(400).json({error:"Enter a non-zero whole-unit adjustment and a reason."});
      db=await pool.connect();await db.query("BEGIN");
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[requestId]);
      const prior=(await db.query("SELECT * FROM inventory_adjustment_requests WHERE request_id=$1",[requestId])).rows[0];
      if(prior){
        if(prior.variant_id!==req.params.id||prior.delta!==delta||prior.reason!==reason||prior.actor!==actor)throw Object.assign(new Error("This adjustment reference was already used."),{status:409});
        await db.query("COMMIT");return res.json({ok:true,quantity:prior.resulting_quantity,replayed:true});
      }
      await require("./stock-context").stockContext(db,reason,actor);
      const result=await db.query("UPDATE inventory_variants SET quantity=quantity+$2,updated_at=NOW() WHERE id=$1 AND quantity+$2 BETWEEN 0 AND 1000000 RETURNING quantity,product_id,color,size",[req.params.id,delta]);
      if(!result.rowCount)throw Object.assign(new Error("Variant unavailable or adjustment would exceed valid stock limits."),{status:409});
      const quantity=result.rows[0].quantity;
      await db.query("INSERT INTO inventory_adjustment_requests(request_id,variant_id,delta,reason,actor,resulting_quantity) VALUES($1,$2,$3,$4,$5,$6)",[requestId,req.params.id,delta,reason,actor,quantity]);
      await db.query("COMMIT");res.json({ok:true,quantity});
      if(quantity>0&&quantity-delta===0)await notifyRestockedVariant(result.rows[0].product_id,result.rows[0].color,result.rows[0].size);
    }catch(e){if(db)await db.query("ROLLBACK").catch(()=>{});next(e);}finally{db?.release();}
  });

  app.post("/api/admin/inventory", requireAdmin, requirePermission("products.manage"), async (req, res, next) => {
    try {
      const productId = cleanText(req.body?.productId, 120);
      const color = cleanText(req.body?.color, 50);
      const size = cleanText(req.body?.size, 30);
      const sku = cleanText(req.body?.sku, 80);
      const quantity = Number(req.body?.quantity);
      if (!productId || !color || !size || !Number.isInteger(quantity) || quantity < 0 || quantity > 1000000) {
        return res.status(400).json({ error: "Choose a product, enter colour and size, and provide a whole-number quantity from 0 to 1,000,000." });
      }
      const product = await getProduct(productId);
      if (!product) return res.status(404).json({ error: "Product not found." });
      const configuredColors = (Array.isArray(product.colors) ? product.colors : []).map(v => typeof v === "string" ? v : v?.name || v?.color || v?.colour || "");
      const canonicalColor = configuredColors.find(v => v.toLowerCase() === color.toLowerCase());
      const configuredSizes = product.sizesByColor && typeof product.sizesByColor === "object" ? (product.sizesByColor[canonicalColor] || []) : [];
      if (!canonicalColor || !configuredSizes.some(v => String(v).toLowerCase() === size.toLowerCase())) return res.status(400).json({ error: "Choose a colour and size already configured in this product." });
      const id = "inv_" + crypto.randomBytes(10).toString("hex");
      const result = await withStockActor(req,"variant_created",db=>db.query(
        `INSERT INTO inventory_variants (id, product_id, color, size, sku, quantity)
         VALUES ($1,$2,$3,$4,$5,$6)
         RETURNING id, product_id, color, size, sku, quantity, created_at, updated_at`,
        [id, productId, canonicalColor, configuredSizes.find(v=>String(v).toLowerCase()===size.toLowerCase()), require("./stock-policy").variantSku(id, sku), quantity]
      ));
      await audit(req.adminSession, "inventory.variant.saved", { productId, color, size, quantity });
      if (quantity > 0) await notifyRestockedVariant(productId, color, size);
      const row = result.rows[0];
      res.status(201).json({ ok: true, variant: { id: row.id, productId: row.product_id, productName: product.name, color: row.color, size: row.size, sku: require("./stock-policy").variantSku(row.id, row.sku), quantity: row.quantity, createdAt: row.created_at, updatedAt: row.updated_at } });
    } catch (error) {
      if (error.code === "23503") return res.status(404).json({ error: "Product not found." });
      if (error.code === "23505") return res.status(409).json({ error: "This product already has that colour and size combination. Edit the existing variant instead." });
      next(error);
    }
  });

  app.post("/api/admin/inventory/bulk", requireAdmin, requirePermission("products.manage"), async (req, res, next) => {
    let client;
    try {
      const productId = cleanText(req.body?.productId, 100);
      const color = cleanText(req.body?.color, 50).replace(/\s+/g, " ");
      const variants = Array.isArray(req.body?.variants) ? req.body.variants : [];
      if (!productId || !color || !variants.length || variants.length > 20) {
        return res.status(400).json({ error: "Choose a product, colour and at least one size quantity." });
      }
      const product = await getProduct(productId);
      if (!product) return res.status(404).json({ error: "Product not found." });
      const configuredColors = (Array.isArray(product.colors) ? product.colors : []).map(v => typeof v === "string" ? v : v?.name || v?.color || v?.colour || "");
      const canonicalColor = configuredColors.find(v => v.toLowerCase() === color.toLowerCase());
      const configuredSizes = product.sizesByColor && typeof product.sizesByColor === "object" ? (product.sizesByColor[canonicalColor] || []) : [];
      if (!canonicalColor) return res.status(400).json({ error: "Choose a colour already configured in this product." });
      const seen = new Set();
      const normalized = variants.map(item => {
        const size = cleanText(item?.size, 30).replace(/\s+/g, " ");
        const quantity = Number(item?.quantity);
        const sku = cleanText(item?.sku, 80);
        if (!size || !configuredSizes.some(v => String(v).toLowerCase() === size.toLowerCase()) || !Number.isInteger(quantity) || quantity < 0 || quantity > 1000000 || seen.has(size.toLowerCase())) {
          const error = new Error("Each size must be unique and have a whole-number quantity between 0 and 1,000,000."); error.status = 400; throw error;
        }
        const expected=item.expectedQuantity;if(expected!==null&&(!Number.isSafeInteger(expected)||expected<0))throw Object.assign(new Error("Reload the stock form before saving."),{status:409});
        seen.add(size.toLowerCase()); return { size:String(configuredSizes.find(v=>String(v).toLowerCase()===size.toLowerCase())), quantity, sku,expected };
      });
      client = await pool.connect();
      await client.query("BEGIN");
      await stockContext(client,"bulk_stock_edit",req.adminSession.username);
      const saved = [];
      for (const item of normalized) {
        const existingVariant = await client.query(
          `SELECT id,quantity FROM inventory_variants
           WHERE product_id=$1 AND LOWER(color)=LOWER($2) AND LOWER(size)=LOWER($3)
           ORDER BY updated_at DESC LIMIT 1 FOR UPDATE`,
          [productId, color, item.size]
        );
        let result;
        if (existingVariant.rowCount) {
          if(item.expected===null||item.expected!==Number(existingVariant.rows[0].quantity))throw Object.assign(new Error("Stock changed. Reopen the stock editor."),{status:409});
          result = await client.query(
            `UPDATE inventory_variants SET sku=COALESCE(NULLIF($1,''),NULLIF(sku,''),'AER-'||id), quantity=$2, updated_at=NOW()
             WHERE id=$3 RETURNING id, product_id, color, size, sku, quantity, created_at, updated_at`,
            [item.sku, item.quantity, existingVariant.rows[0].id]
          );
        } else {
          if(item.expected!==null)throw Object.assign(new Error("Stock changed. Reopen the stock editor."),{status:409});
          const id = "inv_" + crypto.randomBytes(12).toString("hex");
          result = await client.query(
            `INSERT INTO inventory_variants (id, product_id, color, size, sku, quantity)
             VALUES ($1,$2,$3,$4,$5,$6)
             RETURNING id, product_id, color, size, sku, quantity, created_at, updated_at`,
            [id, productId, canonicalColor, item.size, require("./stock-policy").variantSku(id, item.sku), item.quantity]
          );
        }
        saved.push(result.rows[0]);
      }
      await client.query("COMMIT");
      await audit(req.adminSession, "inventory.bulk.updated", { productId, color, sizes: normalized.map(v => v.size) });
      for (const item of normalized) if (item.quantity > 0) await notifyRestockedVariant(productId, color, item.size);
      res.json({ ok: true, saved: saved.length, variants: saved.map(row => ({ id: row.id, productId: row.product_id, productName: product.name, color: row.color, size: row.size, sku: require("./stock-policy").variantSku(row.id, row.sku), quantity: row.quantity, createdAt: row.created_at, updatedAt: row.updated_at })) });
    } catch (error) {
      if (client) { try { await client.query("ROLLBACK"); } catch {} }
      sendSafeError(req, res, error);
    } finally { if (client) client.release(); }
  });

  app.patch("/api/admin/inventory/:id", requireAdmin, requirePermission("products.manage"), async (req, res, next) => {
    try {
      const existing = await pool.query("SELECT id FROM inventory_variants WHERE id = $1", [req.params.id]);
      if (!existing.rowCount) return res.status(404).json({ error: "Stock variant not found." });
      const productId = cleanText(req.body?.productId, 120);
      const color = cleanText(req.body?.color, 50);
      const size = cleanText(req.body?.size, 30);
      const sku = cleanText(req.body?.sku, 80);
      const quantity = Number(req.body?.quantity);
      if (!productId || !color || !size || !Number.isInteger(quantity) || quantity < 0 || quantity > 1000000) {
        return res.status(400).json({ error: "Choose a product, enter colour and size, and provide a valid non-negative whole-number quantity." });
      }
      const product = await getProduct(productId);
      if (!product) return res.status(404).json({ error: "Product not found." });
      const configuredColors = (Array.isArray(product.colors) ? product.colors : []).map(v => typeof v === "string" ? v : v?.name || v?.color || v?.colour || "");
      const canonicalColor = configuredColors.find(v => v.toLowerCase() === color.toLowerCase());
      const configuredSizes = product.sizesByColor && typeof product.sizesByColor === "object" ? (product.sizesByColor[canonicalColor] || []) : [];
      if (!canonicalColor || !configuredSizes.some(v => String(v).toLowerCase() === size.toLowerCase())) return res.status(400).json({ error: "Choose a colour and size already configured in this product." });
      const expected=req.body?.expectedQuantity;
      if(!Number.isSafeInteger(expected)||expected<0)return res.status(409).json({error:"Reopen the editor to load current stock."});
      const result = await withStockActor(req,"variant_stock_edit",db=>db.query(
        `UPDATE inventory_variants SET sku=COALESCE(NULLIF($4,''),NULLIF(sku,''),'AER-'||id), quantity=$5, updated_at=NOW()
         WHERE product_id=$1 AND lower(color)=lower($2) AND lower(size)=lower($3) AND id=$6 AND quantity=$7 RETURNING id, product_id, color, size, sku, quantity, created_at, updated_at`,
        [productId, color, size, sku, quantity, req.params.id,expected]
      ));
      if(!result.rowCount)return res.status(409).json({error:"Stock or variant identity changed. Reopen the editor."});
      const row = result.rows[0];
      await audit(req.adminSession, "inventory.variant.updated", { variantId: row.id, productId, color, size, quantity });
      if (quantity > 0) await notifyRestockedVariant(productId, color, size);
      res.json({ ok: true, variant: { id: row.id, productId: row.product_id, productName: product.name, color: row.color, size: row.size, sku: require("./stock-policy").variantSku(row.id, row.sku), quantity: row.quantity, createdAt: row.created_at, updatedAt: row.updated_at } });
    } catch (error) {
      if (error.code === "23505") return res.status(409).json({ error: "This product already has that colour and size combination." });
      next(error);
    }
  });

  app.delete("/api/admin/inventory/:id", requireAdmin, requirePermission("products.manage"), async (req, res, next) => {
    try {
      const result = await withStockActor(req,"variant_deleted",db=>db.query("DELETE FROM inventory_variants WHERE id=$1 RETURNING id, product_id, color, size", [req.params.id]));
      if (!result.rowCount) return res.status(404).json({ error: "Stock variant not found." });
      await audit(req.adminSession, "inventory.variant.deleted", result.rows[0]);
      res.json({ ok: true });
    } catch (error) { if(error.code==="23514")return res.status(409).json({error:"Move available units to zero and resolve all order reservations before deleting a variant."});next(error); }
  });
};
