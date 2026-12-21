const rupeeFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0, maximumFractionDigits: 2
});
const paiseFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2
});
const money = value => (Math.round(Number(value)*100)%100 ? paiseFormatter : rupeeFormatter).format(value);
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

// Keep source URLs in the catalogue for sharing, SEO and recovery. Prefer a
// same-origin derivative only when this exact photo made it into the build.
function productImages(p) {
  const images = Array.isArray(p.images) ? [...p.images] : [];
  if (p.image && !images.includes(p.image)) images.unshift(p.image);
  return [...new Set(images.filter(value => typeof value==='string' && value.trim()))];
}
const lastGoodPhoto = new Map();
function photoCandidates(product, source, width) {
  const key = product.photoAssets?.[source];
  if (!/^[a-f0-9]{24}$/.test(key || '')) return [source];
  return ['/assets/images/catalogue/'+key+'-'+width+'.webp', source];
}

// Give the original source a chance after a delay, but keep the WebP in flight.
// Only the first successfully decoded image can win, even after a rapid swipe.
function preparePhoto(sources, priority='auto') {
  const image = new Image();
  let cancel;
  const ready = new Promise(resolve=>{
    const loading=new Set();
    let index=0, done=false, fallbackTimer, deadline;
    function release(candidate,keep=false) {
      candidate.onload=candidate.onerror=null;
      loading.delete(candidate);
      if (!keep) candidate.removeAttribute('src');
    }
    function finish(winner) {
      if (done) return;
      done=true;
      clearTimeout(fallbackTimer);
      clearTimeout(deadline);
      for (const candidate of loading) release(candidate,candidate===winner);
      resolve(winner);
    }
    cancel=()=>finish(null);
    function next() {
      clearTimeout(fallbackTimer);
      if (done) return;
      if (index>=sources.length) {
        if (!loading.size) finish(null);
        return;
      }
      const candidate=index===0?image:new Image();
      const src=sources[index++];
      loading.add(candidate);
      candidate.fetchPriority=candidate===image?priority:image.fetchPriority;
      candidate.decoding='async';
      candidate.draggable=false;
      const failed=()=>{
        if (!loading.has(candidate)) return;
        release(candidate);
        next();
      };
      candidate.onload=async()=>{
        try {
          if (candidate.decode) await candidate.decode();
          if (!loading.has(candidate)) return;
          if (candidate.naturalWidth) finish(candidate);
          else failed();
        } catch { failed(); }
      };
      candidate.onerror=failed;
      if (index<sources.length) fallbackTimer=setTimeout(next,3200);
      candidate.src=src;
    }
    // Preserve the existing overall wait limit for a WebP plus its backup.
    deadline=setTimeout(cancel,sources.length>1?10200:7000);
    next();
  });
  return {image,ready,cancel};
}


// Lazy thumbnails start their timeout only once they are near the viewport.
const thumbnailObserver=typeof IntersectionObserver==='undefined'?null:new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries) {
    if(!target.isConnected || isIntersecting)thumbnailObserver.unobserve(target);
    if(isIntersecting && target.isConnected) target._startThumbnail?.();
  }
},{rootMargin:'240px'});
function catalogueThumbnail(img,product,width=480) {
  img._cancelThumbnail?.();
  thumbnailObserver?.unobserve(img);
  const sources=productImages(product);
  const last=lastGoodPhoto.get(product.id);
  const preferred=last && sources.includes(last) ? last : sources[0];
  const choices=[...new Set([preferred,...sources])].filter(Boolean).slice(0,2);
  let cancelled=false, request;
  img._cancelThumbnail=()=>{cancelled=true;request?.cancel()};
  img.removeAttribute('src');
  img.style.visibility='hidden';
  img._startThumbnail=async()=>{
    delete img._startThumbnail;
    for (const url of choices) {
      request=preparePhoto(photoCandidates(product,url,width),width===160?'auto':'low');
      const photo=await request.ready;
      if (cancelled || !img.isConnected) return;
      if (!photo) continue;
      img.src=photo.src;
      img.style.visibility='visible';
      return;
    }
    if (!cancelled) {
      img.src='/assets/images/photo-unavailable.svg';
      img.alt='Photo unavailable';
      img.style.visibility='visible';
    }
  };
  if (thumbnailObserver) thumbnailObserver.observe(img);
  else img._startThumbnail();
}
