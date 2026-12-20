const rupeeFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0, maximumFractionDigits: 2
});
const money = value => rupeeFormatter.format(value);
function effectivePrice(p){const original=Number(p?.price)||0,sale=Number(p?.salePrice);return p?.salePrice!==null&&p?.salePrice!==undefined&&p?.salePrice!==""&&Number.isFinite(sale)&&sale>0&&sale<original?sale:original}
function makePriceElement(p,className="price",quantity=1){
  const el=document.createElement("div");
  el.className=className;
  el.classList.add("aerlon-price");
  if(!el.classList.contains("aerlon-price--sm")&&!el.classList.contains("aerlon-price--md")&&!el.classList.contains("aerlon-price--lg"))el.classList.add("aerlon-price--sm");
  const multiplier=Math.max(1,Number(quantity)||1);
  const original=Math.max(0,Number(p?.price)||0);
  const current=effectivePrice(p);
  const tag=document.createElement("span");tag.className="aerlon-price-tag";tag.textContent=money(current*multiplier);
  el.append(tag);
  if(original>current && original>0){
    const old=document.createElement("del");old.className="sale-original-price";old.textContent=money(original*multiplier);
    const discount=document.createElement("span");discount.className="sale-discount";
    discount.textContent=Math.round((original-current)/original*100)+"% off";
    el.append(old,discount);
  }
  return el;
}
function catalogueProducts(records) {
  return records
      .filter(item => item && typeof item === "object" && item.active !== false)
      .map(item => {
        const name = String(item.name ?? item.title ?? item.productName ?? "").trim();
        const price = Number(item.price ?? item.amount ?? 0);
        const salePrice = item.salePrice === null || item.salePrice === undefined || item.salePrice === "" ? null : Number(item.salePrice);
        const category = String(item.category ?? item.productCategory ?? "New Arrivals").trim();
        const images = Array.isArray(item.images) ? item.images.filter(Boolean) : [];
        const image = String(item.image ?? item.imageUrl ?? item.image_url ?? images[0] ?? "").trim();
        return {
          ...item,
          id: String(item.id ?? item.productId ?? item.slug ?? ""),
          name,
          price: Number.isFinite(price) && price >= 0 ? price : 0,
          salePrice: Number.isFinite(salePrice) && salePrice > 0 && salePrice < price ? salePrice : null,
          category,
          image,
          images
        };
      })
      .filter(item => item.id && item.name && !String(item.id).toLowerCase().startsWith("preview-") && item.demo !== true && item.previewOnly !== true && item.isPreview !== true && item.preview_only !== true);
}

function orderProductSizes(sizes){
  const rank=label=>{
    const value=String(label).trim().toUpperCase().replace(/\s+/g,'');
    const standard={S:0,M:1,L:2};
    if(Object.hasOwn(standard,value))return [0,standard[value]];
    const xs=value.match(/^(X+)S$/),xl=value.match(/^(X+)L$/),numbered=value.match(/^(\d+)X([SL])$/);
    if(xs)return [0,-xs[1].length];
    if(xl)return [0,2+xl[1].length];
    if(numbered)return [0,numbered[2]==='S'?-Number(numbered[1]):2+Number(numbered[1])];
    if(/^\d+(?:\.\d+)?$/.test(value))return [1,Number(value)];
    if(/^(FREE(SIZE)?|ONESIZE|OS|OSFA)$/.test(value))return [3,0];
    return [2,0];
  };
  return [...sizes].sort((a,b)=>{const x=rank(a),y=rank(b);return x[0]-y[0]||x[1]-y[1]});
}
