"use strict";
module.exports = function registerAdminCatalogue(app,{pool,requireAdmin,requireOwner,requirePermission,cleanText,audit}) {
  const categoryName = value => typeof value === "string" && value.trim().length <= 80 ? value.trim() : "";
  const categoryCounts = async db => (await db.query(`
    SELECT c.name, count(p.id)::int AS count
    FROM product_categories c LEFT JOIN products p ON lower(p.data->>'category')=lower(c.name)
    GROUP BY c.name ORDER BY c.name
  `)).rows;
  async function categoryTransaction(fn) {
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      await db.query("LOCK TABLE product_categories IN SHARE ROW EXCLUSIVE MODE");
      const result = await fn(db);
      await db.query("COMMIT");
      return result;
    } catch (error) {
      await db.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { db.release(); }
  }
  async function moveProducts(db, from, to) {
    return (await db.query(`UPDATE products SET data=jsonb_set(
      CASE WHEN lower(data->>'productType')=lower($1) THEN jsonb_set(data,'{productType}',to_jsonb($2::text),true) ELSE data END,
      '{category}',to_jsonb($2::text),true),updated_at=NOW()
      WHERE lower(data->>'category')=lower($1)`,[from,to])).rowCount;
  }
  app.get("/api/admin/catalogue/taxonomy",requireAdmin,requirePermission("products.view"),async(_req,res,next)=>{
    try{
      const r=await pool.query("SELECT id,data->>'name' AS name,data->>'category' AS category,data->>'brand' AS brand FROM products ORDER BY data->>'name'");
      const products=r.rows.map(x=>({id:x.id,name:x.name||x.id,category:x.category||"Uncategorised",brand:x.brand||""}));
      const totals=(field)=>Object.entries(products.reduce((m,x)=>(m[x[field]]=(m[x[field]]||0)+1,m),{})).filter(([name])=>field!=="brand"||name).map(([name,count])=>({name,count})).sort((a,b)=>a.name.localeCompare(b.name));
      res.json({products,categories:await categoryCounts(pool),brands:totals("brand")});
    }catch(e){next(e);}
  });
  app.post("/api/admin/catalogue/categories",requireAdmin,requireOwner,async(req,res,next)=>{
    try {
      const name=categoryName(req.body?.name);
      if(!name || /[\u0000-\u001f\u007f]/.test(name) || name.toLowerCase()==="all categories")return res.status(400).json({error:"Enter a valid category name (1–80 characters)."});
      const created=await categoryTransaction(async db=>(await db.query("INSERT INTO product_categories(name) VALUES($1) ON CONFLICT DO NOTHING RETURNING name",[name])).rowCount);
      if(!created)return res.status(409).json({error:"That category already exists."});
      await audit(req.adminSession,"catalogue.category.created",{name});
      res.status(201).json({ok:true,name});
    }catch(e){next(e);}
  });
  app.delete("/api/admin/catalogue/categories",requireAdmin,requireOwner,async(req,res,next)=>{
    try {
      const name=categoryName(req.body?.name),to=categoryName(req.body?.reassignTo);
      if(!name)return res.status(400).json({error:"Choose a category."});
      const result=await categoryTransaction(async db=>{
        const categories=await categoryCounts(db),row=categories.find(c=>c.name.toLowerCase()===name.toLowerCase());
        if(!row)return {status:404,error:"Category not found."};
        if(req.body?.confirmed!==true||req.body?.expectedCount!==row.count)return {status:409,error:"Product count changed. Refresh and confirm again.",count:row.count};
        let updated=0;
        if(row.count){
          const target=categories.find(c=>c.name.toLowerCase()===to.toLowerCase()&&c.name!==row.name);
          if(!target)return {status:400,error:"Choose a different existing category to keep the affected products."};
          updated=await moveProducts(db,row.name,target.name);
        }
        await db.query("DELETE FROM product_categories WHERE name=$1",[row.name]);
        return {ok:true,updated};
      });
      if(result.status)return res.status(result.status).json(result);
      await audit(req.adminSession,"catalogue.category.removed",{name,updated:result.updated});
      res.json(result);
    }catch(e){next(e);}
  });
  app.patch("/api/admin/catalogue/categories",requireAdmin,requireOwner,async(req,res,next)=>{
    try{
      const from=categoryName(req.body?.from),to=categoryName(req.body?.to);
      if(!from||!to||from===to||to.toLowerCase()==="all categories"||/[\u0000-\u001f\u007f]/.test(to))return res.status(400).json({error:"Choose an existing category and a different new category."});
      const result=await categoryTransaction(async db=>{
        const categories=await categoryCounts(db),row=categories.find(c=>c.name.toLowerCase()===from.toLowerCase());
        if(!row)return {status:404,error:"Category not found."};
        const target=categories.find(c=>c.name.toLowerCase()===to.toLowerCase()&&c.name!==row.name);
        if(target)return {status:409,error:"That category already exists."};
        await db.query("UPDATE product_categories SET name=$2 WHERE name=$1",[row.name,to]);
        return {ok:true,updated:await moveProducts(db,row.name,to)};
      });
      if(result.status)return res.status(result.status).json(result);
      await audit(req.adminSession,"catalogue.category.renamed",{from,to,count:result.updated});
      res.json(result);
    }catch(e){next(e);}
  });
  app.patch("/api/admin/catalogue/brands",requireAdmin,requireOwner,async(req,res,next)=>{
    try{
      const productId=cleanText(req.body?.productId,150),brand=cleanText(req.body?.brand,80);
      if(!productId||brand.length<2)return res.status(400).json({error:"Select a product and enter a brand name of at least two characters."});
      const r=await pool.query("UPDATE products SET data=jsonb_set(data,'{brand}',to_jsonb($2::text),true),updated_at=NOW() WHERE id=$1 RETURNING id",[productId,brand]);
      if(!r.rowCount)return res.status(404).json({error:"Product not found."});
      await audit(req.adminSession,"catalogue.brand.assigned",{productId,brand});
      res.json({ok:true,productId,brand});
    }catch(e){next(e);}
  });
  app.get("/api/admin/backups/operational.json",requireAdmin,requireOwner,async(req,res,next)=>{
    try{
      const tables={
        products:"SELECT id,data,updated_at FROM products ORDER BY id",
        orders:"SELECT id,data,created_at,updated_at FROM orders ORDER BY created_at DESC",
        inventory:"SELECT product_id,color,size,sku,quantity,updated_at FROM inventory_variants",
        offers:"SELECT code,data,created_at FROM offers",
        banners:"SELECT id,data,active,sort_order FROM sales_banners",
        storefrontSettings:"SELECT key,data,updated_at FROM store_settings",
        audit:"SELECT actor,role,action,details,created_at FROM audit_logs ORDER BY id DESC LIMIT 10000"
      };
      const exportData={schema:"aerlon.operations.v1",exportedAt:new Date().toISOString(),notes:"Owner-only operational export; no credentials or media.",tables:{}};
      for(const [name,sql] of Object.entries(tables))exportData.tables[name]=(await pool.query(sql)).rows;
      await audit(req.adminSession,"backup.exported",{format:"json"});
      const filename="aerlon-operational-"+new Date().toISOString().slice(0,10)+".json";
      res.set({"Content-Type":"application/json; charset=utf-8","Content-Disposition":'attachment; filename="'+filename+'"',"Cache-Control":"no-store"});
      res.send(JSON.stringify(exportData));
    }catch(e){next(e);}
  });
};
