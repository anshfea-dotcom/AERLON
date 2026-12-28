"use strict";
const {remainingSession}=require("./session-policy");
const sizes=new Set(["","S","M","L","XL","XXL"]);
const themes=new Set(["light","dark","system"]);
const sameCustomer="lower(o.data->'customer'->>'email')=lower(c.email) AND o.data->'customer'->>'phone'=c.phone";
module.exports=function registerCustomerAccount(app,{pool,cleanText}){
  async function guard(req,res,next){
    res.set("Cache-Control","no-store");
    try{
      if(!req.session?.customer?.id||!await remainingSession(pool,req,"customer",true))return res.status(401).json({error:"Please sign in to continue."});
      next();
    }catch(e){next(e);}
  }
  async function profile(id){
    const r=await pool.query(`SELECT c.id,c.name,c.email,c.phone,c.created_at,c.profile_preferences,
      COALESCE(n.status='subscribed',FALSE) AS marketing
      FROM customers c LEFT JOIN newsletter_subscribers n ON n.email=lower(c.email) WHERE c.id=$1`,[id]);
    const c=r.rows[0];
    if(!c)return null;
    const p=c.profile_preferences||{};
    return {id:c.id,name:c.name,email:c.email,phone:c.phone,createdAt:c.created_at,
      size:sizes.has(p.size)?p.size:"",theme:themes.has(p.theme)?p.theme:null,
      avatar:typeof p.avatar==="string"?p.avatar:"",marketing:c.marketing===true};
  }
  app.get("/api/customer/profile",guard,async(req,res,next)=>{
    try{const user=await profile(req.session.customer.id);if(!user)return res.status(401).json({error:"Please sign in again."});res.json({user});}catch(e){next(e);}
  });
  app.patch("/api/customer/profile",guard,async(req,res,next)=>{
    try{
      const body=req.body||{},patch={};
      // Never accept changes to ownership identifiers or a client-supplied customer ID.
      if(Object.keys(body).some(key=>!["name","size","theme","avatar"].includes(key)))return res.status(400).json({error:"Unsupported profile field. Contact customer care to update your email or phone."});
      let name=null;
      if("name" in body){name=cleanText(body.name,100);if(!name)return res.status(400).json({error:"Enter your full name."});}
      if("size" in body){if(!sizes.has(body.size))return res.status(400).json({error:"Choose a valid size."});patch.size=body.size;}
      if("theme" in body){if(!themes.has(body.theme))return res.status(400).json({error:"Choose a valid appearance."});patch.theme=body.theme;}
      if("avatar" in body){
        const a=body.avatar;
        if(typeof a!=="string"||a.length>44000||(a!==""&&!/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/=]*$/.test(a)))return res.status(400).json({error:"Choose a small JPEG profile photo."});
        patch.avatar=a;
      }
      const id=req.session.customer.id;
      const updated=await pool.query("UPDATE customers SET name=COALESCE($2,name),profile_preferences=profile_preferences || $3::jsonb,updated_at=NOW() WHERE id=$1 RETURNING id",[id,name,JSON.stringify(patch)]);
      if(!updated.rowCount)return res.status(401).json({error:"Please sign in again."});
      res.json({user:await profile(id)});
    }catch(e){next(e);}
  });
  app.patch("/api/customer/notifications",guard,async(req,res,next)=>{
    if(typeof req.body?.marketing!=="boolean")return res.status(400).json({error:"Choose a valid notification preference."});
    try{
      const r=await pool.query(`INSERT INTO newsletter_subscribers(email,status,consent_at,source,updated_at)
        SELECT lower(email),$2,NOW(),'account',NOW() FROM customers WHERE id=$1
        ON CONFLICT(email) DO UPDATE SET status=EXCLUDED.status,consent_at=NOW(),updated_at=NOW() RETURNING status`,
        [req.session.customer.id,req.body.marketing?"subscribed":"unsubscribed"]);
      if(!r.rowCount)return res.status(401).json({error:"Please sign in again."});
      res.json({marketing:r.rows[0].status==="subscribed"});
    }catch(e){next(e);}
  });
  app.get("/api/customer/orders",guard,async(req,res,next)=>{
    try{
      const r=await pool.query(`SELECT o.data,EXISTS(SELECT 1 FROM invoices i WHERE i.order_id=o.id) AS invoice
        FROM orders o JOIN customers c ON c.id=$1 AND ${sameCustomer} ORDER BY o.created_at DESC LIMIT 100`,[req.session.customer.id]);
      const visibleStages=new Set(["received","confirmed","processing","shipped","delivered","cancelled","awaiting_payment"]);
      res.json({orders:r.rows.map(({data:o,invoice})=>{
        const history=[{status:"received",at:o.createdAt},...(Array.isArray(o.statusHistory)?o.statusHistory:[])];
        if(o.orderStatus==="awaiting_payment")history[0].status="awaiting_payment";
        return {id:o.id,createdAt:o.createdAt,orderStatus:o.orderStatus,total:o.total,
          paymentMethod:o.paymentMethod,paymentStatus:o.paymentStatus,refundStatus:o.refundStatus,invoice,
          history:history.filter(h=>visibleStages.has(h?.status)&&typeof h.at==="string"&&Number.isFinite(Date.parse(h.at)))
            .map(h=>({status:h.status,at:new Date(h.at).toISOString()})),
          items:(Array.isArray(o.items)?o.items:[]).filter(Boolean).map(i=>({
            productId:i.id,name:i.name,color:i.color,size:i.size,quantity:i.quantity,
            cancelledQuantity:i.cancelledQuantity,returnedQuantity:i.returnedQuantity
          }))};
      })});
    }catch(e){next(e);}
  });
  app.get("/api/customer/orders/:id/invoice",guard,async(req,res,next)=>{
    try{
      const r=await pool.query(`SELECT i.data FROM invoices i JOIN orders o ON o.id=i.order_id JOIN customers c ON c.id=$1 AND ${sameCustomer} WHERE i.order_id=$2`,[req.session.customer.id,req.params.id]);
      if(!r.rowCount)return res.status(404).json({error:"Invoice not available for this order."});
      const invoice=r.rows[0].data, pdf=require("./invoice-pdf");
      if(invoice.type==="gst_tax_invoice")return pdf.renderGST(invoice,res);
      return pdf.renderCommercial(invoice,res);
    }catch(e){next(e);}
  });
};
