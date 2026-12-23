const { orderEmail } = require("./email-branding");
const VALID_ORDER_STATUSES = new Set([
  "received",
  "confirmed",
  "processing",
  "shipped",
  "delivered",
  "cancelled",
  "awaiting_payment"
]);

module.exports = function registerOrderManagement(app, { requireAdmin, requirePermission, getOrders, pool, requireOwner, getOrder, putOrder, audit, cleanText, can, defer }) {
  app.get(
    "/api/admin/orders",
    requireAdmin,
    requirePermission("orders.view"),
    async (req, res, next) => {
      try {
        const orders = await getOrders();
        const includeArchived = req.query?.includeArchived === "true";
        const visibleOrders = (includeArchived ? orders : orders.filter(order => !order.archivedAt))
          .map(order => req.adminSession?.role === "owner" ? order : ({
              ...order,
              customer: order.customer ? { name: order.customer.name || "Customer", pinNeedsReview:!!order.customer.pinNeedsReview, cityNeedsReview:!!order.customer.cityNeedsReview, email: "", phone: "", address: "", city: "", postalCode: "" } : order.customer
            }));
        res.json({ orders: visibleOrders });
      } catch (error) {
        next(error);
      }
    }
  );

  // Only authorized viewers of a specific order may retrieve its catalogue photo references.
  app.get("/api/admin/orders/:id/photos", requireAdmin, requirePermission("orders.view"), async (req, res, next) => {
    try {
      const order = await getOrder(req.params.id);
      if (!order || (order.archivedAt && req.adminSession?.role !== "owner")) return res.status(404).json({error:"Order not found."});
      const ids = [...new Set((order.items || []).map(item => item.id).filter(id => typeof id === "string"))];
      const result = ids.length ? await pool.query("SELECT id, data->>'image' AS image, data->'images'->>0 AS first_image FROM products WHERE id=ANY($1::text[])", [ids]) : {rows:[]};
      const photos = result.rows.map(p => ({id:p.id, image:[p.image,p.first_image].find(value => typeof value === "string" && (/^https:\/\/[^\s]+$/i.test(value) || /^\/(?![\/\\])[^\s\\]+$/.test(value))) || null}));
      res.set("Cache-Control","private, no-store");
      res.json({photos});
    } catch(error) { next(error); }
  });

  app.get(
    "/api/admin/customers",
    requireAdmin,
    requirePermission("customers.view"),
    async (_req, res, next) => {
      try {
        const result = await pool.query(
          "SELECT id, name, email, phone, created_at FROM customers ORDER BY created_at DESC LIMIT 1000"
        );
        const orders = await getOrders();
        // Directory reads never change identity. Shared or blank contact
        // fields must not pull a different person's order into this history.
        const key = ({email,phone}) => {
          const a=String(email || "").trim().toLowerCase();
          const b=String(phone || "").trim();
          return a && b ? JSON.stringify([a,b]) : null;
        };
        const histories = new Map();
        for (const order of orders) {
          const k=key(order.customer || {});
          if (!k) continue;
          if (!histories.has(k)) histories.set(k, []);
          histories.get(k).push(order);
        }
        const customers = result.rows.map(row => {
          const history = (histories.get(key(row)) || []).map(order => ({
            id: order.id,
            createdAt: order.createdAt,
            total: Number(order.total || 0),
            paymentMethod: order.paymentMethod || "—",
            paymentStatus: order.paymentStatus || "pending",
            orderStatus: order.orderStatus || "received",
            address: order.customer?.address || "",
            city: order.customer?.city || "",
            postalCode: order.customer?.postalCode || "",
            items: Array.isArray(order.items) ? order.items : []
          }));
          return {
            id: row.id,
            name: row.name,
            email: row.email,
            phone: row.phone,
            createdAt: row.created_at,
            orderCount: history.length,
            totalSpent: history.filter(o => o.paymentStatus === "paid").reduce((sum, o) => sum + Number(o.total || 0), 0),
            orders: history
          };
        });
        res.json({ customers });
      } catch (error) {
        next(error);
      }
    }
  );


  app.patch("/api/admin/orders/:id/archive", requireAdmin, requireOwner, async (req, res, next) => {
    try {
      const order = await getOrder(req.params.id);
      if (!order) return res.status(404).json({ error: "Order not found." });
      const restore = req.body?.restore === true;
      if (restore) { delete order.archivedAt; delete order.archivedBy; }
      else { order.archivedAt = new Date().toISOString(); order.archivedBy = req.adminSession.username; }
      order.updatedAt = new Date().toISOString();
      await putOrder(order);
      await audit(req.adminSession, restore ? "order.restored" : "order.archived", { orderId: order.id });
      res.json({ ok: true, order });
    } catch (error) { next(error); }
  });

  app.patch(
    "/api/admin/orders/:id",
    requireAdmin,
    requirePermission("orders.update"),
    async (req, res, next) => {
      let client;
      try {
        const status = cleanText(req.body?.orderStatus, 40);
        const reason = cleanText(req.body?.cancellationReason, 300);

        if (!VALID_ORDER_STATUSES.has(status)) {
          return res.status(400).json({ error: "Invalid order status." });
        }

        if (
          status === "cancelled" &&
          !can(req.adminSession, "orders.cancel")
        ) {
          return res.status(403).json({
            error: "Only owners and managers can cancel orders."
          });
        }

        if (status === "cancelled" && !reason) {
          return res.status(400).json({
            error: "Enter a cancellation reason."
          });
        }

        client = await pool.connect();
        await client.query('BEGIN');
        const locked = await client.query('SELECT data FROM orders WHERE id=$1 FOR UPDATE', [req.params.id]);
        const order = locked.rows[0]?.data || null;

        if (!order) {
          await client.query("ROLLBACK");
          return res.status(404).json({ error: "Order not found." });
        }

        if (
          ["delivered", "cancelled"].includes(order.orderStatus) &&
          status !== order.orderStatus
        ) {
          await client.query("ROLLBACK");
          return res.status(409).json({
            error: "Delivered or cancelled orders cannot be reopened."
          });
        }

        if (!Array.isArray(order.statusHistory)) {
          order.statusHistory = [];
        }

        order.statusHistory.push({
          status,
          reason: status === "cancelled" ? reason : "",
          by: req.adminSession.username,
          at: new Date().toISOString()
        });

        const previousStatus = order.orderStatus;
        const newlyShipped = status === "shipped" && order.orderStatus !== "shipped" && !order.shipmentDispatched && order.orderStatus !== "delivered" && (order.paymentStatus === "paid" || order.paymentMethod === "COD");
        if(status==="shipped"||order.orderStatus==="shipped"||order.orderStatus==="delivered")order.shipmentDispatched=true;
        order.orderStatus = status;
        if (status === "cancelled") order.cancellationReason = reason;
        order.updatedAt = new Date().toISOString();


        if (status==="cancelled" && !order.shipmentDispatched) await require("./stock-restoration").restoreStock(client,order,{operationId:"full-cancel",reason:"order_cancelled",actor:req.adminSession.username});
        await client.query("UPDATE orders SET data=$2::jsonb,updated_at=NOW() WHERE id=$1", [order.id, JSON.stringify(order)]);
        if(previousStatus!==status && ["confirmed","processing","shipped","delivered","cancelled"].includes(status)) await require("./order-alerts").enqueue(client,order.id,"status_"+status);
        await client.query("COMMIT");
        client.release(); client = null;
        if(defer) defer(()=>require("./order-alerts").drain(pool,can,order.id));

        await audit(req.adminSession, "order.status.updated", {
          orderId: order.id,
          status
        });

        const responseOrder = req.adminSession.role === "owner" ? order : {
          ...order,
          customer: order.customer ? { name: order.customer.name || "Customer", email: "", phone: "", address: "", city: "", postalCode: "" } : order.customer
        };
        res.json({ ok: true, order: responseOrder });
        if (newlyShipped) void orderEmail(order, true).catch(() => console.warn("Shipping email unavailable."));
      } catch (error) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        next(error);
      } finally { client?.release(); }
    }
  );

  // Explicitly receive sellable merchandise back into inventory. A delivery
  // failure alone does not prove the parcel has physically returned.
  app.post("/api/admin/orders/:id/restore-stock",requireAdmin,requirePermission("orders.cancel"),async(req,res,next)=>{
    let db;
    try{
      const operationId=cleanText(req.body?.operationId,80),reason=cleanText(req.body?.reason,40);
      const items=Array.isArray(req.body?.items)?req.body.items:null;
      if(!/^[a-zA-Z0-9_-]{8,80}$/.test(operationId)||!["partial_cancellation","return_received","rto_received"].includes(reason)||!items?.length||items.length>100||req.body?.confirmed!==true)return res.status(400).json({error:"Confirm the stock restoration and provide its unique reference and item quantities."});
      db=await pool.connect();await db.query("BEGIN");
      const order=(await db.query("SELECT data FROM orders WHERE id=$1 FOR UPDATE",[req.params.id])).rows[0]?.data;
      if(!order)throw Object.assign(new Error("Order not found."),{status:404});
      if(!Array.isArray(order.stockReservations)||!order.stockReservations.length)throw Object.assign(new Error("This order has no recorded stock reservation."),{status:409});
      if(reason==="partial_cancellation"&&!["received","confirmed","processing"].includes(order.orderStatus))throw Object.assign(new Error("Only unshipped orders can be partially cancelled."),{status:409});
      if(reason!=="partial_cancellation"&&!["shipped","delivered","cancelled"].includes(order.orderStatus))throw Object.assign(new Error("Only dispatched merchandise can be received as a return."),{status:409});
      const result=await require("./stock-restoration").restoreStock(db,order,{operationId,reason,actor:req.adminSession.username,items:items.map(item=>({lineIndex:item.lineIndex,quantity:item.quantity}))});
      if(!result.replayed){
        for(const line of items){const item=order.items?.[line.lineIndex];if(item){const key=reason==="partial_cancellation"?"cancelledQuantity":"returnedQuantity";item[key]=(Number(item[key])||0)+line.quantity;}}
        order.updatedAt=new Date().toISOString();await db.query("UPDATE orders SET data=$2::jsonb,updated_at=NOW() WHERE id=$1",[order.id,JSON.stringify(order)]);}
      await db.query("COMMIT");res.json({ok:true,...result});
    }catch(e){if(db)await db.query("ROLLBACK").catch(()=>{});next(e);}finally{db?.release();}
  });

  app.get("/api/admin/orders/:id/stock-restoration",requireAdmin,requirePermission("orders.cancel"),async(req,res,next)=>{
    try{
      const order=await getOrder(req.params.id);if(!order)return res.status(404).json({error:"Order not found."});
      const sums=(await pool.query("SELECT line_index,COALESCE(SUM(quantity),0)::int AS restored FROM inventory_release_events WHERE order_id=$1 GROUP BY line_index",[order.id])).rows;
      const restored=new Map(sums.map(row=>[row.line_index,row.restored]));
      const reservations=(order.stockReservations||[]).map((line,index)=>({lineIndex:index,quantity:line.quantity,remaining:order.stockReleased?0:Math.max(0,line.quantity-(restored.get(index)||0)),item:order.items?.[index]||null}));
      res.set("Cache-Control","no-store");res.json({reservations});
    }catch(e){next(e);}
  });

  app.patch(
    "/api/admin/orders/:id/payment",
    requireAdmin,
    requirePermission("orders.payment.receive"),
    async (req, res, next) => {
      try {
        const order = await getOrder(req.params.id);
        if (!order) return res.status(404).json({ error: "Order not found." });
        if (String(order.paymentMethod || "").toUpperCase() !== "COD") {
          return res.status(409).json({ error: "Only COD payments can be manually marked as received. Online payments must be verified by Razorpay." });
        }
        if (order.paymentStatus === "paid") {
          return res.status(409).json({ error: "This order is already marked as paid." });
        }
        const note = cleanText(req.body?.note, 250);
        order.paymentStatus = "paid";
        order.paymentReceivedAt = new Date().toISOString();
        order.paymentReceivedBy = req.adminSession.username;
        order.paymentReceivedRole = req.adminSession.role;
        order.paymentReceivedNote = note;
        order.updatedAt = new Date().toISOString();
        if (!Array.isArray(order.paymentHistory)) order.paymentHistory = [];
        order.paymentHistory.push({
          status: "paid",
          method: "COD",
          by: req.adminSession.username,
          role: req.adminSession.role,
          note,
          at: order.paymentReceivedAt
        });
        await putOrder(order);
        await audit(req.adminSession, "order.payment.received", { orderId: order.id, method: "COD" });
        res.json({ ok: true, orderId: order.id, paymentStatus: order.paymentStatus, paymentReceivedAt: order.paymentReceivedAt, paymentReceivedBy: order.paymentReceivedBy });
      } catch (error) {
        next(error);
      }
    }
  );

  app.get(
    "/api/admin/analytics",
    requireAdmin,
    requirePermission("analytics.view"),
    async (_req, res, next) => {
      try {
        const orders = await getOrders();
        const paid = orders.filter(order => order.paymentStatus === "paid");
        const active = orders.filter(
          order => !["cancelled", "delivered"].includes(order.orderStatus)
        );

        const byDay = [];

        for (let i = 6; i >= 0; i--) {
          const date = new Date();
          date.setHours(0, 0, 0, 0);
          date.setDate(date.getDate() - i);

          const key = date.toISOString().slice(0, 10);
          const dayOrders = orders.filter(
            order => String(order.createdAt || "").slice(0, 10) === key
          );

          byDay.push({
            date: key,
            orders: dayOrders.length,
            revenue: dayOrders
              .filter(order => order.paymentStatus === "paid")
              .reduce((sum, order) => sum + Number(order.total || 0), 0)
          });
        }

        const threshold = require("./stock-policy").lowStockThreshold();
        const lowStockResult = await pool.query(
          "SELECT COUNT(*)::int AS count, COUNT(*) FILTER (WHERE quantity=0)::int AS empty FROM inventory_variants WHERE quantity <= $1", [threshold]);
        res.json({
          lowStockThreshold: threshold,
          soldOutVariants: lowStockResult.rows[0]?.empty || 0,
          lowStockVariants: lowStockResult.rows[0]?.count || 0,
          totalOrders: orders.length,
          pendingOrders: active.length,
          paidOrders: paid.length,
          cancelledOrders: orders.filter(
            order => order.orderStatus === "cancelled"
          ).length,
          paidRevenue: paid.reduce(
            (sum, order) => sum + Number(order.total || 0),
            0
          ),
          byDay
        });
      } catch (error) {
        next(error);
      }
    }
  );
};
