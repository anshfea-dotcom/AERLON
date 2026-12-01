"use strict";
// Local-to-transaction settings are cleared on commit or rollback; pooled
// connections cannot carry the previous actor into another request.
async function stockContext(db,reason,actor,orderId=""){
 await db.query("SELECT set_config('aerlon.stock_reason',$1,true),set_config('aerlon.stock_actor',$2,true),set_config('aerlon.stock_order',$3,true)",[String(reason),String(actor||"system"),String(orderId||"")]);
}
module.exports={stockContext};
