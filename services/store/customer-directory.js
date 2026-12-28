"use strict";

// A name on a parcel is not a profile edit. Only join a complete contact
// pair and never send individual addresses or item lists with the index.
const sameContact = String.raw`btrim(c.email) <> '' AND btrim(c.phone) <> ''
 AND lower(btrim(o.data#>>'{customer,email}'))=lower(btrim(c.email))
 AND btrim(o.data#>>'{customer,phone}')=btrim(c.phone)`;
const pageSql = `WITH page AS (
  SELECT id, name, email, phone, created_at FROM customers
  WHERE ($1::text='' OR strpos(lower(concat_ws(' ',name,email,phone)),lower($1))>0)
  AND ($2::text='' OR (created_at,id)<(SELECT created_at,id FROM customers WHERE id=$2))
  ORDER BY created_at DESC,id DESC LIMIT 51
)
SELECT c.id,c.name,c.email,c.phone,c.created_at AS "createdAt",
 count(o.id)::int AS "orderCount",
 coalesce(sum(CASE WHEN o.data->>'paymentStatus'='paid'
  AND o.data->>'total' ~ '^[0-9]+([.][0-9]+)?$' THEN (o.data->>'total')::numeric ELSE 0 END),0) AS "totalSpent"
FROM page c LEFT JOIN orders o ON @CONTACT@
GROUP BY c.id,c.name,c.email,c.phone,c.created_at ORDER BY c.created_at DESC,c.id DESC`.replace('@CONTACT@',sameContact);

const detailSql = `SELECT o.id, o.data->>'createdAt' AS "createdAt",
 o.data->>'total' AS total, o.data->>'paymentMethod' AS "paymentMethod",
 o.data->>'paymentStatus' AS "paymentStatus", o.data->>'orderStatus' AS "orderStatus",
 o.data#>>'{customer,address}' AS address, o.data#>>'{customer,city}' AS city,
 o.data#>>'{customer,postalCode}' AS "postalCode", o.data->'items' AS items
FROM customers c JOIN orders o ON @CONTACT@
WHERE c.id=$1 AND ($2::text='' OR (o.created_at,o.id)<(SELECT created_at,id FROM orders WHERE id=$2))
ORDER BY o.created_at DESC,o.id DESC LIMIT 51`.replace('@CONTACT@',sameContact);

const token = value=>typeof value==='string'?value.trim().slice(0,128):'';
function slice(rows,key){
  return {[key]:rows.slice(0,50),next:rows.length>50?rows[49].id:null};
}
module.exports = function directory(app,{pool,requireAdmin,requirePermission}){
  const allowed=requirePermission("customers.view");
  const list=async(req,res,next)=>{
    try {
      const q=typeof req.body?.search==="string"?req.body.search.trim().slice(0,254):"";
      const response=await pool.query(pageSql,[q,token(req.body?.after)]);
      res.json(slice(response.rows,"customers"));
    } catch(error){next(error);}
  };
  app.get("/api/admin/customers",requireAdmin,allowed,list);
  // Search terms can include phone numbers and should stay out of request URLs.
  app.post("/api/admin/customers/search",requireAdmin,allowed,list);
  app.get("/api/admin/customers/:id/orders",requireAdmin,allowed,async(req,res,next)=>{
    try {
      const response=await pool.query(detailSql,[token(req.params.id),token(req.query?.after)]);
      res.json(slice(response.rows,"orders"));
    } catch(error){next(error);}
  });
};

