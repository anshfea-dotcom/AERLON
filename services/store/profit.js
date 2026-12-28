"use strict";
const crypto=require("node:crypto");
const monthlySQL=`
 WITH delivered AS (
   SELECT o.id,o.data,(
     SELECT min(h->>'at') FROM jsonb_array_elements(
       CASE WHEN jsonb_typeof(o.data->'statusHistory')='array' THEN o.data->'statusHistory' ELSE '[]'::jsonb END
     ) h WHERE h->>'status'='delivered'
     AND h->>'at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
   ) AS stamp
   FROM orders o WHERE o.data->>'orderStatus'='delivered' AND o.data->>'paymentStatus'='paid'
 ), bounds AS (
   SELECT ($1||'-01')::date AS first
 ), period AS (
   SELECT to_char(first::timestamp-interval '330 minutes','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS lo,
          to_char(first::timestamp+interval '1 month'-interval '330 minutes','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS hi FROM bounds
 )
 SELECT (SELECT count(*) FROM delivered WHERE stamp IS NULL)::int AS undated,
   (SELECT count(DISTINCT order_id) FROM inventory_release_events,bounds WHERE reason='rto_received'
     AND created_at >= first::timestamp AT TIME ZONE 'Asia/Kolkata'
     AND created_at < (first+interval '1 month') AT TIME ZONE 'Asia/Kolkata')::int AS rtos,
   (SELECT jsonb_agg(jsonb_build_object('id',id,'total',data->'total','discount',data->'discount',
      'items',data->'items','refund',data->'refundStatus') ORDER BY id)
    FROM delivered,period WHERE stamp>=lo AND stamp<hi) AS sales,
   (SELECT data FROM store_settings WHERE key='owner-pnl:'||$1) AS saved`;
const categories=["refunds","tax","packing","shipping","rto","fees","marketing","overhead","other"];
const validMonth=m=>typeof m==="string"&&/^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(m);
function paise(value){
  if(!["string","number"].includes(typeof value)||!/^\d{1,10}(?:\.\d{1,2})?$/.test(String(value)))return null;
  return Math.round(Number(value)*100);
}
function prepare({sales,rtos,undated,saved},month){
  const items=new Map();
  let gross=0,discount=0,returns=0,issues=0;
  for(const order of sales||[]){
    const amount=paise(order.total);
    if(amount===null||!Array.isArray(order.items)||!order.items.length){issues++;continue}
    gross+=amount;
    discount+=paise(order.discount)??0;
    for(const i of order.items){
      const qty=Number(i?.quantity),cancelled=Number(i?.cancelledQuantity??0),returned=Number(i?.returnedQuantity??0);
      if(!i?.id||![qty,cancelled,returned].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=100000)||!qty||qty<cancelled+returned){issues++;continue}
      returns+=returned;
      const units=qty-cancelled-returned;
      if(!units)continue;
      const id=String(i.id);
      const row=items.get(id)||{id,name:String(i.name||id),units:0};
      row.units+=units;
      items.set(id,row);
    }
  }
  const basis=crypto.createHash("sha256").update(JSON.stringify([sales,rtos])).digest("hex");
  const costs=new Map((saved?.units||[]).map(x=>[x.id,x.cost]));
  return {month,gross,discount,returns,issues,undated,rtos,count:sales?.length||0,
    basis,revision:saved?.revision||0,changed:!!saved&&saved.basis!==basis,
    expenses:saved?.expenses||{},products:[...items.values()].map(i=>({...i,cost:costs.get(i.id)??null}))};
}
function normalize(body,report){
  const amounts=body.expenses;
  if(!amounts||!Array.isArray(body.units)||body.units.length!==report.products.length)return null;
  const expenses={},units=[];
  for(const key of categories){
    const v=amounts[key];
    if(v!==null&&paise(v)===null)return null;
    expenses[key]=v===null?null:paise(v);
  }
  for(const [index,row] of report.products.entries()){
    const entry=body.units[index];
    if(entry?.id!==row.id||(entry.cost!==null&&paise(entry.cost)===null))return null;
    units.push({id:row.id,cost:entry.cost===null?null:paise(entry.cost)});
  }
  return {expenses,units,revision:report.revision+1,basis:report.basis};
}
const upsert=`INSERT INTO store_settings AS s (key,data,updated_at)
  VALUES ($1,$2::jsonb,NOW()) ON CONFLICT (key) DO UPDATE SET data=EXCLUDED.data,updated_at=NOW()
  WHERE (s.data->>'revision')::int=$3 RETURNING key`;
function register(app,{pool,requireAdmin,requireOwner,audit}){
  const path="/api/admin/monthly-profit";
  const read=async month=>(await pool.query(monthlySQL,[month])).rows[0];
  const conflict=res=>res.status(409).json({error:"Orders or costs changed. Reload the month before saving."});
  app.get(path,requireAdmin,requireOwner,async(req,res,next)=>{
    try{
      const {month}=req.query;
      if(!validMonth(month))return res.status(400).json({error:"Choose a valid month."});
      res.set("Cache-Control","private, no-store").json(prepare(await read(month),month));
    }catch(e){next(e)}
  });
  app.put(path,requireAdmin,requireOwner,async(req,res,next)=>{
    try{
      const body=req.body||{},month=body.month;
      if(!validMonth(month))return res.status(400).json({error:"Choose a valid month."});
      const source=await read(month),report=prepare(source,month);
      if(body.revision!==report.revision||body.basis!==report.basis)return conflict(res);
      const saved=normalize(body,report);
      if(!saved)return res.status(400).json({error:"Enter non-negative rupees with up to two decimal places or leave costs blank."});
      const updated=await pool.query(upsert,["owner-pnl:"+month,JSON.stringify(saved),report.revision]);
      if(!updated.rowCount)return conflict(res);
      await audit(req.adminSession,"finance.month_saved",{month,revision:saved.revision});
      res.set("Cache-Control","private, no-store").json(prepare({...source,saved},month));
    }catch(e){next(e)}
  });
}
module.exports=Object.assign(register,{prepare,normalize,monthlySQL,validMonth,paise});
