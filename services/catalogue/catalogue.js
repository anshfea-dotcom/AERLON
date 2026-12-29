function cleanText(value, max = 300) {
  return typeof value === "string"
    ? value.trim().slice(0, max)
    : "";
}

function normalizeProductFamilyValue(value) {
  return cleanText(value, 100).replace(/\s+/g, " ").toLocaleLowerCase("en-US");
}

async function getProducts(pool) {
  const result = await pool.query(`
    SELECT p.data, COALESCE(v.variant_count, 0) AS variant_count,
           COALESCE(v.total_units, 0) AS total_units
    FROM products p
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::integer AS variant_count,
             COALESCE(SUM(quantity), 0)::integer AS total_units
      FROM inventory_variants WHERE product_id = p.id
    ) v ON TRUE
    ORDER BY p.updated_at DESC
  `);

  // Size-wise quantities in Neon are authoritative once a product has variants.
  // Preserve the legacy total for products that have never configured variants.
  return result.rows.map(row => row.variant_count > 0
    ? { ...row.data, stock: Number(row.total_units) }
    : row.data
  ).sort((a, b) => Number(a.sortOrder ?? 999999) - Number(b.sortOrder ?? 999999));
}

// Keep original inventory, order history and supplier records intact. Present mixed
// legacy copy under a neutral style name, with a separate customer-facing notice.
function storefrontProduct(product) {
  const name=String(product.name||'').trim();
  const description=String(product.description||'').trim().replace(/^:\s*/,'');
  const legacy=/\bModeCraft\b/i.test(name+' '+description) ||
    (product.id==='mc-prod-f5a1acceed25' && /Maroon Zip-Up Hoodie/i.test(name));
  const result={...product};
  if(legacy){
    result.name=name.replace(/^(?:modecraft|aerlon)\b™?\s*[-–—|:]?\s*/i,'')||name;
    result.labelNote='Earlier branding • This style may carry a ModeCraft label.';
    result.description=description.replace(/\s+by ModeCraft™?\.?$/i,'.')
      .replace(/\s+by ModeCraft™?\./ig,'.').replace(/\bModeCraft\b™?\s*/ig,'')
      .replace(/\s+with subtle collar branding\.$/i,'.').trim();
    if(/modecraft/i.test(product.seoTitle||''))result.seoTitle=result.name;
    if(/modecraft/i.test(product.seoDescription||''))result.seoDescription=result.description;
  }else{
    if(name)result.name=name.replace(/^aerlon™?\s+(?:[—–]\s*)?/i,'AERLON™ ');
    if(description)result.description=description;
  }
  return result;
}

async function readCatalogue(pool) {
  const products = await getProducts(pool);
  const activeProducts = products.filter(product =>
    product && typeof product === "object" && product.active !== false
  );

  const inventoryByProduct = new Map();
  try {
    const variants = await pool.query(
      "SELECT product_id, color, size, quantity FROM inventory_variants ORDER BY color, size"
    );
    for (const row of variants.rows) {
      const productId = String(row.product_id);
      if (!inventoryByProduct.has(productId)) inventoryByProduct.set(productId, []);
      inventoryByProduct.get(productId).push({
        color: row.color,
        size: row.size,
        quantity: Number(row.quantity) || 0
      });
    }
  } catch (inventoryError) {
    // Keep products visible even if the optional inventory query has a
    // temporary/schema problem. Log it so the underlying issue is traceable.
    console.error("Storefront inventory lookup failed; serving products without inventory data:");
  }

  const byId = new Map(activeProducts.map(product => [String(product.id), product]));
  // A product already referenced as a colour child cannot also be a parent.
  // Legacy nested links used to hide both the parent and its child from the
  // storefront. Only root products may own colour links now.
  const referencedAsChild = new Set();
  for (const product of activeProducts) {
    const links = product.colorVariants && typeof product.colorVariants === "object"
      ? product.colorVariants : {};
    for (const linkedId of Object.values(links)) {
      if (linkedId != null && String(linkedId).trim()) referencedAsChild.add(String(linkedId));
    }
  }

  const claimedChildren = new Set();
  const safeLinksByParent = new Map();
  for (const parent of activeProducts) {
    const parentId = String(parent.id);
    const safeLinks = {};
    // Do not allow a legacy child record to hide another product beneath it.
    if (!referencedAsChild.has(parentId)) {
      const rawLinks = parent.colorVariants && typeof parent.colorVariants === "object"
        ? parent.colorVariants : {};
      const parentCategory = normalizeProductFamilyValue(parent.category);
      const parentType = normalizeProductFamilyValue(parent.productType || parent.category);
      for (const [color, rawId] of Object.entries(rawLinks)) {
        const childId = String(rawId);
        const child = byId.get(childId);
        if (!child || childId === parentId || claimedChildren.has(childId)) continue;
        const childCategory = normalizeProductFamilyValue(child.category);
        const childType = normalizeProductFamilyValue(child.productType || child.category);
        const childHasChildren = Object.keys(child.colorVariants || {}).length > 0;
        if (!parentCategory || parentCategory !== childCategory || parentType !== childType || childHasChildren) continue;
        safeLinks[color] = childId;
        claimedChildren.add(childId);
      }
    }
    safeLinksByParent.set(parentId, safeLinks);
  }

  const rawThreshold=Number(process.env.INVENTORY_LOW_STOCK_THRESHOLD??3);
  const lowStockThreshold=Number.isInteger(rawThreshold)&&rawThreshold>=1&&rawThreshold<=100?rawThreshold:3;
  const categories = (await pool.query("SELECT name FROM product_categories ORDER BY name")).rows.map(row => row.name);
  return {
    categories,
    lowStockThreshold,
    products: activeProducts.map(product => ({
      ...storefrontProduct(product),
      colorVariants: safeLinksByParent.get(String(product.id)) || {},
      isColorVariantChild: claimedChildren.has(String(product.id)),
      inventoryVariants: inventoryByProduct.get(String(product.id)) || []
    }))
  };
}

module.exports = { cleanText, normalizeProductFamilyValue, getProducts, readCatalogue, storefrontProduct };
