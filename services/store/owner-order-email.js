"use strict";
const photos = require("../catalogue/photo-index.json");
const shop = "https://aerlon.in";
const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({
  "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
})[c]);
const clean = value => String(value ?? "").replace(/\s+/g, " ").trim();
const money = value => Number.isFinite(value) ? "₹" + value.toLocaleString("en-IN", {maximumFractionDigits:2}) : "—";

// Only use catalogue photos, never an image URL from a checkout request.
function thumbnail(source) {
  if (typeof source !== "string" || source.length > 512) return null;
  if (Object.hasOwn(photos, source)) return shop + "/assets/images/catalogue/" + photos[source] + "-160.webp";
  if (/^https:\/\/i\.ibb\.co\/[a-z0-9]+\/[\w.-]+\.(png|webp|jpe?g)$/i.test(source)) return source;
  const path = source.startsWith(shop + "/") ? source.slice(shop.length) : source;
  if (/^\/(product-media|assets\/images(?:\/[\w-]+)*)\/[\w.-]+\.(png|webp|jpe?g)$/i.test(path)) return shop + path;
  return null;
}

async function ownerDetails(pool, id) {
  const {rows} = await pool.query("SELECT data FROM orders WHERE id=$1", [id]);
  const order = rows[0]?.data;
  if (!order || order.archivedAt || order.id !== id) return null;
  const items = Array.isArray(order.items) ? order.items.filter(Boolean) : [];
  const ids = [...new Set(items.map(item => String(item.id)))];
  const images = new Map();
  if (ids.length) {
    const products = await pool.query(
      "SELECT id, data->>'image' AS image, data->'images'->>0 AS first_image FROM products WHERE id=ANY($1::text[])", [ids]);
    for (const p of products.rows) images.set(p.id, thumbnail(p.image) || thumbnail(p.first_image));
  }
  return render(order, items, images);
}

function addressLines(c) {
  // Checkout also stores a combined address containing the state and landmark.
  const street = clean(c.street);
  const lines = street ? [[c.house, street].map(clean).filter(Boolean).join(", "), clean(c.landmark)] : [clean(c.address || c.house)];
  const existing = lines.join(", ").toLowerCase().split(/,\s*/);
  const locality = [c.city, c.state].map(clean).filter(v => v && !existing.includes(v.toLowerCase()));
  lines.push([locality.join(", "), clean(c.postalCode)].filter(Boolean).join(" · "));
  return lines.filter(Boolean);
}

function render(order, items, images) {
  const c = order.customer || {};
  const name = clean(c.name) || "Name unavailable";
  const phone = clean(c.phone) || "Number unavailable";
  const dial = /^[6-9]\d{9}$/.test(phone) ? "+91" + phone : /^\+\d{8,15}$/.test(phone) ? phone : "";
  const contact = dial ? `<a href="tel:${dial}" style="color:#184e78;text-decoration:underline">${escape(phone)}</a>` : escape(phone);
  const address = addressLines(c);
  if (!address.length) address.push("Address unavailable");
  const date = new Date(order.createdAt);
  const placed = Number.isFinite(date.getTime()) ? date.toLocaleString("en-IN", {
    timeZone:"Asia/Kolkata", day:"numeric", month:"short", year:"numeric", hour:"numeric", minute:"2-digit", hour12:true
  }) + " IST" : "";
  const method = order.paymentMethod === "COD" ? "Cash on delivery" : order.paymentMethod === "GIFT" ? "Gift card" : clean(order.paymentMethod);
  const payment = [method, clean(order.paymentStatus).replaceAll("_"," ")].filter(Boolean).join(" · ");
  const lines = items.map(item => {
    const title = clean(item.name) || "Product";
    const variant = [clean(item.color), item.size && "Size " + clean(item.size), "Qty " + (item.quantity ?? "—")].filter(Boolean).join(" · ");
    const amount = money(item.unitPrice * item.quantity);
    const image = images.get(String(item.id));
    const icon = image ? `<img src="${escape(image)}" width="56" height="70" alt="${escape(title)}" style="display:block;object-fit:cover;border-radius:6px;font-size:10px">` : "A&#8482;";
    return {
      text: [title, variant, amount].join(" / "),
      html: `<tr><td width="56" style="padding:8px 0"><div style="background:#edf1f4;color:#617085;border-radius:6px;text-align:center;line-height:${image ? 1.2 : "70px"}">${icon}</div></td>
      <td style="padding:8px 0 8px 14px;font-size:15px;line-height:21px;overflow-wrap:anywhere;word-break:break-word"><strong>${escape(title)}</strong><br><span style="font-size:13px;color:#53647a">${escape(variant)}</span><br>${amount}</td></tr>`
    };
  });
  const costs = [];
  if (Number.isFinite(order.subtotal)) costs.push(["Subtotal", money(order.subtotal)]);
  if (order.discount > 0) costs.push(["Discount", "−" + money(order.discount)]);
  if (Number.isFinite(order.shipping)) costs.push(["Shipping", order.shipping ? money(order.shipping) : "Free"]);
  const table = 'role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed"';
  const label = "font-size:11px;font-weight:bold;letter-spacing:1.5px;color:#785c36;line-height:18px";
  const html = `<div style="font-size:14px;line-height:22px;color:#152b43;overflow-wrap:anywhere;word-break:break-word">
    <div style="${label}">ORDER NO.</div>
    <strong style="font-size:16px;word-break:break-all">${escape(order.id)}</strong><br>
    <span style="font-size:13px;color:#53647a">${escape(placed)}</span>
    <table ${table}><tr><td style="padding:16px 0 18px">
    <div style="background:#eef3f7;border-radius:8px;padding:16px;font-size:15px;line-height:23px">
      <div style="${label}">CUSTOMER</div><strong style="font-size:17px">${escape(name)}</strong><br>${contact}
      <div style="${label};padding-top:12px">DELIVERY ADDRESS</div>${address.map(escape).join("<br>")}
    </div></td></tr></table>
    <div style="${label}">ORDER ITEMS</div>
    <table ${table}>${lines.map(l => l.html).join("")}</table>
    <div style="margin-top:10px;padding-top:12px;border-top:1px solid #d8e1ea">
    <table ${table}>${costs.map(([key,value]) => `<tr style="font-size:14px;line-height:23px;color:#53647a"><td>${key}</td><td align="right">${value}</td></tr>`).join("")}
    <tr style="font-size:18px;line-height:32px;font-weight:bold"><td>Order total</td><td align="right">${money(order.total)}</td></tr></table>
    ${escape(payment)}</div></div>`;
  const text = [placed, "", "Customer: " + name, "Phone: " + phone, "Delivery address:", ...address,
    "", "Order items", ...lines.map(l => l.text), "", ...costs.map(pair => pair.join(": ")),
    "Order total: " + money(order.total), payment].join("\n");
  return {html, text};
}
module.exports = {ownerDetails, escape};
