// Only expose derivatives generated for the current product and exact source URL.
const photoIndex = require('./photo-index.json');
function catalogueAssets(product) {
  const photos = [product.image,...(Array.isArray(product.images) ? product.images : [])];
  return Object.fromEntries(photos.filter(url => typeof url === 'string' && Object.hasOwn(photoIndex,url))
    .map(url => [url,photoIndex[url]]));
}

function cleanText(value, max = 300) {
  return typeof value === "string"
    ? value.trim().slice(0, max)
    : "";
}

function normalizeProductFamilyValue(value) {
  return cleanText(value, 100).replace(/\s+/g, " ").toLocaleLowerCase("en-US");
}

async function getProducts(pool, ids) {
  const result = Array.isArray(ids)
    ? await pool.query("SELECT data FROM products WHERE id=ANY($1::text[])", [ids])
    : await pool.query("SELECT data FROM products ORDER BY updated_at DESC");

  return result.rows.map(row => row.data).sort((a, b) => Number(a.sortOrder ?? 999999) - Number(b.sortOrder ?? 999999));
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
  // Avoid a fixed image count. Gallery order and the number of earlier images can change.
  if (!result.labelNote && Array.isArray(result.images) && result.images.includes('https://i.ibb.co/6RRXtRBB/file-00000000d15c8211822a238bacef593e.png')) {
    result.labelNote='Earlier photography • Gallery photos show our previous ModeCraft branding. Please confirm the label with us if it matters to you.';
  }
  return result;
}

async function readCatalogue(pool) {
  const [products, categoryResult, inventoryResult] = await Promise.all([
    getProducts(pool),
    pool.query("SELECT name FROM product_categories ORDER BY name"),
    pool.query("SELECT product_id, color, size, quantity FROM inventory_variants ORDER BY color, size").catch(() => null)
  ]);
  const activeProducts = products.filter(product =>
    product && typeof product === "object" && product.active !== false
  );

  const inventoryByProduct = new Map();
  let inventoryAvailable = true;
  try {
    if (!inventoryResult) throw new Error("Inventory unavailable");
    const variants = inventoryResult;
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
    inventoryAvailable = false;
    inventoryByProduct.clear();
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

  const lowStockThreshold=require("../store/stock-policy").lowStockThreshold();
  function inventoryFor(product) {
    const rows = inventoryByProduct.get(String(product.id)) || [];
    // A zero fallback protects older clients during an outage without any stock writes.
    if (!inventoryAvailable) return {inventoryState:"unavailable", inventoryVariants:[], stock:0};
    if (!rows.length) return {inventoryState:"pooled", inventoryVariants:[]};
    return {inventoryState:"tracked", inventoryVariants:rows, stock:rows.reduce((sum,v)=>sum+v.quantity,0)};
  }
  const categories = categoryResult.rows.map(row => row.name);
  return {
    categories,
    lowStockThreshold,
    products: activeProducts.map(product => ({
      ...storefrontProduct(product),
      photoAssets: catalogueAssets(product),
      colorVariants: safeLinksByParent.get(String(product.id)) || {},
      isColorVariantChild: claimedChildren.has(String(product.id)),
      ...inventoryFor(product)
    }))
  };
}

// Version exactly the public payload. No user-specific fields or shared
// response cache. Stock or catalogue edits invalidate even within one second.
function catalogueResponse(data, known) {
  const revision = require("node:crypto").createHash("sha256")
    .update(JSON.stringify(data)).digest("hex");
  return known === revision ? {unchanged:true,revision} : {...data,revision};
}
module.exports = { catalogueResponse, cleanText, normalizeProductFamilyValue, getProducts, readCatalogue, storefrontProduct };
