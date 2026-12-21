"use strict";
const kinds = ["visit","product","size","bag","checkout","confirmation","empty","emptyExit","support","photoError","photoRetry"];
// Known keys only. Lock counter rows in the same order for concurrent batches.
const increment = `
 INSERT INTO store_settings AS s(key,data)
 SELECT 'journey:' || (now() AT TIME ZONE 'Asia/Kolkata')::date::text || ':' || kind,
        '{"count":1}'::jsonb
 FROM unnest($1::text[]) AS k(kind) ORDER BY kind
 ON CONFLICT (key) DO UPDATE SET
 data=jsonb_build_object('count',(s.data->>'count')::bigint+1), updated_at=now()`;

const report = `
 WITH dates AS (
 SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS today, $1::int AS days
 ), windows AS (
 SELECT today-days*n+1 AS first_day,today-days*(n-1) AS last_day
 FROM dates CROSS JOIN generate_series(1,2) AS n
 ), placed AS (
 SELECT id, created_at, (created_at AT TIME ZONE 'Asia/Kolkata')::date AS day,
 data->>'orderStatus' AS status, data->>'paymentMethod'='COD' AS cod,
 data->>'paymentStatus'='paid' AS paid, (data->>'total')::numeric AS amount,
 coalesce((data->>'discount')::numeric,0) AS discount,
 right(regexp_replace(data#>>'{customer,phone}','[^0-9]','','g'),10) AS phone
 FROM orders WHERE data->>'orderStatus' IN ('received','confirmed','processing','shipped','delivered','cancelled')
 ), delivered AS (
 SELECT id,row_number() OVER(PARTITION BY phone ORDER BY created_at,id) AS purchase
 FROM placed WHERE status='delivered' AND length(phone)=10
 ), releases AS (
 SELECT order_id, bool_or(reason='rto_received') AS rto,
 sum(quantity) FILTER(WHERE reason='return_received') AS units
 FROM inventory_release_events WHERE reason IN ('return_received','rto_received') GROUP BY order_id
 ), counters AS (
 SELECT split_part(key,':',2) AS day,split_part(key,':',3) AS kind,(data->>'count')::bigint AS hits
 FROM store_settings WHERE key LIKE 'journey:%'
 )
 SELECT first_day::text AS start,last_day::text AS finish,
 (SELECT min(day) FROM counters WHERE kind='visit') AS baseline,
 (SELECT jsonb_object_agg(kind,hits) FROM (
 SELECT kind,sum(hits) AS hits FROM counters WHERE day BETWEEN first_day::text AND last_day::text GROUP BY kind
 ) totals) AS events,
 count(p.id)::int AS placed,
 count(*) FILTER(WHERE status='cancelled')::int AS cancelled,
 count(*) FILTER(WHERE status='delivered')::int AS delivered,
 count(*) FILTER(WHERE paid AND status='delivered')::int AS settled,
 coalesce(sum(amount) FILTER(WHERE paid AND status='delivered'),0) AS gross,
 coalesce(sum(discount) FILTER(WHERE paid AND status='delivered'),0) AS discounts,
 count(*) FILTER(WHERE cod)::int AS cod,
 count(*) FILTER(WHERE cod AND rto)::int AS rto,
 coalesce(sum(units),0)::int AS returns,
 count(DISTINCT phone) FILTER(WHERE purchase IS NOT NULL)::int AS buyers,
 count(DISTINCT phone) FILTER(WHERE purchase>1)::int AS repeat
 FROM windows LEFT JOIN placed p ON p.day BETWEEN first_day AND last_day
 LEFT JOIN delivered d ON d.id=p.id LEFT JOIN releases r ON r.order_id=p.id
 GROUP BY first_day,last_day ORDER BY first_day DESC`;

function register(app,{pool,requireAdmin,requirePermission}) {
  const {rateLimit}=require("express-rate-limit");
  app.post("/api/storefront/insights",rateLimit({windowMs:60000,limit:60}),async(req,res,next)=>{
    if(req.get("sec-fetch-site")!=="same-origin" || !req.is("application/json")) return res.sendStatus(403);
    const events=req.body?.events;
    if(!Array.isArray(events)||!events.length||events.length>kinds.length||
       events.some(e=>!kinds.includes(e))||new Set(events).size!==events.length) return res.sendStatus(400);
    try {
      await pool.query(increment,[events]);
      res.status(204).end();
    } catch(e){next(e);}
  });
  app.get("/api/admin/insights",requireAdmin,requirePermission("analytics.view"),async(req,res,next)=>{
    const days=Number(req.query.days??30);
    if(![1,7,30,90].includes(days)) return res.sendStatus(400);
    try {
      const {rows}=await pool.query(report,[days]);
      res.set("Cache-Control","private, no-store").json({periods:rows});
    } catch(e){next(e);}
  });
}
module.exports=Object.assign(register,{report,increment});
