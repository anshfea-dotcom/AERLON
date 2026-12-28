const crypto = require("node:crypto");
const garmentFields = require("./garment");
const { publicError } = require("./safe-errors");

module.exports = function registerProductManagement(app, { requireAdmin, requirePermission, getProducts, normalizeProductFamilyValue, cleanText, putProduct, audit, getProduct, pool }) {
  app.get(
    "/api/admin/products",
    requireAdmin,
    requirePermission("products.view"),
    async (_req, res, next) => {
      try {
        res.json({ products: await require("./stock-policy").adminProducts(pool, await getProducts()), categories: (await pool.query("SELECT name FROM product_categories ORDER BY name")).rows.map(row => row.name) });
      } catch (error) {
        next(error);
      }
    }
  );

  // A new hex overrides only that shade; legacy live shades retain their old data.
  function validateColors(raw, hexes, previous = {}, previousNames = []) {
    if (!Array.isArray(raw) || raw.length > 30) throw publicError("Choose up to 30 colours.");
    const colors = [], seen = new Set();
    for (const value of raw) {
      if (typeof value !== "string" || !value.trim() || value.trim().length > 40 || /[\u0000-\u001f\u007f]/.test(value) || ["__proto__", "constructor", "prototype"].includes(value.trim())) throw publicError("Enter a valid colour name (1–40 characters).");
      const name = value.trim(), key = name.toLowerCase();
      if (seen.has(key)) throw publicError("Colour names must be unique.");
      colors.push(name); seen.add(key);
    }
    if (hexes !== undefined && (!hexes || typeof hexes !== "object" || Array.isArray(hexes))) throw publicError("Enter valid colour hex codes.");
    const result = Object.create(null);
    for (const name of colors) {
      const oldHex = Object.hasOwn(previous || {}, name) ? previous[name] : undefined;
      const incoming = hexes && Object.hasOwn(hexes, name) ? hexes[name] : undefined;
      if (incoming === undefined && hexes !== undefined && oldHex === undefined && !previousNames.includes(name)) throw publicError("Every new colour needs a HEX code.");
      const hex = incoming === undefined ? oldHex : incoming;
      if (hex === undefined) continue; // Existing legacy shade, intentionally not migrated.
      if (typeof hex !== "string" || !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex)) throw publicError("Enter a valid 3- or 6-digit HEX code.");
      const digits = hex.slice(1);
      result[name] = ("#" + (digits.length === 3 ? [...digits].map(ch => ch + ch).join("") : digits)).toUpperCase();
    }
    return { colors, colorHexes: result };
  }
  async function assertCategory(db, product) {
    await db.query("LOCK TABLE product_categories IN SHARE MODE");
    const found = await db.query("SELECT name FROM product_categories WHERE lower(name)=lower($1)", [product.category]);
    if (!found.rowCount) throw publicError("Choose an existing product category.", 400);
    // The existing spelling remains valid for legacy products.
  }

  function validateSEOFields(body, productId) {
    const seoTitle = cleanText(body?.seoTitle, 70);
    const seoDescription = cleanText(body?.seoDescription, 160);
    const rawSlug = cleanText(body?.slug, 110).toLowerCase();
    if (rawSlug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(rawSlug)) {
      throw Object.assign(new Error("SEO URL slug must contain only lowercase letters, numbers and single hyphens."), { status: 400 });
    }
    return { seoTitle, seoDescription, slug: rawSlug };
  }
  async function assertUniqueProductSlug(slug, ownId = "") {
    if (!slug) return;
    const items = await getProducts();
    if (items.some(item => String(item.id) !== String(ownId) && String(item.slug || "").toLowerCase() === slug)) {
      throw Object.assign(new Error("This SEO URL slug is already used by another product."), { status: 409 });
    }
  }

  async function validateColorProductLinks(sourceProduct, links, { isNew = false } = {}) {
    const entries = Object.entries(links || {});
    const seenIds = new Set();
    const allProducts = await getProducts();
    const sourceId = String(sourceProduct.id || "");
    const sourceCategory = normalizeProductFamilyValue(sourceProduct.category);
    const sourceType = normalizeProductFamilyValue(sourceProduct.productType || sourceProduct.category);

    // A linked colour record must be a sibling SKU of the same garment type.
    // It cannot be a different category (e.g. a shirt linked to a hoodie).
    for (const [rawColor, rawId] of entries) {
      const color = cleanText(rawColor, 40);
      const linkedId = cleanText(rawId, 150);
      if (!color || !linkedId || linkedId === sourceId || seenIds.has(linkedId)) {
        throw Object.assign(new Error("Each colour must link to a different, valid product record."), { status: 400 });
      }
      seenIds.add(linkedId);
      const linkedProduct = allProducts.find(item => String(item.id) === linkedId);
      if (!linkedProduct || linkedProduct.active === false) {
        throw Object.assign(new Error("The linked product does not exist or is unavailable."), { status: 400 });
      }
      const linkedCategory = normalizeProductFamilyValue(linkedProduct.category);
      const linkedType = normalizeProductFamilyValue(linkedProduct.productType || linkedProduct.category);
      if (!sourceCategory || !linkedCategory || sourceCategory !== linkedCategory || sourceType !== linkedType) {
        throw Object.assign(new Error(`${color} must link to another ${sourceProduct.category || sourceProduct.productType || "same-type"} product. Cross-category colour links are not allowed.`), { status: 400 });
      }
      const targetLinks = linkedProduct.colorVariants && typeof linkedProduct.colorVariants === "object" ? linkedProduct.colorVariants : {};
      if (Object.keys(targetLinks).length) {
        throw Object.assign(new Error(`${linkedProduct.name} already acts as a parent product. Link only standalone colour records to avoid circular or nested product families.`), { status: 400 });
      }
      const linkedAsChildElsewhere = allProducts.some(item =>
        String(item.id) !== sourceId &&
        Object.values(item.colorVariants || {}).some(id => String(id) === linkedId)
      );
      if (linkedAsChildElsewhere) {
        throw Object.assign(new Error(`${linkedProduct.name} is already linked to another product family. A colour product can belong to only one family.`), { status: 400 });
      }
    }

    // Do not let a child record become a parent as well; this prevents A -> B -> A loops.
    if (!isNew) {
      const sourceIsChild = allProducts.some(item =>
        String(item.id) !== sourceId &&
        Object.values(item.colorVariants || {}).some(id => String(id) === sourceId)
      );
      if (sourceIsChild && entries.length) {
        throw Object.assign(new Error("This product is already a colour in another product family. Edit the parent product to manage its colours."), { status: 400 });
      }
    }
  }


  // Save the product and its entire selected colour/size stock grid in one transaction.
  // The expected quantity prevents an open admin form from overwriting new customer orders.
  async function saveProductAndGrid(product, grid, actor) {
    if (grid === undefined) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await assertCategory(client, product);
        await putProduct(product, client);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally { client.release(); }
      return;
    }
    if (!Array.isArray(grid) || grid.length > 300) {
      const error = new Error("A valid size-wise stock grid is required."); error.status = 400; throw error;
    }
    const allowed = new Map();
    for (const color of product.colors || []) {
      if (product.colorVariants?.[color]) continue;
      for (const size of product.sizesByColor?.[color] || []) {
        allowed.set(color.toLowerCase() + "\0" + String(size).toLowerCase(), { color, size: String(size) });
      }
    }
    if (allowed.size !== grid.length) {
      const error = new Error("Enter one stock quantity for every selected colour and size."); error.status = 400; throw error;
    }
    const seen = new Set(), entries = [];
    for (const row of grid) {
      const color = cleanText(row?.color, 40), size = cleanText(row?.size, 30);
      const key = color.toLowerCase() + "\0" + size.toLowerCase();
      const allowedRow = allowed.get(key);
      const quantity = Number(row?.quantity);
      const expected = row?.expectedQuantity;
      if (!allowedRow || seen.has(key) || !Number.isSafeInteger(quantity) || quantity < 0 || quantity > 1000000 ||
          (expected !== null && (!Number.isSafeInteger(expected) || expected < 0))) {
        const error = new Error("Invalid or duplicate size stock. Enter whole units from 0 to 1,000,000."); error.status = 400; throw error;
      }
      seen.add(key);
      entries.push({ ...allowedRow, quantity, expectedQuantity: expected });
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await assertCategory(client, product);
      await require("./stock-context").stockContext(client,"product_stock_edit",actor);
      // Serialise catalogue edits while customer transactions may reserve variants.
      await client.query("SELECT id FROM products WHERE id=$1 FOR UPDATE", [product.id]);
      const existing = await client.query(
        "SELECT id,color,size,quantity FROM inventory_variants WHERE product_id=$1 FOR UPDATE", [product.id]
      );
      const previous = new Map(existing.rows.map(row => [row.color.toLowerCase() + "\0" + row.size.toLowerCase(), row]));
      for (const [key, row] of previous) {
        if (!seen.has(key) && Number(row.quantity) > 0) {
          throw publicError("A removed colour or size still has stock. Keep it selected or set its stock to zero in Inventory before removing it.", 409);
        }
      }
      // Treat unchanged fields as no-ops, even when a customer order changed
      // that stock after the editor opened. Never restore stale quantities.
      // Only genuinely edited fields need an optimistic-lock match.
      const changes = [];
      let actualTotal = 0;
      for (const row of entries) {
        const key = row.color.toLowerCase() + "\0" + row.size.toLowerCase();
        const old = previous.get(key);
        if (old) {
          const currentQuantity = Number(old.quantity);
          if (row.expectedQuantity !== null && row.quantity === row.expectedQuantity) {
            actualTotal += currentQuantity;
            continue;
          }
          if (row.quantity === currentQuantity) {
            actualTotal += currentQuantity;
            continue;
          }
          if (row.expectedQuantity === null || currentQuantity !== row.expectedQuantity) {
            throw publicError("This size's stock changed while you were editing. Reopen the product to refresh quantities, then save again.", 409);
          }
          actualTotal += row.quantity;
          changes.push({ operation: "update", id: old.id, row });
        } else {
          if (row.expectedQuantity !== null) {
            throw publicError("A size was changed while this form was open. Reopen the product to refresh quantities, then save again.", 409);
          }
          actualTotal += row.quantity;
          changes.push({ operation: "insert", row });
        }
      }
      // The product-level total must use live quantities of untouched rows,
      // not stale values submitted by an editor opened before a sale.
      product.stock = actualTotal;
      await putProduct(product, client);
      for (const change of changes) {
        if (change.operation === "update") {
          await client.query(
            "UPDATE inventory_variants SET quantity=$2,updated_at=NOW() WHERE id=$1",
            [change.id, change.row.quantity]
          );
        } else {
          const id = "inv_" + crypto.randomBytes(12).toString("hex");
          await client.query(
            "INSERT INTO inventory_variants(id,product_id,color,size,sku,quantity) VALUES ($1,$2,$3,$4,$5,$6)",
            [id, product.id, change.row.color, change.row.size, require("./stock-policy").variantSku(id), change.row.quantity]
          );
        }
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(); }
  }

  app.post(
    "/api/admin/products",
    requireAdmin,
    requirePermission("products.manage"),
    async (req, res, next) => {
      try {
        const name = cleanText(req.body?.name, 120);
        const category = cleanText(req.body?.category, 80);
        const suppliedImages = Array.isArray(req.body?.images)
          ? req.body.images.map(value => cleanText(value, 1000)).filter(Boolean).slice(0, 12)
          : [];
        const image = cleanText(req.body?.image, 1000) || suppliedImages[0] || "";
        const images = [...new Set([image, ...suppliedImages].filter(Boolean))].slice(0, 12);
        const description = cleanText(req.body?.description, 500);
        const seo = validateSEOFields(req.body);
        const price = Number(req.body?.price);
        const salePriceInput = req.body?.salePrice;
        const salePrice = salePriceInput === undefined || salePriceInput === null || salePriceInput === "" ? null : Number(salePriceInput);
        const stock = Number(req.body?.stock ?? 0);

        if (
          !name ||
          !category ||
          !Number.isFinite(price) ||
          price <= 0 ||
          (salePrice !== null && (!Number.isFinite(salePrice) || salePrice <= 0 || salePrice >= price)) ||
          !Number.isInteger(stock) ||
          stock < 0
        ) {
          return res.status(400).json({
            error: "Enter a product name, category, valid original price, an optional sale price lower than the original price, and non-negative stock."
          });
        }

        const product = {
          id: "mc-prod-" + crypto.randomBytes(6).toString("hex"),
          name,
          category,
          audience: cleanText(req.body?.audience, 30) || "Unisex",
          productType: cleanText(req.body?.productType, 80) || category,
          sortOrder: Number.isFinite(Number(req.body?.sortOrder)) ? Number(req.body.sortOrder) : Date.now(),
          price,
          salePrice,
          image,
          images,
          description,
          ...seo,
          ...garmentFields(req.body),
          stock,
          active: req.body?.active !== false,
          ...validateColors(req.body?.colors ?? [], req.body?.colorHexes),
          sizesByColor: req.body?.sizesByColor && typeof req.body.sizesByColor === "object" && !Array.isArray(req.body.sizesByColor) ? req.body.sizesByColor : {},
          colorVariants: req.body?.colorVariants && typeof req.body.colorVariants === "object" && !Array.isArray(req.body.colorVariants) ? req.body.colorVariants : {},
          createdAt: new Date().toISOString()
        };

        const colorLinks = product.colorVariants || {};
        const allowedColors = new Set(product.colors || []);
        for (const rawColor of Object.keys(colorLinks)) {
          if (!allowedColors.has(cleanText(rawColor, 40))) {
            return res.status(400).json({ error: "A linked product must use a colour selected for this product." });
          }
        }
        await assertUniqueProductSlug(product.slug, product.id);
        await validateColorProductLinks(product, colorLinks, { isNew: true });
        await saveProductAndGrid(product, req.body?.stockGrid, req.adminSession.username);
        await audit(req.adminSession, "product.created", {
          productId: product.id
        });

        res.status(201).json({ ok: true, product });
      } catch (error) {
        next(error);
      }
    }
  );

  app.patch(
    "/api/admin/products/:id",
    requireAdmin,
    requirePermission("products.manage"),
    async (req, res, next) => {
      try {
        const product = await getProduct(req.params.id);

        if (!product) {
          return res.status(404).json({ error: "Product not found." });
        }

        if (req.body?.name !== undefined) {
          product.name = cleanText(req.body.name, 120);
        }

        if (req.body?.category !== undefined) {
          product.category = cleanText(req.body.category, 80);
          product.productType = product.category;
        }
        if (req.body?.audience !== undefined) product.audience = cleanText(req.body.audience, 30) || "Unisex";
        if (req.body?.productType !== undefined) product.productType = cleanText(req.body.productType, 80);
        if (req.body?.sortOrder !== undefined && Number.isFinite(Number(req.body.sortOrder))) product.sortOrder = Number(req.body.sortOrder);

        if (req.body?.image !== undefined) {
          product.image = cleanText(req.body.image, 1000);
        }

        if (req.body?.images !== undefined) {
          if (!Array.isArray(req.body.images)) {
            return res.status(400).json({ error: "Images must be an array of image URLs." });
          }
          product.images = [...new Set(req.body.images.map(value => cleanText(value, 1000)).filter(Boolean))].slice(0, 12);
          if (!product.image && product.images.length) product.image = product.images[0];
        }
        if (req.body?.image !== undefined && !product.images?.length && product.image) {
          product.images = [product.image];
        }

        Object.assign(product, garmentFields(req.body || {}));
        if (req.body?.description !== undefined) {
          product.description = cleanText(req.body.description, 500);
        }
        if (["seoTitle", "seoDescription", "slug"].some(key => req.body?.[key] !== undefined)) {
          const seo = validateSEOFields({ seoTitle: product.seoTitle, seoDescription: product.seoDescription, slug: product.slug, ...req.body });
          Object.assign(product, seo);
        }

        if (req.body?.price !== undefined) {
          const price = Number(req.body.price);
          if (!Number.isFinite(price) || price <= 0) {
            return res.status(400).json({ error: "Original price must be greater than zero." });
          }
          product.price = price;
        }
        if (req.body?.salePrice !== undefined) {
          if (req.body.salePrice === null || req.body.salePrice === "") {
            product.salePrice = null;
          } else {
            const salePrice = Number(req.body.salePrice);
            if (!Number.isFinite(salePrice) || salePrice <= 0 || salePrice >= Number(product.price)) {
              return res.status(400).json({ error: "Sale price must be greater than zero and lower than the original price." });
            }
            product.salePrice = salePrice;
          }
        } else if (product.salePrice != null && Number(product.salePrice) >= Number(product.price)) {
          return res.status(400).json({ error: "Original price must be higher than the saved sale price. Update or clear the sale price too." });
        }

        if (req.body?.stock !== undefined) {
          const stock = Number(req.body.stock);

          if (!Number.isInteger(stock) || stock < 0) {
            return res.status(400).json({
              error: "Stock must be a non-negative whole number."
            });
          }

          product.stock = stock;
        }

        if (req.body?.active !== undefined) {
          product.active = Boolean(req.body.active);
        }
        if (req.body?.colors !== undefined || req.body?.colorHexes !== undefined) {
          Object.assign(product, validateColors(req.body?.colors ?? product.colors ?? [], req.body?.colorHexes, product.colorHexes, product.colors ?? []));
        }
        if (req.body?.sizesByColor !== undefined) {
          if (!req.body.sizesByColor || typeof req.body.sizesByColor !== "object" || Array.isArray(req.body.sizesByColor)) return res.status(400).json({ error: "Choose sizes for each selected colour." });
          const selectedColors = new Set(product.colors || []);
          product.sizesByColor = Object.fromEntries(Object.entries(req.body.sizesByColor).filter(([color, sizes]) => selectedColors.has(color) && Array.isArray(sizes)).map(([color, sizes]) => [color, [...new Set(sizes.map(value => cleanText(value, 30)).filter(Boolean))].slice(0, 20)]));
        }
        if (req.body?.colorVariants !== undefined) {
          if (!req.body.colorVariants || typeof req.body.colorVariants !== "object" || Array.isArray(req.body.colorVariants)) return res.status(400).json({ error: "Colour product links must be an object." });
          const selectedColors = new Set(product.colors || []);
          const links = {};
          for (const [rawColor, rawId] of Object.entries(req.body.colorVariants)) {
            const color = cleanText(rawColor, 40);
            const linkedId = cleanText(rawId, 150);
            if (!selectedColors.has(color) || !linkedId) continue;
            if (linkedId === product.id) return res.status(400).json({ error: "A colour cannot link to the same product. Leave it unlinked to use this product's own images." });
            const linkedProduct = await getProduct(linkedId);
            if (!linkedProduct || linkedProduct.active === false) return res.status(400).json({ error: `The linked product for ${color} does not exist or is unavailable.` });
            links[color] = linkedId;
          }
          product.colorVariants = links;
        }

        await assertUniqueProductSlug(product.slug, product.id);
        await validateColorProductLinks(product, product.colorVariants || {});
        await saveProductAndGrid(product, req.body?.stockGrid, req.adminSession.username);

        await audit(req.adminSession, "product.updated", {
          productId: product.id
        });

        res.json({ ok: true, product });
      } catch (error) {
        next(error);
      }
    }
  );

  app.delete(
    "/api/admin/products/:id",
    requireAdmin,
    requirePermission("products.manage"),
    async (req, res, next) => {
      try {
        const product = await getProduct(req.params.id);

        if (!product) {
          return res.status(404).json({ error: "Product not found." });
        }

        const allProducts = await getProducts();
        for (const parent of allProducts) {
          const links = parent.colorVariants && typeof parent.colorVariants === "object" ? parent.colorVariants : {};
          const cleaned = Object.fromEntries(Object.entries(links).filter(([, linkedId]) => String(linkedId) !== String(req.params.id)));
          if (Object.keys(cleaned).length !== Object.keys(links).length) {
            parent.colorVariants = cleaned;
            await putProduct(parent);
          }
        }
        await pool.query(
          "DELETE FROM products WHERE id = $1",
          [req.params.id]
        );

        await audit(req.adminSession, "product.deleted", {
          productId: req.params.id
        });

        res.json({ ok: true });
      } catch (error) {
        next(error);
      }
    }
  );


  app.post("/api/admin/products/reorder", requireAdmin, requirePermission("products.manage"), async (req, res, next) => {
    try {
      const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(v => String(v)) : [];
      if (!ids.length || ids.length > 1000 || new Set(ids).size !== ids.length) return res.status(400).json({ error: "Provide a valid ordered product ID list." });
      const existing = await getProducts();
      const existingIds = new Set(existing.map(p => String(p.id)));
      if (ids.some(id => !existingIds.has(id)) || ids.length !== existing.length) return res.status(400).json({ error: "The product list changed. Refresh and try again." });
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        for (let i = 0; i < ids.length; i++) {
          const product = existing.find(p => String(p.id) === ids[i]);
          product.sortOrder = i + 1;
          await client.query("UPDATE products SET data=$1::jsonb, updated_at=NOW() WHERE id=$2", [JSON.stringify(product), ids[i]]);
        }
        await client.query("COMMIT");
      } catch (error) { await client.query("ROLLBACK"); throw error; }
      finally { client.release(); }
      await audit(req.adminSession, "products.reordered", { count: ids.length });
      res.json({ ok: true, products: await getProducts() });
    } catch (error) { next(error); }
  });
};
