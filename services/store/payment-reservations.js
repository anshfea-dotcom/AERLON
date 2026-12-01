"use strict";
const {restoreStock}=require("./stock-restoration");
const {confirmCapturedPayment}=require("./payment");
// A failed attempt may be retried; check the gateway before releasing a hold.
async function expireOrder(pool,gateway,localId,now=new Date()){
  const initial=(await pool.query("SELECT data FROM orders WHERE id=$1",[localId])).rows[0]?.data;
  if(!initial||initial.orderStatus!=="awaiting_payment"||initial.paymentStatus!=="created"||!initial.reservationExpiresAt||new Date(initial.reservationExpiresAt)>now)return false;
  const gatewayOrder=await gateway.orders.fetch(initial.razorpayOrderId);
  const result=await gateway.orders.fetchPayments(initial.razorpayOrderId);
  if(gatewayOrder?.id!==initial.razorpayOrderId||!Array.isArray(result?.items)||Number(result.count)!==result.items.length)return false;
  const captured=result.items.find(p=>p.status==="captured"&&p.order_id===initial.razorpayOrderId);
  if(captured){await confirmCapturedPayment(pool,captured);return false;}
  if(!["created","attempted"].includes(gatewayOrder.status)||Number(gatewayOrder.amount_paid)!==0||result.items.some(p=>p.status!=="failed"||p.order_id!==initial.razorpayOrderId))return false;
  const db=await pool.connect();
  try{
    await db.query("BEGIN");
    const order=(await db.query("SELECT data FROM orders WHERE id=$1 FOR UPDATE",[localId])).rows[0]?.data;
    if(!order||order.orderStatus!=="awaiting_payment"||order.paymentStatus!=="created"||order.razorpayOrderId!==initial.razorpayOrderId||!order.reservationExpiresAt||new Date(order.reservationExpiresAt)>now){await db.query("ROLLBACK");return false;}
    await restoreStock(db,order,{operationId:"payment-expired",reason:"payment_reservation_expired",actor:"payment_reconciler"});
    Object.assign(order,{orderStatus:"cancelled",paymentStatus:"expired",cancellationReason:"Unpaid payment reservation expired",updatedAt:now.toISOString(),reservationReleasedAt:now.toISOString()});
    order.statusHistory=[...(order.statusHistory||[]),{status:"cancelled",reason:order.cancellationReason,at:order.updatedAt,by:"payment_reconciler"}];
    await db.query("UPDATE orders SET data=$2::jsonb,updated_at=NOW() WHERE id=$1",[order.id,JSON.stringify(order)]);
    await db.query("COMMIT");return true;
  }catch(error){await db.query("ROLLBACK").catch(()=>{});throw error;}finally{db.release();}
}
function start(pool){
  if(!process.env.RAZORPAY_KEY_ID||!process.env.RAZORPAY_KEY_SECRET)return()=>{};
  const Razorpay=require("razorpay");
  const gateway=new Razorpay({key_id:process.env.RAZORPAY_KEY_ID,key_secret:process.env.RAZORPAY_KEY_SECRET});
  let running=false;
  const tick=async()=>{if(running)return;running=true;try{
    const now=new Date();
    const rows=(await pool.query("SELECT id FROM orders WHERE data->>'paymentStatus'='created' AND data->>'orderStatus'='awaiting_payment' AND data->>'reservationExpiresAt'<=$1 ORDER BY data->>'reservationExpiresAt' LIMIT 25",[now.toISOString()])).rows;
    for(const row of rows){try{await expireOrder(pool,gateway,row.id,now);}catch{console.warn("Payment reservation reconciliation deferred.");}}
  }catch{console.warn("Payment reservation scan unavailable.");}finally{running=false;}};
  const timer=setInterval(tick,60000);timer.unref?.();tick();return()=>clearInterval(timer);
}
module.exports={expireOrder,start};
