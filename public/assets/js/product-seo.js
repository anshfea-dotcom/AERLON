"use strict";
(function(){
  const origin="https://aerlon.in";
  function canonical(p){
    return typeof p.slug==="string"&&p.slug.length<=110&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p.slug)
      ?origin+"/product/"+p.slug:origin+"/?product="+encodeURIComponent(p.id);
  }
  function images(p){
    const found=new Set();
    for(const value of [p.image,...(Array.isArray(p.images)?p.images:[])]){
      if(typeof value!=="string")continue;
      const src=value.trim();
      try{
        const url=new URL(src,origin);
        if(url.username||url.password||url.protocol!=="https:")continue;
        if(/^https:\/\//i.test(src)||(/^\/(?!\/)/.test(src)&&url.origin===origin))found.add(url.href);
      }catch{}
    }
    return [...found].slice(0,12);
  }
  function product(p,available,summary){
    const name=String(p.name||"AERLON product").trim(),url=canonical(p);
    const description=String(p.seoDescription||p.description||p.shortDescription||"Shop "+name+" at AERLON.").replace(/\s+/g," ").trim().slice(0,180);
    const schema={"@context":"https://schema.org","@type":"Product",name,url,description,
      sku:String(p.sku||p.id),brand:{"@type":"Brand","@id":origin+"/#brand",name:"AERLON"}};
    const gallery=images(p);
    if(gallery.length)schema.image=gallery;
    if(p.category)schema.category=String(p.category);
    if(p.fabric)schema.material=String(p.fabric);
    const regular=Number(p.price),sale=Number(p.salePrice);
    const price=sale>0&&sale<regular?sale:regular;
    if(Number.isFinite(price)&&price>0){
      schema.offers={"@type":"Offer",url,price:price.toFixed(2),priceCurrency:"INR"};
      if(typeof available==="boolean")schema.offers.availability="https://schema.org/"+(available?"InStock":"OutOfStock");
    }
    const count=Number(summary?.count),average=Number(summary?.average);
    if(Number.isSafeInteger(count)&&count>0&&average>=1&&average<=5)
      schema.aggregateRating={"@type":"AggregateRating",ratingValue:average,reviewCount:count};
    return schema;
  }
  const api={canonical,images,product};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
  else window.AerlonSEO=api;
})();
