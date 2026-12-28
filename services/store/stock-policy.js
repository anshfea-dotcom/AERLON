"use strict";
function lowStockThreshold() {
  const raw = Number(process.env.INVENTORY_LOW_STOCK_THRESHOLD ?? 3);
  return Number.isInteger(raw) && raw >= 1 && raw <= 100 ? raw : 3;
}
function variantSku(id, sku) {
  return String(sku || "").trim() || "AER-" + String(id);
}
async function adminProducts(pool, products) {
  const result = await pool.query("SELECT product_id, SUM(quantity) AS units FROM inventory_variants GROUP BY product_id");
  const totals = new Map(result.rows.map(row => [String(row.product_id), Number(row.units)]));
  return products.map(p => {
    const key = String(p.id);
    return totals.has(key) ? {...p, stock:totals.get(key), inventoryState:"tracked"} : {...p, inventoryState:"pooled"};
  });
}
module.exports = {lowStockThreshold, variantSku, adminProducts};
