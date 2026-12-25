"use strict";
const fs=require("node:fs");
const brandTitle="AERLON™ | Indian Clothing Brand for Shirts, Hoodies & Kurtis";
const brandDescription="AERLON is an Indian clothing brand based in Gorakhpur, Uttar Pradesh. Explore shirts, hoodies and short kurtis with size guides and delivery across India.";
const BASE={title:brandTitle,description:brandDescription,ogTitle:brandTitle,ogDescription:brandDescription,ogImage:""};
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function validated(v){
  const p={};
  for(const [key,max] of [["title",75],["description",180],["ogTitle",95],["ogDescription",200]]){
    p[key]=String(v?.[key]??"").trim();
    if(p[key].length<4||p[key].length>max)throw Object.assign(new Error("Invalid "+key+" (4–"+max+" characters)."),{status:400});
  }
  p.ogImage=String(v?.ogImage||"").trim();
  if(p.ogImage&&(!/^https:\/\//i.test(p.ogImage)||p.ogImage.length>1200))throw Object.assign(new Error("Image URL must be HTTPS."),{status:400});
  return p;
}
const STOREFRONT_ORIGIN = "https://aerlon.in";
const search=require("../../public/assets/js/product-seo");
function published(p){
  return !!p&&p.active!==false&&!!String(p.name||"").trim()&&
    ![p.demo,p.previewOnly,p.preview_only,p.isPreview].includes(true)&&
    !/^preview-/i.test(p.id)&&!["preview","preview only","draft preview","draft","private","hidden"].includes(
      String(p.status||p.visibility||p.productStatus||"").trim().toLowerCase());
}
function productMap(rows){
  const seen=new Set(),links=[];
  for(const {id,data} of rows){
    if(!published(data)||!/^[a-z0-9_-]{1,120}$/i.test(id))continue;
    const p={...data,id},url=search.canonical(p);
    if(seen.has(url))continue;
    seen.add(url);
    const gallery=search.images(p).map(src=>'<image:image><image:loc>'+esc(src)+'</image:loc></image:image>').join("");
    links.push('<url><loc>'+esc(url)+'</loc>'+gallery+'</url>');
  }
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n'+links.join("\n")+'\n</urlset>';
}
const loadProduct=`SELECT p.id,p.data,
  (SELECT bool_or(v.quantity>0) FROM inventory_variants v WHERE v.product_id=p.id) AS available,
  (SELECT json_build_object('count',count(*),'average',round(avg(rating),1)) FROM product_reviews r WHERE r.product_id=p.id) AS summary
  FROM products p WHERE `;
function structured(id,value){
  return '<script type="application/ld+json" id="'+id+'">'+JSON.stringify(value).replace(/</g,"\\u003c")+'</script>\n';
}
function render(template,profile,options={}){
  const fallback="https://aerlon.in/assets/images/aerlon-label-v1.jpg";
  if(!profile.ogImage)profile={...profile,ogImage:fallback};
  const canonical=options.canonical||"https://aerlon.in/";
  const ogType=options.type||"website";
  const boundary=template.indexOf("</head>");
  if(boundary<0)throw Error("SEO page template missing head.");
  const meta='<title>'+esc(profile.title)+'</title>\n'
   +'<meta name="description" content="'+esc(profile.description)+'">\n'
   +'<link rel="canonical" href="'+esc(canonical)+'">\n'
   +'<meta property="og:type" content="'+esc(ogType)+'"><meta property="og:site_name" content="AERLON">\n'
   +'<meta property="og:url" content="'+esc(canonical)+'"><meta property="og:title" content="'+esc(profile.ogTitle)+'">\n'
   +'<meta property="og:description" content="'+esc(profile.ogDescription)+'">\n'
   +'<meta name="twitter:card" content="'+(profile.ogImage?"summary_large_image":"summary")+'">\n'
   +'<meta name="twitter:title" content="'+esc(profile.ogTitle)+'">\n'
   +'<meta name="twitter:description" content="'+esc(profile.ogDescription)+'">\n'
   +(profile.ogImage?'<meta property="og:image" content="'+esc(profile.ogImage)+'">'+(profile.ogImage===fallback?'<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:type" content="image/jpeg"><meta property="og:image:alt" content="AERLON™ — Wear Your Identity">':'')+'<meta name="twitter:image" content="'+esc(profile.ogImage)+'">\n':"");
  const head=template.slice(0,boundary).replace(/<title>[\s\S]*?<\/title>/i,"")
    .replace(/<meta\s+name="description"[^>]*>/gi,"")
    .replace(/<meta\s+property="og:[^>]*>/gi,"")
    .replace(/<meta\s+name="twitter:[^>]*>/gi,"")
    .replace(/<link\s+rel="canonical"[^>]*>/gi,"");
  const extra=options.schema?structured("aerlonProductSchema",options.schema):
    ogType==="website"?structured("aerlonWebsiteSchema",{"@context":"https://schema.org","@type":"WebSite","@id":STOREFRONT_ORIGIN+"/#website",name:"AERLON",url:STOREFRONT_ORIGIN+"/",publisher:{"@id":STOREFRONT_ORIGIN+"/#organization"}}):"";
  return head+meta+extra+template.slice(boundary);
}
module.exports=function registerSEO(app,{pool,requireAdmin,requireOwner,audit},templatePath,source){
  const template=source??fs.readFileSync(templatePath,"utf8");
  async function current(){
    const found=await pool.query("SELECT data FROM store_settings WHERE key=$1",["seo_profile"]);
    const saved = found.rows[0]?.data || {};
    // Retire the generic launch profile without overriding custom campaigns.
    if (saved.title === "AERLON — Wear Your Identity") return {...BASE, ogImage:saved.ogImage || ""};
    return {...BASE,...saved};
  }
  app.get("/product-sitemap.xml",async(_req,res)=>{
    try{
      const {rows}=await pool.query("SELECT id,data FROM products WHERE data->>'active' IS DISTINCT FROM 'false' ORDER BY id");
      return res.type("application/xml").set("Cache-Control","public, max-age=300").send(productMap(rows));
    }catch{
      return res.status(503).set("Retry-After","300").type("text").send("Please try again later.");
    }
  });
  function renderProduct(res,row){
    const product=require('../catalogue/catalogue').storefrontProduct({...row.data,id:row.id||row.data.id});
    const stock=product.stock;
    let available=row.available??(stock!=null&&stock!==""&&Number.isFinite(Number(stock))?Number(stock)>0:undefined);
    if(!available&&Object.keys(product.colorVariants||{}).length)available=undefined;
    const schema=search.product(product,available,row.summary);
    const title=String(product.seoTitle||schema.name+" | AERLON").slice(0,75);
    const profile={title,description:schema.description,ogTitle:title,ogDescription:schema.description,ogImage:schema.image?.[0]||""};
    const html=render(template,profile,{canonical:schema.url,type:"product",schema});
    return res.set("Cache-Control","public, max-age=60").type("html").send(html);
  }
  // Supply server-rendered previews for both current slug links and old catalogue share links.
  app.get("/product/:slug", async (req, res, next) => {
    try {
      const slug = req.params.slug;
      if (typeof slug!=="string"||slug.length>110||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return res.status(404).type("text").send("Product not found.");
      const found = await pool.query(loadProduct+"p.data->>'slug'=$1 LIMIT 1", [slug]);
      const product = found.rows[0]?.data;
      if (!published(product)) return res.status(404).type("text").send("Product not found.");
      return renderProduct(res,found.rows[0]);
    } catch (error) { next(error); }
  });
  app.get("/",async(req,res)=>{
    try{
      const id = req.query?.product;
      if (typeof id === "string" && /^[a-z0-9_-]{1,120}$/i.test(id)) {
        const found = await pool.query(loadProduct+"p.id=$1", [id]);
        const product = found.rows[0]?.data;
        if (published(product))return renderProduct(res,found.rows[0]);
      }
      if (id !== undefined) return res.status(404).type("text").send("Product not found.");
      const profile=await current();res.set("Cache-Control","public, max-age=120").type("html").send(render(template,profile));
    }
    catch(e){if(req.query?.product)return res.status(503).set("Retry-After","60").type("text").send("Please try again later.");console.error("SEO render fallback:");res.type("html").send(render(template,BASE));}
  });
  app.get("/api/admin/seo",requireAdmin,requireOwner,async(_req,res,next)=>{
    try{res.set("Cache-Control","no-store").json({profile:await current(),canonical:"https://aerlon.in/"});}catch(e){next(e);}
  });
  app.put("/api/admin/seo",requireAdmin,requireOwner,async(req,res,next)=>{
    try{const p=validated(req.body);
      await pool.query("INSERT INTO store_settings(key,data,updated_at) VALUES($1,$2::jsonb,NOW()) ON CONFLICT(key) DO UPDATE SET data=EXCLUDED.data,updated_at=NOW()",["seo_profile",JSON.stringify(p)]);
      await audit(req.adminSession,"seo.profile.updated",{title:p.title});
      res.json({ok:true,profile:p,canonical:"https://aerlon.in/"});
    }catch(e){next(e);}
  });
};
module.exports.renderSEO=render;
module.exports.validateSEO=validated;