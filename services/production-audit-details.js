"use strict";

// An audit entry identifies the action, authenticated actor and affected records.
// Never copy arbitrary input, credentials, contacts, references or provider payloads.
const ids = new Set(["id","staffId","orderId","productId","variantId","warehouseId","bannerId","product_id","variant_id"]);
const values = new Set(["quantity","count","updated","amount","total","discountValue","active","enabled","passwordChanged","columns","links","restored","created","scanned","alerts"]);
const enums = {
  role: new Set(["owner","manager","staff","system"]),
  method: new Set(["COD","Razorpay","GIFT"]),
  discountType: new Set(["percent","fixed"]),
  format: new Set(["json"])
};
function safeAuditDetails(details) {
  const result = {};
  for (const [key,value] of Object.entries(details || {})) {
    if (ids.has(key) && (typeof value === "string" || typeof value === "number") && /^[a-z0-9_-]{1,80}$/i.test(String(value))) result[key] = value;
    else if (values.has(key) && (typeof value === "boolean" || Number.isFinite(value))) result[key] = value;
    else if (Object.hasOwn(enums,key) && enums[key].has(value)) result[key] = value;
  }
  return result;
}
module.exports = { safeAuditDetails };
