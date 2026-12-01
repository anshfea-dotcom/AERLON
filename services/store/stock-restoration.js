"use strict";
const {stockContext}=require("./stock-context");
const reject=(message,status=409)=>Object.assign(new Error(message),{status});
// Caller holds the order row lock, and writes its status in the same transaction.
// The independent release-event table protects quantities even if a legacy order
// metadata writer later overwrites JSON. Pre-migration fully released orders
// are recognized via the original stockReleased flag.
async function restoreStock(db,order,{operationId,items=null,reason,actor}){
  const reservations=Array.isArray(order.stockReservations)?order.stockReservations:[];
  if(!reservations.length)return{restored:0,replayed:false};
  const prior=(await db.query("SELECT line_index,quantity,operation_id,reason FROM inventory_release_events WHERE order_id=$1",[order.id])).rows;
  const seen=prior.filter(row=>row.operation_id===operationId);
  const used=new Map();for(const row of prior)used.set(row.line_index,(used.get(row.line_index)||0)+Number(row.quantity));
  if(seen.length){
    if(items){const expected=JSON.stringify([...items].sort((a,b)=>a.lineIndex-b.lineIndex));const original=JSON.stringify(seen.map(row=>({lineIndex:row.line_index,quantity:row.quantity})).sort((a,b)=>a.lineIndex-b.lineIndex));if(expected!==original||seen.some(row=>row.reason!==reason))throw reject("This restoration reference was already used for different items.");}
    return{restored:seen.reduce((sum,row)=>sum+row.quantity,0),replayed:true};
  }
  if(order.stockReleased){if(items)throw reject("Stock has already been restored for this order.");return{restored:0,replayed:true};}
  const available=reservations.map((line,index)=>{
    const original=Number(line.quantity),remaining=original-(used.get(index)||0);
    if(!Number.isSafeInteger(original)||original<1||remaining<0)throw reject("Invalid recorded inventory reservation.");
    return remaining;
  });
  const requested=items??available.flatMap((quantity,lineIndex)=>quantity>0?[{lineIndex,quantity}]:[]);
  const indices=new Set();
  for(const line of requested){
    if(!Number.isInteger(line.lineIndex)||line.lineIndex<0||line.lineIndex>=reservations.length||!Number.isSafeInteger(line.quantity)||line.quantity<1||indices.has(line.lineIndex)||line.quantity>available[line.lineIndex])throw reject("Restoration exceeds the remaining reserved quantity or contains duplicate items.",400);
    indices.add(line.lineIndex);
  }
  if(requested.length)await stockContext(db,reason,actor,order.id);
  let restored=0;
  for(const line of [...requested].sort((a,b)=>String(reservations[a.lineIndex].id).localeCompare(String(reservations[b.lineIndex].id)))){
    const original=reservations[line.lineIndex];
    const result=original.kind==="variant"?await db.query("UPDATE inventory_variants SET quantity=quantity+$2,updated_at=NOW() WHERE id=$1 RETURNING id",[original.id,line.quantity]):original.kind==="product"?await db.query("UPDATE products SET data=jsonb_set(data,'{stock}',to_jsonb(COALESCE((data->>'stock')::int,0)+$2)),updated_at=NOW() WHERE id=$1 RETURNING id",[original.id,line.quantity]):{rowCount:0};
    if(!result.rowCount)throw reject("The original stock variant is missing. Reconcile the stock before retrying.");
    await db.query("INSERT INTO inventory_release_events(order_id,operation_id,line_index,quantity,reason,actor) VALUES($1,$2,$3,$4,$5,$6)",[order.id,operationId,line.lineIndex,line.quantity,reason,actor]);
    available[line.lineIndex]-=line.quantity;restored+=line.quantity;
  }
  order.stockReleased=available.every(quantity=>quantity===0);
  return{restored,replayed:false};
}
module.exports={restoreStock};
