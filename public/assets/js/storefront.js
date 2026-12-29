const $=s=>document.querySelector(s);
let products=[],cart=[],weeklyBestsellers=[];
let lowStockThreshold=3;
function variantQuantity(p,color,size){if(p?.inventoryState==='unavailable')return 0;const rows=p?.inventoryVariants||[];if(rows.length){const v=rows.find(v=>String(v.color).toLowerCase()===String(color).toLowerCase()&&String(v.size).toLowerCase()===String(size).toLowerCase());return Math.max(0,Number(v?.quantity)||0)}return p?.stock!==null&&p?.stock!==undefined&&p.stock!==''&&Number.isFinite(Number(p.stock))?Math.max(0,Number(p.stock)):null;}
function ownSoldOut(p){const rows=p?.inventoryVariants||[];return rows.length?rows.every(v=>Number(v.quantity)<=0):p?.stock!==null&&p?.stock!==undefined&&p.stock!==''&&Number.isFinite(Number(p.stock))&&Number(p.stock)<=0;}
function soldOut(p){return ownSoldOut(p)&&!Object.values(p?.colorVariants||{}).some(id=>{const child=products.find(x=>String(x.id)===String(id));return child&&!ownSoldOut(child)});}
function markSoldOut(p,card,pic){if(p.inventoryState==="unavailable")return;if(!soldOut(p))return;card.classList.add("stock-sold-out");const tag=document.createElement("span");tag.className="stock-sold-out-tag";tag.textContent="Sold out";pic.append(tag);}

let checkoutScriptPromise;
function loadOnlineCheckout() {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  if (checkoutScriptPromise) return checkoutScriptPromise;
  checkoutScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = setTimeout(fail, 15000);
    function fail() {
      clearTimeout(timeout);
      script.onload = script.onerror = null;
      script.remove();
      checkoutScriptPromise = null;
      reject(new Error('Online payment could not load. Please try again.'));
    }
    script.onload = () => {
      if (!window.Razorpay) return fail();
      clearTimeout(timeout);
      resolve(window.Razorpay);
    };
    script.onerror = fail;
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    document.head.append(script);
  });
  return checkoutScriptPromise;
}
let appliedCoupon=null;
// Show only an offer explicitly configured on the product by the admin panel.
function productOfferLabel(p){
  if(!p||p.offerEnabled===false||p.discountEnabled===false)return "";
  const raw=p.offerText??p.offerLabel??p.discountLabel??p.offer??p.discountText;
  if(raw&&typeof raw==="object"){
    if(raw.enabled===false||raw.active===false)return "";
    const label=raw.label??raw.text??raw.title;
    if(label!=null&&String(label).trim())return String(label).trim();
    const value=Number(raw.value??raw.amount??raw.percent??raw.discount);
    const type=String(raw.type??raw.discountType??"").toLowerCase();
    if(Number.isFinite(value)&&value>0){if(type.includes("percent")||type==="percentage"||raw.percent!=null)return `${value}% OFF`;if(type.includes("flat")||type.includes("fixed")||type.includes("amount"))return `₹${value} OFF`;}
    return "";
  }
  if(typeof raw==="string"&&raw.trim())return raw.trim();
  const percent=Number(p.offerPercent??p.discountPercent??p.discountPercentage);
  if(Number.isFinite(percent)&&percent>0)return `${percent}% OFF`;
  const type=String(p.discountType??p.offerType??"").toLowerCase();
  const value=Number(p.discountValue??p.offerAmount??(typeof p.discount==="number"?p.discount:NaN));
  if(Number.isFinite(value)&&value>0&&(type.includes("percent")||type==="percentage"))return `${value}% OFF`;
  if(Number.isFinite(value)&&value>0&&(type.includes("flat")||type.includes("fixed")||type.includes("amount")))return `₹${value} OFF`;
  return "";
}
let toastTimer;
function toast(msg){
  const t=$("#toast");
  clearTimeout(toastTimer);
  t.textContent=msg;
  t.classList.add("show");
  toastTimer=setTimeout(()=>t.classList.remove("show"),4000);
}
async function api(url,body,timeoutMs=25000,methodOverride=null,readHeaders={}){const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),timeoutMs);try{const hasBody=body!==undefined&&body!==null;const r=await fetch(url,{method:methodOverride||(hasBody?"POST":"GET"),credentials:"same-origin",cache:"no-store",headers:hasBody?{"Content-Type":"application/json"}:readHeaders,body:hasBody?JSON.stringify(body):undefined,signal:controller.signal});observeCustomerSession(r);const data=await r.json().catch(()=>({error:"Unexpected server response"}));if(!r.ok)throw Object.assign(new Error(data.error||"Request failed"),{status:r.status});return data}catch(error){if(error&&error.name==="AbortError")throw new Error("The store server is taking too long to respond. Please retry in a moment.");throw error}finally{clearTimeout(timeout)}}
// Panel links are one-time actions. Consume them before the catalogue request starts.
function takeStorefrontPanel() {
  const url = new URL(location.href);
  const panel = url.searchParams.get('panel');
  if (!['bag', 'menu', 'search', 'wishlist-bag'].includes(panel)) return null;
  const product = panel === 'wishlist-bag' ? url.searchParams.get('product') : null;
  url.searchParams.delete('panel');
  if (panel === 'wishlist-bag') url.searchParams.delete('product');
  history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  const navigation = performance.getEntriesByType?.('navigation')[0]?.type;
  if (navigation === 'reload' || navigation === 'back_forward') return null;
  return {panel, product};
}
let pendingStorefrontPanel = takeStorefrontPanel();
function resetTransientPanels() {
  pendingStorefrontPanel = null;
  showBag(false);
  closeModal('settingsModal');
  byId('menuBtn').setAttribute('aria-expanded', 'false');
}
let lastInventoryRead=0,catalogueRevision='';
async function loadCatalogue(){
  try {
    return await api("/api/products",undefined,12000);
  } catch(error) {
    // Never retry a mutation, rate limit, or client error.
    if(location.protocol==="file:" || !navigator.onLine ||
       !(error instanceof TypeError || [502,503,504].includes(error.status))) throw error;
    await new Promise(resolve=>setTimeout(resolve,500+Math.random()*300));
    return api("/api/products",undefined,12000);
  }
}
function productSlug(){
  if(!location.pathname.startsWith('/product/'))return '';
  try{return decodeURIComponent(location.pathname.slice('/product/'.length));}
  catch{return '';}
}
function takeWishlistSelection(){
  try{
    const raw=sessionStorage.getItem('aerlon_wishlist_selection');
    sessionStorage.removeItem('aerlon_wishlist_selection');
    return JSON.parse(raw||'null');
  }catch{return null;}
}
async function init(){
  const root=$("#products");
  root.innerHTML='<div class="collection-pending"><p role="status">Loading the collection…</p><div aria-hidden="true"><i></i><i></i><i></i><i></i></div></div>';
  try {
    // Load products independently so a payment-config error cannot hide the collection.
    let p;
    try {
      const catalogue = loadCatalogue();
      if(location.protocol!=="file:")void listedOffers(); // Start in parallel, not on first product open.
      p = await catalogue;
    } catch (apiError) {
      // A local file preview has no same-origin API. On the live site, surface
      // API failures instead of silently presenting an empty catalogue as if
      // there were genuinely no products in the store.
      console.warn("AERLON products API unavailable.");
      if (location.protocol === "file:") p = { products: [] };
      else throw apiError;
    }
    if (!p || !Array.isArray(p.products)) {
      throw new Error("Products API returned an unexpected response.");
    }
    // Normalize database/admin product records before rendering. Older records may
    // use title/productName, string prices, or optional image/category fields.
    products = catalogueProducts(p.products);
    catalogueRevision=p.revision||'';
    updateCollectionConfig(p.collections);
    lastInventoryRead=Date.now();
    catalogueReady=true;
    lowStockThreshold=Number.isInteger(p.lowStockThreshold)?p.lowStockThreshold:3;
    // Only real active products from the store API are rendered. Never fabricate catalog items.
    // Reconcile the persisted bag only after the catalogue has loaded. This prevents
    // the badge showing old items while the bag itself appears empty during page startup.
    const validProductIds = new Set(products.map(product => String(product.id)));
    cart = cart.filter(item => validProductIds.has(String(item.id)));
    safeWrite('aerlon_cart_v1', cart);

    dismissIntro();
    syncCollections();
    renderCart();
    renderRecent();
    renderWish();
    const query = new URLSearchParams(location.search).get('q');
    if (query !== null) {
      byId('aerlonHeaderSearchInput').value = query;
      byId('aerlonHeaderSearchInput').dispatchEvent(new Event('input', {bubbles:true}));
      if(query.trim() && !new URLSearchParams(location.search).has('product'))scrollToResults();
    }
    const action = pendingStorefrontPanel;
    pendingStorefrontPanel = null;
    const panel = action?.panel;
    const slugFromPath = productSlug();
    const deepLinkedProduct = slugFromPath || action?.product || new URLSearchParams(location.search).get('product');
    const matchedProduct = deepLinkedProduct && products.find(item => String(item.id) === String(deepLinkedProduct) || String(item.slug || '') === String(deepLinkedProduct));
    const intent=new URLSearchParams(location.search).get("intent");
    if(intent==="review"||intent==="buy-again"){
      const clean=new URL(location.href);
      clean.searchParams.delete("intent");
      history.replaceState(history.state,"",clean);
    }
    if (matchedProduct) {
      openProduct(matchedProduct.id,0,false);
      if(intent==="review"){
        selectSignatureTab("apeReviews");
        byId("apeWriteReview").open=true;
        byId("apeWriteReview").scrollIntoView({block:"start"});
      }
    } else if(deepLinkedProduct&&(intent==="review"||intent==="buy-again")){
      toast("This style is no longer available. Explore the current collection.");
      byId("shop").scrollIntoView({block:"start"});
    }
    if (panel === 'bag') showBag(true);
    if (panel === 'menu') byId('menuBtn').click();
    if (panel === 'search') { byId('shop').scrollIntoView(); byId('aerlonHeaderSearchInput').focus(); }
    if (panel === 'wishlist-bag' && selectedProduct?.id === deepLinkedProduct) {
      const selection = takeWishlistSelection();
      if (selection?.id === deepLinkedProduct) {
        const color = Array.from(byId('detailColourSwatches').children).find(button => button.title === selection.color && !button.disabled);
        color?.click();
        const size = Array.from(byId('detailSizeOptions').querySelectorAll('.size-option')).find(button => button.textContent === selection.size);
        if (color && size && !size.disabled) {
          size.click();
          if (!byId('detailAdd').disabled) byId('detailAdd').click();
        }
      }
    }
  } catch (e) {
    console.error("AERLON products API/render error.");
    const waiting=document.querySelector('.collection-boxes[aria-busy=true]');
    if(waiting){
      waiting.hidden=true;
      document.querySelector('.mobile-category-heading').hidden=true;
    }


    // Build the error state from DOM nodes instead of querying an element
    // immediately after replacing innerHTML. This avoids a null textContent
    // error if the markup changes or a browser extension modifies the page.
    if (root) {
      const state = document.createElement("div");
      state.className = "empty";
      const title = document.createElement("strong");
      title.textContent = "We couldn’t load the collection.";
      const detail = document.createElement("p");
      detail.id = "productsErrorDetail";
      detail.textContent = "Check your connection and try again.";
      const retry = document.createElement("button");
      retry.className = "add";
      retry.id = "retryProducts";
      retry.type = "button";
      retry.textContent = "TRY AGAIN";
      retry.addEventListener("click", init);
      state.append(title, detail, retry);
      root.replaceChildren(state);
    }
    return;
  }

}
// RACK cards reuse the legacy .card, .pic, .pinfo, pricing and wishlist hooks.
let catalogueReady=false;
function rackCategoryOrder(label){
  const name=String(label||"").toLowerCase();
  if(/hoodie/.test(name))return 0;
  if(/shirt/.test(name))return 1;
  if(/kurti/.test(name))return 2;
  return 3;
}
function rackBackdrop(p,img,pic){
  const candidate=p.imageBackgroundColor||p.backgroundColor||p.imageBackdrop||p.photoBackground;
  if(typeof candidate==="string" && /^#[0-9a-f]{3,8}$/i.test(candidate)) {
    pic.style.backgroundColor=candidate;return;
  }
  // A cross-origin or tainted canvas is never read: safe neutral fallback remains.
  if(img.src.startsWith(location.origin+"/")){
    try{
      if(!img.naturalWidth||!img.naturalHeight)return;
      const canvas=document.createElement("canvas");canvas.width=1;canvas.height=1;
      const ctx=canvas.getContext("2d",{willReadFrequently:true});if(!ctx)return;
      ctx.drawImage(img,0,0,1,1,0,0,1,1);
      const rgba=ctx.getImageData(0,0,1,1).data;
      if(rgba[3]>230)pic.style.backgroundColor="rgb("+rgba[0]+","+rgba[1]+","+rgba[2]+")";
    }catch(_ignored){/* cross-origin images keep the neutral fallback */}
  }
}
// Keep distant catalogue images out of the download queue while the shopper is viewing the first rows.
const rackObserver=typeof IntersectionObserver==='undefined'?null:new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries){
    if(!isIntersecting||!target.isConnected)continue;
    rackObserver.unobserve(target);
    target._loadPhoto?.();
    delete target._loadPhoto;
  }
},{rootMargin:'380px 0px'});
function rackProductCard(p,index,feature=false){
  const card=document.createElement("article");
  card.className="card product-card-clickable"+(feature?" rack-feature":"");
  const trigger=productTrigger(card,p);
  const pic=document.createElement("div");pic.className="pic rack-media";
  const img=document.createElement("img");
  img.loading=index<2?"eager":"lazy";img.decoding="async";
  const loadPhoto=()=>attachPhotos(pic,img,p,false,0,feature);
  // Bind the featured swipe surface before the first scroll or tap.
  if(feature||!rackObserver)loadPhoto();
  else{
    img.style.visibility='hidden';
    pic._loadPhoto=loadPhoto;
    rackObserver.observe(pic);
  }
  img.alt=p.name||"AERLON product";img.width=800;img.height=1000;

  pic.append(img,productHeart(p));markSoldOut(p,card,pic);
  const label=productOfferLabel(p);
  if(label){const offer=document.createElement("span");offer.className="product-offer-badge";offer.textContent=label;offer.setAttribute("aria-label","Offer: "+label);pic.append(offer)}
  const info=document.createElement("div");info.className="pinfo rack-caption";
  if(feature){const eyebrow=document.createElement("span");eyebrow.className="bento-eyebrow rack-eyebrow";eyebrow.textContent=weeklyBestsellers.includes(String(p.id))?"PICK OF THE WEEK":"CURATED PICK";info.append(eyebrow)}
  const name=document.createElement("h3");name.append(trigger);
  const price=makePriceElement(p,"price product-card-price "+(feature?"aerlon-price--lg":"aerlon-price--sm"));
  info.append(name,price);card.append(pic,info);return card;
}
function rackSection(name,items,number,firstIndex){
  const section=document.createElement("section");section.className="rack-section";
  section.dataset.rackCategory=name;
  const heading=document.createElement("div");heading.className="rack-heading";
  const numeral=document.createElement("span");numeral.className="rack-number";numeral.textContent=String(number).padStart(2,"0");
  const title=document.createElement("h3");title.textContent=name;
  const count=document.createElement("span");count.className="rack-count";count.textContent=items.length+" piece"+(items.length===1?"":"s");
  heading.append(numeral,title,count);
  const rail=document.createElement("div");rail.className="rack-rail";rail.setAttribute("aria-hidden","true");
  const grid=document.createElement("div");grid.className="rack-grid";
  items.forEach((p,i)=>{
    const holder=document.createElement("div");holder.className="rack-item";
    holder.append(rackProductCard(p,firstIndex+i));grid.append(holder);
  });
  section.append(heading,rail,grid);return section;
}
// Filter exact, published combinations, so an M in blue never qualifies a red M.
const refine = byId('refineProducts');
const refineButton = byId('toggleRefine');
const refinements = ['filterSize','filterColour','filterPrice','filterStock'].map(byId);
function hideRefine() {
  refine.hidden=true;
  refineButton.setAttribute('aria-expanded','false');
}
function resetRefine() {
  for(const field of refinements) {
    if(field.type==='checkbox')field.checked=false;
    else field.value='';
  }
}
refineButton.onclick=()=>{
  refine.hidden=!refine.hidden;
  refineButton.setAttribute('aria-expanded',String(!refine.hidden));
};
refine.addEventListener('change',renderProducts);
refine.addEventListener('keydown',event=>{
  if(event.key==='Escape'){hideRefine();refineButton.focus()}
});
byId('showRefined').onclick=()=>{hideRefine();refineButton.focus({preventScroll:true});scrollToResults()};
byId('resetRefine').onclick=()=>{resetRefine();renderProducts()};
function scrollToResults(){
  requestAnimationFrame(()=>{
    const target=document.querySelector('#shop .tools').getBoundingClientRect().top;
    const header=byId('storeHeader').getBoundingClientRect().height;
    window.scrollTo({top:window.scrollY+target-header-10,behavior:'instant'});
  });
}
function filterRows(p,byProduct){
  const rows=[];
  const options=p.colors?.length?p.colors:p.colours;
  const names=Array.isArray(options)?options.map(c=>typeof c==='string'?c:c?.name||c?.color||c?.colour).filter(Boolean):[];
  if(!names.length)names.push(...new Set([...(p.inventoryVariants||[]).map(v=>v.color),...Object.keys(p.sizesByColor||{}),...Object.keys(p.colorVariants||{})]));
  if(!names.length)names.push('');
  for(const color of names){
    const linked=p.colorVariants?.[color];
    const item=linked?byProduct.get(String(linked)):p;
    if(!item)continue;
    const matches=c=>String(c).toLowerCase()===String(color).toLowerCase();
    if(item.inventoryVariants?.length){
      for(const row of item.inventoryVariants)if(matches(row.color))rows.push({color,size:row.size,available:Number(row.quantity)>0,price:effectivePrice(item)});
    }else{
      const sizes=Object.entries(item.sizesByColor||{}).find(([key])=>matches(key))?.[1];
      for(const size of (Array.isArray(sizes)&&sizes.length?sizes:['']))rows.push({color,size,available:!ownSoldOut(item),price:effectivePrice(item)});
    }
  }
  return rows;
}
function updateOptions(field,values) {
  if(field.options.length===values.length+1&&values.every((v,i)=>v===field.options[i+1].value))return;
  const selected=field.value;
  field.replaceChildren(field.options[0],...values.map(value=>new Option(value,value)));
  field.value=values.includes(selected)?selected:'';
}
function refineCatalogue(list,allCatalog){
  const lookup=new Map(products.map(p=>[String(p.id),p]));
  const combinations=new Map(allCatalog.map(p=>[p,filterRows(p,lookup)]));
  const rows=[...combinations.values()].flat();
  const [size,colour,price,stock]=refinements;
  updateOptions(size,orderProductSizes(new Set(rows.map(r=>r.size).filter(Boolean))));
  updateOptions(colour,[...new Set(rows.map(r=>r.color).filter(Boolean))].sort((a,b)=>a.localeCompare(b)));
  const count=[size.value,colour.value,price.value,stock.checked].filter(Boolean).length;
  refineButton.textContent=count?'Filters ('+count+')':'Filters';
  if(!count)return list;
  return list.filter(p=>combinations.get(p).some(row=>
    (!size.value||size.value===row.size) && (!colour.value||colour.value===row.color) &&
    (!price.value||(price.value==='above'?row.price>=1000:row.price<Number(price.value))) &&
    (!(stock.checked||size.value||colour.value)||row.available)));
}
// Cache derived text by catalogue object, so a fresh API response invalidates it.
const searchIndex=new WeakMap();
function searchableText(p){
  if(!searchIndex.has(p)){
    const details=listedGarmentDetails(p);
    const text=[p.name,p.category,p.productType,p.fabric,p.fit,p.weave,p.sleeve,p.closure,p.neckline,p.construction,p.fabricGsm&&p.fabricGsm+' GSM',details.material,details.fit,
      ...Object.keys(p.colorHexes||{}),...Object.keys(p.sizesByColor||{}),
      ...(p.inventoryVariants||[]).map(v=>v.color)].join(' ').toLowerCase();
    searchIndex.set(p,text);
  }
  return searchIndex.get(p);
}
function renderProducts(){
  const root=$("#products"),tools=document.querySelector("#shop .tools");
  const chips=document.getElementById("rackCategoryChips");
  if(!catalogueReady)return;
  if(tools)tools.style.display="";if(chips)chips.hidden=false;
  const q=($("#aerlonHeaderSearchInput")?.value||"").toLowerCase().trim();
  byId('shop').classList.toggle('has-query',!!q);
  const categorySelect=$("#category"),sortSelect=$("#sort");
  const previousCategory=categorySelect?.value||"All categories";
  const allCatalog=products.filter(p=>!isPreviewOnlyProduct(p)&&!p.isColorVariantChild);
  const categories=[...new Set(allCatalog.filter(p=>collectionMatches(p,activeCollection)).map(p=>String(p.category||"New Arrivals").trim()).filter(Boolean))].sort((a,b)=>rackCategoryOrder(a)-rackCategoryOrder(b)||a.localeCompare(b));
  // Keep the focused chip and the horizontal scroll position while filtering.
  const categoryChanged=categorySelect && (categorySelect.options.length!==categories.length+1 ||
    categories.some((name,i)=>categorySelect.options[i+1].value!==name));
  if(categoryChanged){
    categorySelect.replaceChildren(new Option("All Categories","All categories"));
    categories.forEach(name=>categorySelect.add(new Option(name,name)));
    const previous=[...categorySelect.options].find(o=>o.value.toLowerCase()===previousCategory.toLowerCase());
    categorySelect.value=previous?previous.value:"All categories";
  }
  const cat=categorySelect?.value||"All categories",sort=sortSelect?.value||"featured";
  if(chips && (categoryChanged || !chips.childElementCount)){
    chips.replaceChildren();
    [["All","All categories"],...categories.map(name=>[name,name])].forEach(([label,value])=>{
      const button=document.createElement("button");button.type="button";button.className="rack-chip";
      button.textContent=label;button.dataset.category=value;
      button.setAttribute("aria-pressed",String(cat.toLowerCase()===value.toLowerCase()));
      button.addEventListener("click",()=>{
        if(categorySelect){categorySelect.value=value;categorySelect.dispatchEvent(new Event("change",{bubbles:true}))}
      });
      chips.append(button);
    });
  }
  for(const button of chips?.children||[]){
    button.setAttribute('aria-pressed',String(button.dataset.category===cat));
  }
  const words=q.split(/\s+/).filter(Boolean);
  function matchesQuery(p){
    if(!words.length)return true;
    const text=searchableText(p);
    return words.every(word=>text.includes(word));
  }
  let list=allCatalog.filter(p=>collectionMatches(p,activeCollection)
    &&matchesQuery(p)
    &&(cat.toLowerCase()==="all categories"||String(p.category||"New Arrivals").trim().toLowerCase()===cat.trim().toLowerCase()));
  list=refineCatalogue(list,allCatalog);
  if(q&&sort==='featured'){
    const direct=p=>Number(p.name.toLowerCase().includes(q));
    list.sort((a,b)=>direct(b)-direct(a));
  }
  byId('showRefined').textContent=list.length?'Show '+list.length+(list.length===1?' style':' styles'):'No matches';
  const status=byId('resultStatus');
  if(status)status.textContent=list.length===1?'1 style found':list.length+' styles found';
  if(sort==="low")list.sort((a,b)=>effectivePrice(a)-effectivePrice(b));
  if(sort==="high")list.sort((a,b)=>effectivePrice(b)-effectivePrice(a));
  if(sort==="available")list.sort((a,b)=>Number(soldOut(a))-Number(soldOut(b)));
  rackObserver?.disconnect();
  root.querySelectorAll('.rack-media').forEach(media=>media._cancelPhotos?.());
  root.replaceChildren();
  if(!list.length){
    const message=document.createElement("p");message.className="empty";message.textContent="No matching styles. Try a different search or view all styles.";
    window.aerlonStep?.("empty");
    const clear=document.createElement("button");clear.type="button";clear.className="rack-clear";clear.textContent="Clear filters";
    clear.addEventListener("click",()=>{
      resetCollectionControls();
      const url=new URL(location.href);
      url.hash='shop';
      history.replaceState(history.state,'',url);
      setCollectionFromHash();
      byId('shop').scrollIntoView({block:'start'});
    });
    root.append(message,clear);return;
  }
  const resultsMode=!!q||sort!=="featured"||refinements.some(el=>el.type==="checkbox"?el.checked:!!el.value);
  const allCategories=cat.toLowerCase()==="all categories";
  let position=0;
  if(!resultsMode&&allCategories){
    const featured=weeklyBestsellers.map(id=>list.find(p=>String(p.id)===id&&!soldOut(p))).find(Boolean)||list.find(p=>!soldOut(p)&&!p.labelNote)||list.find(p=>!soldOut(p));
    if(featured){root.append(rackProductCard(featured,position++,true));list=list.filter(p=>p!==featured);}
  }
  if(!list.length)return;
  if(resultsMode){root.append(rackSection("Results",list,1,position));return;}
  const groups=new Map();
  list.forEach(p=>{
    const group=String(p.category||"New Arrivals").trim()||"New Arrivals";
    if(!groups.has(group))groups.set(group,[]);
    groups.get(group).push(p);
  });
  const keys=[...groups.keys()].sort((a,b)=>rackCategoryOrder(a)-rackCategoryOrder(b)||categories.indexOf(a)-categories.indexOf(b));
  keys.forEach((name,i)=>{
    const items=groups.get(name);root.append(rackSection(name,items,i+1,position));position+=items.length;
  });
}
function isPreviewOnlyProduct(p){
  if(!p||typeof p!=="object")return true;
  const status=String(p.status||p.visibility||p.productStatus||"").trim().toLowerCase();
  return p.demo===true||p.previewOnly===true||p.isPreview===true||p.preview_only===true
    ||status==="preview"||status==="preview only"||status==="draft preview";
}
let activeCollection="all";
function collectionMatches(p,key){
  if(key==='all')return true;
  const custom=customCollections.get(key);
  return custom?AerlonCollections.matches(p,custom):AerlonCollections.legacyMatches(p,key);
}
function initialiseLookbook() {
  const track = document.querySelector('.lookbook-track');
  const play = document.querySelector('[data-look="play"]');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let playing = !motion.matches;
  let timer;
  function move(step) {
    const width = track.clientWidth;
    if (!width) return;
    const count = track.children.length;
    const next = (Math.round(track.scrollLeft / width) + step + count) % count;
    track.scrollTo({left: next * width, behavior: motion.matches ? 'instant' : 'smooth'});
  }
  function sync() {
    clearInterval(timer);
    play.querySelector('path').setAttribute('d', playing ? 'M8 5v14m8-14v14' : 'M7 5v14l11-7z');
    play.setAttribute('aria-label', playing ? 'Pause slideshow' : 'Play slideshow');
    if (playing && !document.hidden) timer = setInterval(() => move(1), 5500);
  }
  function pause() { playing = false; sync(); }
  document.querySelectorAll('[data-look]').forEach(button => button.addEventListener('click', () => {
    if (button === play) { playing = !playing; sync(); }
    else { pause(); move(button.dataset.look === 'next' ? 1 : -1); }
  }));
  track.addEventListener('pointerdown', pause);
  track.addEventListener('focus', pause);
  motion.addEventListener('change', () => { if (motion.matches) pause(); });
  document.addEventListener('visibilitychange', sync);
  sync();
}
initialiseLookbook();
const collectionLabels={...AerlonCollections.labels};
const legacyCollectionKeys=Object.keys(AerlonCollections.labels);
let collectionKeys=[...legacyCollectionKeys],customCollections=new Map(),managedCollectionCards=null;
let availableCollections=new Set();
function updateCollectionConfig(cards){
  managedCollectionCards=Array.isArray(cards)?cards:null;
  for(const key of customCollections.keys())delete collectionLabels[key];
  customCollections=new Map((managedCollectionCards||[]).filter(card=>card?.enabled&&/^collection-[a-z0-9-]{1,60}$/.test(card.id)).map(card=>[card.id,card]));
  collectionKeys=[...legacyCollectionKeys,...customCollections.keys()];
  for(const [key,card] of customCollections)collectionLabels[key]=card.label;
}
function syncCollections(){
  const visible=products.filter(p=>!isPreviewOnlyProduct(p)&&!p.isColorVariantChild);
  availableCollections=new Set(collectionKeys.filter(k=>visible.some(p=>collectionMatches(p,k))));
  const group=document.querySelector('.collection-boxes');
  // Default is the same four current available legacy collections; owner settings
  // replace those exact cards, not navigation, footer, or any other section.
  const cards=managedCollectionCards===null
    ?AerlonCollections.priority.filter(k=>availableCollections.has(k)).slice(0,4).map(k=>({id:k,label:collectionLabels[k],photo:''}))
    :[...customCollections.values()].filter(card=>availableCollections.has(card.id));
  const fragment=document.createDocumentFragment();
  for(const card of cards){
    const button=document.createElement('button');button.type='button';button.className='collection-box';
    button.dataset.collection=card.id;button.setAttribute('aria-pressed','false');
    const img=document.createElement('img');img.className='collection-photo';img.alt='';img.loading='lazy';img.decoding='async';img.fetchPriority='low';
    const label=document.createElement('span');label.className='collection-label';label.textContent=card.label;
    button.append(img,label);fragment.append(button);
  }
  for(const img of group.querySelectorAll('img'))img._cancelThumbnail?.();
  group.replaceChildren(fragment);
  for(const [index,button] of [...group.children].entries()){
    const card=cards[index],choices=visible.filter(p=>collectionMatches(p,card.id));
    const hero=choices.find(p=>!soldOut(p)&&!p.labelNote)||choices.find(p=>!soldOut(p))||choices[0];
    const img=button.querySelector('img');
    const singleArrival=choices.length===1 && /new[ -]arrivals/i.test(card.label);
    if(!singleArrival && /^\/product-media\/[a-f0-9]{64}\.webp$/.test(card.photo||'')){
      img.onerror=()=>{img.onerror=null;catalogueThumbnail(img,hero);};img.src=card.photo;
    }else catalogueThumbnail(img,hero);
  }
  group.hidden=!cards.length;
  group.removeAttribute('inert');
  group.removeAttribute('aria-busy');
  document.querySelector('.mobile-category-heading').hidden=!cards.length;
  if(cards.length)group.style.gridTemplateColumns='repeat('+Math.min(cards.length,4)+',minmax(0,1fr))';
  syncCollectionLinks();
  setCollectionFromHash();
}
function syncCollectionLinks(){
  for(const scope of document.querySelectorAll('#settingsModal details,#settingsModal .mobile-menu-collections,.mc-footer-links')){
    const used=new Set();
    for(const a of scope.querySelectorAll('a[href^="#"]')){
      const key=a.dataset.originalCollection||a.hash.slice(1);
      if(!legacyCollectionKeys.includes(key))continue;
      a.dataset.originalCollection=key;
      const choice=availableCollections.has(key)&&!used.has(key)?key:
        ['shirts','hoodies','kurtis','men','women','jackets','sneakers'].find(k=>availableCollections.has(k)&&!used.has(k));
      a.hidden=!choice;
      if(choice){used.add(choice);a.href='#'+choice;a.textContent=collectionLabels[choice];}
    }
  }
}
function setCollectionFromHash(){
  const key=location.hash.slice(1).toLowerCase();
  if(catalogueReady&&(collectionKeys.includes(key)||/^collection-[a-z0-9-]{1,60}$/.test(key))&&!availableCollections.has(key)){
    history.replaceState(history.state,'',location.pathname+location.search+'#shop');
    requestAnimationFrame(()=>byId('shop')?.scrollIntoView({block:'start'}));
  }
  activeCollection=availableCollections.has(key)?key:'all';
  document.body.classList.toggle('collection-page',activeCollection!=='all');
  document.querySelectorAll('button[data-collection]').forEach(a=>{
    const selected=a.dataset.collection===activeCollection;
    a.classList.toggle('active',selected);a.setAttribute('aria-pressed',String(selected));
  });
  document.querySelector('#shop .heading h2').textContent=activeCollection==='all'?'Shop the collection':collectionLabels[activeCollection];
  document.querySelector('#shop .heading .muted').textContent=activeCollection==='all'?'FIND YOUR FIT.':'CURATED FOR YOU.';
  renderProducts();
}
function resetCollectionControls(clearQuery=true){
  resetRefine();hideRefine();
  $('#category').value='All categories';$('#sort').value='featured';$('#aerlonHeaderSearchInput').value='';
  const url=new URL(location.href);
  if(clearQuery&&url.searchParams.has('q')){url.searchParams.delete('q');history.replaceState(history.state,'',url);}
}
document.querySelector('.collection-boxes').addEventListener('click',event=>{
  const button=event.target.closest('button[data-collection]');if(!button)return;
  const key=button.dataset.collection;
  const url=new URL(location.href);
  url.hash=activeCollection===key?'shop':key;
  url.searchParams.delete('q');
  history.pushState(null,'',url);
  resetCollectionControls(false);
  setCollectionFromHash();
  byId('shop').scrollIntoView({block:'start'});
});
window.addEventListener('hashchange',event=>{
  if(event.newURL && event.newURL!==location.href)return;
  if(restoredHashURL===location.href){restoredHashURL='';return;}
  if(productSlug()||new URLSearchParams(location.search).has('product'))return;
  if(collectionKeys.includes(location.hash.slice(1))||location.hash==='#shop'||!location.hash)resetCollectionControls();
  setCollectionFromHash();
});
function deliveryFee(value){return value>0&&value<2000?79:0}
function checkoutDue(){
  const amount=total();
  return Math.round((Math.max(0,amount-(Number(appliedCoupon?.discount)||0))+deliveryFee(amount))*100)/100;
}
let offerRequest,offerSnapshot,offersUntil=0,offerView=0;
function listedOffers(){
  if(!offerRequest||(offerSnapshot&&Date.now()>=offersUntil)){
    offerSnapshot=null;
    offerRequest=api('/api/coupons/public',undefined,5500).then(r=>{
      offerSnapshot=Array.isArray(r.offers)?r.offers:[];
      offersUntil=Date.now()+30000;
      return offerSnapshot;
    }).catch(()=>{
      offerSnapshot=[];
      offersUntil=Date.now()+2500;
      return offerSnapshot;
    });
  }
  return offerRequest;
}
function offerLabel(o){return (o.discountType==='percent'?o.discountValue+'%':money(o.discountValue))+' off'}
const offerBox=$('#midnightOffers'),offerRail=$('#mnOfferTrack'),offerNav=offerBox.querySelector('.mn-nav'),offerHint=$('#mnOfferHint');
const offerArrows=Array.from(offerNav.querySelectorAll('button'));
function syncOfferArrows(){
  const max=offerRail.scrollWidth-offerRail.clientWidth;
  offerNav.hidden=offerBox.hidden||offerBox.getAttribute('aria-busy')==='true'||max<2;
  offerArrows[0].setAttribute('aria-disabled',String(offerRail.scrollLeft<2));
  offerArrows[1].setAttribute('aria-disabled',String(max-offerRail.scrollLeft<2));
}
offerRail.addEventListener('scroll',syncOfferArrows,{passive:true});
if(typeof ResizeObserver==='function')new ResizeObserver(syncOfferArrows).observe(offerRail);
else window.addEventListener('resize',syncOfferArrows,{passive:true});
for(const arrow of offerArrows)arrow.addEventListener('click',()=>{
  if(arrow.getAttribute('aria-disabled')==='true')return;
  const distance=(offerRail.firstElementChild?.offsetWidth||offerRail.clientWidth)+9;
  offerRail.scrollBy({left:Number(arrow.dataset.offerScroll)*distance,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
});
async function showProductOffers(id){
  const view=++offerView,box=offerBox,rail=offerRail;
  const request=listedOffers();
  let available=offerSnapshot;
  if(!available){
    box.hidden=false;
    box.setAttribute('aria-busy','true');
    offerHint.textContent='Checking offers…';
    offerNav.hidden=true;
    const placeholder=document.createElement('span');
    placeholder.className='mn-ticket mn-placeholder';
    placeholder.setAttribute('aria-hidden','true');
    rail.replaceChildren(placeholder);
    available=await request;
  }
  if(view!==offerView)return;
  const offers=available.filter(o=>!o.productId||String(o.productId)===String(id));
  box.removeAttribute('aria-busy');
  offerHint.textContent='Copy for checkout';
  rail.replaceChildren();
  box.hidden=!offers.length;
  for(const o of offers){
    const button=document.createElement('button');
    button.type='button';
    button.className='mn-ticket';
    button.setAttribute('aria-label','Copy code '+o.code+' · '+o.title);
    const title=document.createElement('small'),amount=document.createElement('strong'),min=document.createElement('span'),code=document.createElement('b');
    title.textContent=o.title;
    amount.textContent=offerLabel(o);
    min.textContent=o.minimumSubtotal?'Bag '+money(o.minimumSubtotal)+'+':'No minimum';
    code.textContent=o.code;
    button.title=o.title+' · '+(o.productId?'This product':'Entire cart')+' · '+o.code;
    button.append(title,amount,min,code);
    button.onclick=async()=>{
      try{
        await navigator.clipboard.writeText(o.code);
        code.textContent='Copied ✓';
        setTimeout(()=>code.textContent=o.code,1600);
      }catch{window.prompt('Copy this coupon for checkout',o.code)}
    };
    rail.append(button);
  }
  requestAnimationFrame(()=>{
    if(view!==offerView)return;
    rail.scrollLeft=0;
    syncOfferArrows();
  });
}
async function showCheckoutOffers(){
  const host=$('#checkoutOffers'),toggle=$('#mnChoose');
  toggle.hidden=true;
  toggle.setAttribute('aria-expanded','false');
  toggle.onclick=()=>{
    host.hidden=!host.hidden;
    toggle.setAttribute('aria-expanded',String(!host.hidden));
    toggle.textContent=host.hidden?'View offers':'Hide offers';
  };
  toggle.textContent='View offers';
  host.hidden=true;
  const offers=await listedOffers();
  host.replaceChildren();
  for(const o of offers){
    if(o.productId&&!cart.some(i=>String(i.id)===o.productId))continue;
    const pick=document.createElement('button'),gap=o.minimumSubtotal-total();
    pick.type='button';
    pick.disabled=gap>0;
    pick.textContent=o.code+' · '+(gap>0?'Add '+money(gap)+' more':offerLabel(o)+(o.productId?' on item':''));
    pick.onclick=()=>{
      if($('#applyCouponBtn').disabled)return;
      if(appliedCoupon?.code===o.code)return;
      clearAppliedCoupon();
      $('#couponInput').value=o.code;
      toggle.click();
      $('#couponMessage').textContent='Press Apply to use '+o.code+'.';
    };
    host.append(pick);
  }
  toggle.hidden=!host.childElementCount;
}
function clearAppliedCoupon(message="Bag updated. Please reapply your coupon."){
  if(!appliedCoupon)return;
  appliedCoupon=null;
  const input=$("#couponInput"),msg=$("#couponMessage"),totals=$("#couponTotals");
  if(input)input.value="";
  if(msg)msg.textContent=message;
  if(totals)totals.style.display="none";
  updateCheckoutSummary();
}
function updateCheckoutSummary(){
  const subtotal=total();
  const discount=appliedCoupon?Number(appliedCoupon.discount)||0:0;
  const finalTotal=checkoutDue();
  $("#checkoutShipping").textContent=deliveryFee(subtotal)?money(deliveryFee(subtotal)):"Free";
  const summary=$("#checkoutSummary");
  if(summary)summary.textContent=appliedCoupon
    ? "Subtotal: "+money(subtotal)+". Coupon "+appliedCoupon.code+" saves "+money(discount)+". Estimated total: "+money(finalTotal)+"."
    : "Order subtotal: "+money(subtotal)+". Total: "+money(finalTotal)+".";
  const checkoutSubtotal=$("#checkoutSubtotal"),checkoutDiscount=$("#checkoutDiscount"),checkoutDiscountRow=$("#checkoutDiscountRow"),checkoutGrand=$("#checkoutGrandTotal");
  if(checkoutSubtotal)checkoutSubtotal.textContent=money(subtotal);
  if(checkoutDiscount)checkoutDiscount.textContent="−"+money(discount);
  if(checkoutDiscountRow)checkoutDiscountRow.hidden=!discount;
  if(checkoutGrand)checkoutGrand.textContent=money(finalTotal);
  const dock=$("#checkoutDockTotal");if(dock)dock.textContent=money(finalTotal);
  $("#removeCoupon").hidden = !appliedCoupon;
  if (!$("#placeOrder").disabled) $("#placeOrder").textContent = "Place order";
  const totals=$("#couponTotals");
  if(totals){
    totals.style.display=appliedCoupon?"block":"none";
    $("#couponSubtotal").textContent=money(subtotal);
    $("#couponDiscount").textContent="−"+money(discount);
    $("#couponTotal").textContent=money(finalTotal);
  }
}
async function applyCoupon(){
  const input=$("#couponInput"),msg=$("#couponMessage"),btn=$("#applyCouponBtn");
  const code=(input?.value||"").trim().toUpperCase();
  if(!cart.length){if(msg)msg.textContent="Add a product to your bag before applying a coupon.";return}
  if(!code){if(msg)msg.textContent="Enter a coupon code first.";return}
  if(btn?.disabled||$("#placeOrder").disabled)return;
  const snapshot=JSON.stringify(payload().items);
  if(btn){btn.disabled=true;btn.textContent="CHECKING…"}
  try{
    const result=await api("/api/coupons/validate", { couponCode: code, items: payload().items });
    if(!result||result.ok===false||!result.code)throw new Error(result?.error||"This coupon could not be applied.");
    if(snapshot!==JSON.stringify(payload().items)||code!==input.value.trim().toUpperCase()||Number(result.subtotal)!==total())throw new Error("Your bag or code changed. Check it and apply again.");
    const discount=Number(result.discount);
    if(!Number.isFinite(discount)||discount<0)throw new Error("The server returned an invalid discount.");
    appliedCoupon={code:String(result.code).toUpperCase(),discount:Math.min(total(),discount)};
    if(input)input.value=appliedCoupon.code;
    if(msg)msg.textContent=appliedCoupon.code+" applied · Saved "+money(discount);
    updateCheckoutSummary();
    toast("Coupon "+appliedCoupon.code+" applied.");
  }catch(err){
    appliedCoupon=null;
    if(msg)msg.textContent=err.message||"Could not validate this coupon.";
    const totals=$("#couponTotals");if(totals)totals.style.display="none";
    updateCheckoutSummary();
  }finally{if(btn){btn.disabled=false;btn.textContent="APPLY"}}
}
$("#couponInput").addEventListener("input",e=>{
  const value=e.target.value;
  if(appliedCoupon&&value.trim().toUpperCase()!==appliedCoupon.code){
    clearAppliedCoupon("Code changed. Press Apply to confirm.");
    e.target.value=value;
  }
});
$("#applyCouponBtn").addEventListener("click",applyCoupon);
$("#couponInput").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();applyCoupon()}});
function cartKey(item){return [item.id,item.color||'',item.size||''].join('::')}
function add(id,color='',size=''){const key=cartKey({id,color,size});const i=cart.find(x=>cartKey(x)===key);const product=products.find(x=>String(x.id)===String(id)),quantity=variantQuantity(product,color,size);if(quantity!==null&&(i?.quantity||0)>=quantity){toast('This size has limited availability. Please choose another size or quantity.');return false;}if(i&&i.quantity>=10){toast('Maximum 10 units per product variant.');return false;}clearAppliedCoupon();if(i)i.quantity++;else cart.push({id,color,size,quantity:1});renderCart();window.aerlonStep?.("bag");toast("Added to your bag");return true;}
function change(key,d){const i=cart.find(x=>cartKey(x)===key);if(!i)return;const p=products.find(x=>String(x.id)===String(i.id)),available=variantQuantity(p,i.color,i.size);if(d>0&&available!==null&&i.quantity+d>available){toast('This size has limited availability.');return;}if(d>0&&i.quantity>=10){toast('Maximum 10 units per product variant.');return}clearAppliedCoupon();i.quantity+=d;if(i.quantity<1)cart=cart.filter(x=>cartKey(x)!==key);renderCart()}
function renderCart(){
  const drawer=byId('drawer'), root=byId('cartItems');
  const count=cart.reduce((sum,item)=>sum+Number(item.quantity),0);
  const countLabel=count+' item'+(count===1?'':'s');
  byId('count').textContent=count;
  byId('bagBtn').setAttribute('aria-label','Open shopping bag, '+countLabel);
  byId('bagCountLabel').textContent=countLabel;
  drawer.classList.toggle('is-empty',!count);
  byId('checkoutBtn').disabled=!count;
  const focused=document.activeElement;
  const index=[...root.children].findIndex(row=>row.contains(focused));
  const action=focused.dataset?.bagAction;
  const previousScroll=root.scrollTop;
  root.replaceChildren();
  if(!count){
    const message=document.createElement('div');
    message.className='bag-empty';
    const title=document.createElement('strong');
    title.textContent='Your bag is empty';
    const copy=document.createElement('p');
    copy.textContent='Choose a style and size to get started.';
    message.append(title,copy);
    root.append(message);
  }
  for(const item of cart){
    const product=products.find(p=>String(p.id)===String(item.id));
    if(!product)continue;
    const key=cartKey(item);
    const row=document.createElement('article');
    row.className='cartrow';
    const image=document.createElement('img');
    catalogueThumbnail(image,product,160);
    image.alt='';
    const details=document.createElement('div');
    const title=document.createElement('strong');
    title.textContent=product.name;
    const variant=document.createElement('p');
    variant.className='muted';
    variant.textContent=[item.color,item.size].filter(Boolean).join(' · ');
    const label=[product.name,variant.textContent].filter(Boolean).join(', ');
    const price=makePriceElement(product,'price aerlon-price--md',item.quantity);
    const controls=document.createElement('div');
    controls.className='bag-controls';
    const qty=document.createElement('div');
    qty.className='qty';
    function control(action,caption,description,handler){
      const button=document.createElement('button');
      button.type='button';
      button.dataset.bagAction=action;
      button.textContent=caption;
      button.setAttribute('aria-label',description+' '+label);
      button.onclick=handler;
      return button;
    }
    const minus=control('minus','−',item.quantity===1?'Remove':'Decrease quantity of',()=>change(key,-1));
    const num=document.createElement('span');
    num.textContent=item.quantity;
    const plus=control('plus','+','Increase quantity of',()=>change(key,1));
    const stock=variantQuantity(product,item.color,item.size);
    plus.disabled=item.quantity>=Math.min(10,stock??10);
    const remove=control('remove','Remove','Remove from bag:',()=>{
      clearAppliedCoupon();
      cart=cart.filter(other=>cartKey(other)!==key);
      renderCart();
    });
    remove.className='remove';
    qty.append(minus,num,plus);
    controls.append(qty,remove);
    details.append(title,variant,price,controls);
    row.append(image,details);
    root.append(row);
  }
  byId('subtotal').textContent=money(total());
  byId('bagShipping').textContent=!cart.length?'':deliveryFee(total())?'Shipping ₹79 · Total '+money(total()+79)+' · Add '+money(2000-total())+' for free shipping':'Free shipping unlocked';
  root.scrollTop=previousScroll;
  if(index>=0 && action){
    const row=root.children[Math.min(index,root.children.length-1)];
    const buttons=[...row.querySelectorAll('button:enabled')];
    (buttons.find(b=>b.dataset.bagAction===action)||buttons[0]||byId('continueShoppingFooter')).focus();
  }
}
function total(){return cart.reduce((s,i)=>s+effectivePrice(products.find(p=>p.id===i.id)||{})*i.quantity,0)}
byId('drawer').addEventListener('keydown',event=>{
  if(event.key==='Escape'){event.preventDefault();showBag(false);return;}
  if(event.key!=='Tab')return;
  const controls=[...event.currentTarget.querySelectorAll('button:enabled,a[href]')].filter(el=>el.getClientRects().length);
  const first=controls[0],last=controls.at(-1);
  if(event.shiftKey&&event.target===first){event.preventDefault();last.focus();}
  else if(!event.shiftKey&&event.target===last){event.preventDefault();first.focus();}
});
function showBag(show){
  const drawer=$("#drawer"),trigger=$("#bagBtn");
  if(!show&&drawer.contains(document.activeElement))trigger.focus({preventScroll:true});
  drawer.inert=!show;
  drawer.classList.toggle("show",show);
  $("#shade").classList.toggle("show",show);
  trigger.setAttribute("aria-expanded",String(show));
  if(show)$("#closeBag").focus({preventScroll:true});
}
$("#bagBtn").setAttribute("aria-controls","drawer");
$("#bagBtn").setAttribute("aria-expanded","false");
function showCheckout(show){if(show){window.aerlonStep?.("checkout");refreshCheckoutMethods();renderCheckoutItems();updateCheckoutSummary()}$("#checkout").classList.toggle("show",show)}
function renderCheckoutItems(){
  const root=$("#checkoutItems");if(!root)return;
  root.replaceChildren();
  let count=0;
  for(const item of cart){
    const p=products.find(x=>String(x.id)===String(item.id));if(!p)continue;
    const quantity=Number(item.quantity)||1;
    count+=quantity;
    const key=cartKey(item),row=document.createElement('div');row.className='checkout-line-item';
    const img=document.createElement('img');
    img.alt=p.name||'Product';catalogueThumbnail(img,p,160);
    const copy=document.createElement('div');copy.className='checkout-line-copy';
    const title=document.createElement('strong');title.textContent=p.name||'Product';
    const variant=document.createElement('small');variant.textContent=[item.color,item.size].filter(Boolean).join(' · ');
    const qty=document.createElement('div');qty.className='checkout-quantity';
    const minus=document.createElement('button');minus.type='button';minus.textContent='−';minus.setAttribute('aria-label','Decrease quantity of '+(p.name||'product'));
    minus.dataset.checkoutQuantity=key;minus.dataset.delta='-1';
    const amount=document.createElement('span');amount.className='checkout-quantity-value';amount.textContent=quantity;amount.setAttribute('aria-label','Quantity '+quantity);
    const plus=document.createElement('button');plus.type='button';plus.textContent='+';plus.setAttribute('aria-label','Increase quantity of '+(p.name||'product'));
    plus.dataset.checkoutQuantity=key;plus.dataset.delta='1';plus.disabled=quantity>=10;
    qty.append(minus,amount,plus);copy.append(title,variant,qty);
    if(!item.size||(!item.color&&((p.colors||[]).length||(p.inventoryVariants||[]).length))){
      const warning=document.createElement('span');warning.className='checkout-item-warning';
      const note=document.createElement('span');note.textContent='⚠ Please select your size and colour.';
      const fix=document.createElement('button');fix.type='button';fix.textContent='Select size';fix.dataset.fixVariant=key;
      warning.append(note,fix);copy.append(warning);
    }
    const price=document.createElement('strong');price.className='checkout-line-price';
    price.append(makePriceElement(p,'price aerlon-price--md',quantity));
    row.append(img,copy,price);root.append(row);
  }
  if(!count){
    const empty=document.createElement('p');empty.className='muted';
    empty.textContent='Your bag is empty. Return to the collection to add products.';root.append(empty);
  }
  const countEl=$("#checkoutItemCount");
  if(countEl)countEl.textContent=count+' item'+(count===1?'':'s');
  const sub=$("#checkoutSubtotal"),discount=$("#checkoutDiscount"),discountRow=$("#checkoutDiscountRow"),grand=$("#checkoutGrandTotal");
  if(sub)sub.textContent=money(total());
  const saving=appliedCoupon?Number(appliedCoupon.discount)||0:0;
  if(discount)discount.textContent='−'+money(saving);
  if(discountRow)discountRow.hidden=!saving;
  if(grand)grand.textContent=money(checkoutDue());
}
function payload(){return{customer:{name:$("#name").value.trim(),email:$("#email").value.trim(),phone:$("#phone").value.trim(),address:$("#address").value.trim(),house:$("#house").value.trim(),state:$("#state").value.trim(),landmark:$("#landmark").value.trim(),addressType:$("#addressType").value,city:$("#city").value.trim(),postalCode:$("#pin").value.trim()},items:cart.map(i=>({id:i.id,quantity:i.quantity,color:i.color||'',size:i.size||''})),couponCode:appliedCoupon?.code||""}}
$("#bagBtn").onclick=()=>showBag(true);$("#closeBag").onclick=()=>showBag(false);$("#shade").onclick=()=>showBag(false);$("#checkoutBtn").onclick=()=>{if(!cart.length)return toast("Your bag is empty");updateCheckoutSummary();showBag(false);showCheckout(true);$("#closeCheckout").focus({preventScroll:true})};$("#closeCheckout").onclick=()=>showCheckout(false);
function searchAllCollections(push){
  const input=byId('aerlonHeaderSearchInput');
  const url=new URL(location.href);
  const query=input.value.trim();
  if(query)url.searchParams.set('q',query);
  else url.searchParams.delete('q');
  url.hash='shop';
  if(url.href!==location.href)history[push?'pushState':'replaceState']({storeSearch:true},'',url);
  resetRefine();hideRefine();
  byId('category').value='All categories';
  setCollectionFromHash();
}
$("#aerlonHeaderSearchInput").oninput=()=>{
  if(!byId('productModal').classList.contains('show') && byId('aerlonHeaderSearchInput').value.trim() && activeCollection!=='all')searchAllCollections(true);
  else {
    if(history.state?.storeSearch && !byId('productModal').classList.contains('show')){
      const url=new URL(location.href),q=byId('aerlonHeaderSearchInput').value.trim();
      if(q)url.searchParams.set('q',q);else url.searchParams.delete('q');
      history.replaceState(history.state,'',url);
    }
    renderProducts();
  }
  if($("#aerlonHeaderSearchInput").value.trim() && document.activeElement===$("#aerlonHeaderSearchInput"))scrollToResults();
};
$("#category").onchange=renderProducts;$("#sort").onchange=renderProducts;$("#year").textContent=new Date().getFullYear();
// Extra storefront features: wishlist/recently viewed/theme are stored on this device.
// Upgrade browser data saved before the storefront rename.
try {
  for (const suffix of ['cart', 'wishlist', 'recent', 'theme', 'recent_orders', 'session']) {
    const oldKey = `modecraft_${suffix}_v1`;
    const newKey = `aerlon_${suffix}_v1`;
    const saved = localStorage.getItem(oldKey);
    if (saved === null) continue;
    if (localStorage.getItem(newKey) === null) localStorage.setItem(newKey, saved);
    localStorage.removeItem(oldKey);
  }
} catch { /* Storage may be disabled in private browsing. */ }
const STORE={wish:'aerlon_wishlist_v1',recent:'aerlon_recent_v1',theme:'aerlon_theme_v1',orders:'aerlon_recent_orders_v1'};
let selectedProduct=null,selectedColorProduct=null;
const safeRead=(key,fallback=[])=>{try{const raw=localStorage.getItem(key);if(raw===null)return fallback;const value=JSON.parse(raw);if(Array.isArray(fallback))return Array.isArray(value)?value:fallback;if(fallback===null)return value&&typeof value==='object'?value:fallback;return typeof value===typeof fallback?value:fallback}catch{return fallback}};
const safeWrite=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value));return true}catch(error){console.warn('AERLON could not save local preference.');return false}};
const safeRemove=key=>{try{localStorage.removeItem(key)}catch(error){console.warn('AERLON could not clear local preference.')}};
function byId(id){return document.getElementById(id)}
function productTrigger(card,p){
  const trigger=document.createElement('a');
  trigger.href=window.AerlonSEO?.canonical(p)||'/?product='+encodeURIComponent(p.id);
  trigger.className='product-open';
  trigger.style.cssText='all:unset;cursor:pointer;font:inherit;color:inherit';
  trigger.textContent=p.name||'Product';
  trigger.setAttribute('aria-label','Open '+trigger.textContent+' product details');
  trigger.setAttribute('aria-haspopup','dialog');
  // Keep the keyboard ring in CSS so tapping the photo does not frame the title.
  card.addEventListener('click',event=>{
    if(event.target!==trigger&&event.target.closest('button,a'))return;
    if(event.ctrlKey||event.metaKey||event.altKey||event.shiftKey||event.button>0)return;
    event.preventDefault();
    trigger.focus({preventScroll:true});
    openProduct(p.id,Number(card.querySelector('.rack-media')?.dataset.imageIndex||0));
  });
  return trigger;
}
// One set of purchase buttons. On phones dock it inside the scrollable popup.
const phoneProduct=matchMedia('(max-width:760px)');
function placePurchaseActions(){
  const box=byId('veilProduct'),actions=box.querySelector('.detail-purchase-actions');
  if(phoneProduct.matches)box.append(actions);
  else byId('detailRestock').before(actions);
}
placePurchaseActions();
phoneProduct.addEventListener('change',placePurchaseActions);
function syncProductTop(){
  const nav=document.querySelector('.nav');
  const bottom=nav?Math.max(0,Math.ceil(nav.getBoundingClientRect().bottom)):0;
  byId('productModal').style.setProperty('--product-modal-top',bottom+'px');
}
window.addEventListener('resize',()=>{
  if(byId('productModal').classList.contains('show'))syncProductTop();
});
let productOpener=null;
function openModal(id){
  const modal=byId(id);
  if(id==='productModal'){
    if(!modal.classList.contains('show')){
      productOpener=document.activeElement;
      syncProductTop();
    }
    modal.classList.add('product-modal-below-header');
  }
  modal.classList.add('show');
  if(id==='productModal')modal.querySelector('[data-close="productModal"]').focus({preventScroll:true});
}
function closeModal(id,fromHistory=false){
  const modal=byId(id);
  modal.classList.remove('show');
  if(id==='productModal'){
    if(!fromHistory)leaveProductAddress();
    byId('detailImage').closest('.detailhero')._cancelPhotos?.();
    restoreShopMetadata?.();
    restoreShopMetadata=null;
    modal.classList.remove('product-modal-below-header');
    const target=productOpener;
    productOpener=null;
    if(target?.isConnected&&target!==document.body)target.focus({preventScroll:true});
    else byId('aerlonHeaderSearchInput')?.focus({preventScroll:true});
  }
}
document.addEventListener('keydown',event=>{
  const modal=byId('productModal');
  if(!modal.classList.contains('show')||event.defaultPrevented)return;
  const zoom=byId('imageZoomOverlay');
  const scope=zoom&&!zoom.hidden?zoom:modal;
  if(event.key==='Escape'&&scope===modal){
    if(!byId('vlNote').hidden){event.preventDefault();dismissLensNote(true);return}
    event.preventDefault();
    closeModal('productModal');
    return;
  }
  if(event.key!=='Tab')return;
  const controls=Array.from(scope.querySelectorAll('button,input,select,textarea,a[href],summary,[tabindex]'))
    .filter(el=>el.tabIndex>=0&&!el.matches(':disabled')&&!el.closest('[inert],[hidden]')&&el.getClientRects().length&&getComputedStyle(el).visibility==='visible');
  const first=controls[0],last=controls.at(-1);
  if(!first)return;
  if(!scope.contains(document.activeElement)||document.activeElement===(event.shiftKey?first:last)){
    event.preventDefault();
    (event.shiftKey?last:first).focus();
  }
});
function showOrderSuccess(orderId,message,paymentLabel,receipt){
  const title=byId('orderSuccessTitle'), details=byId('successReceiptDetails');
  const firstName=typeof receipt?.firstName==='string'?receipt.firstName.trim().slice(0,80):'';
  title.textContent=firstName?'Thank you, '+firstName+'.':'Thank you.';
  const fmt=v=>typeof v==='number'&&Number.isFinite(v)?new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:2}).format(v):'—';
  const items=byId('successReceiptItems');items.replaceChildren();
  const rows=Array.isArray(receipt?.items)?receipt.items:[];
  for(const item of rows){
    const li=document.createElement('li'), info=document.createElement('div'), name=document.createElement('strong'), meta=document.createElement('small'), price=document.createElement('span');
    name.textContent=String(item.name||'Item');
    meta.textContent=[item.color,item.size,'Qty '+item.quantity].filter(Boolean).join(' · ');
    price.textContent=fmt(Number(item.unitPrice)*Number(item.quantity));
    info.append(name,meta);li.append(info,price);items.append(li);
  }
  byId('successReceiptSubtotal').textContent=fmt(receipt?.subtotal);
  byId('successReceiptDiscount').textContent=typeof receipt?.discount==='number'&&receipt.discount>0?'−'+fmt(receipt.discount):fmt(0);
  byId('successReceiptShipping').textContent=receipt?.shipping===0?'Free':fmt(receipt?.shipping);
  byId('successReceiptTotal').textContent=fmt(receipt?.total);
  byId('successReceiptPayment').textContent=receipt?.paymentMethod==='COD'?'Cash on delivery · Due on delivery':receipt?.paymentMethod==='GIFT'&&receipt?.paymentStatus==='paid'?'Gift card · Paid':'Order received';
  const destination=[receipt?.city,receipt?.state].filter(Boolean).join(', ');
  byId('successReceiptDestination').textContent=destination;
  byId('successReceiptDestination').parentElement.hidden=!destination;
  details.hidden=!(receipt&&rows.length&&typeof receipt.total==='number'&&Number.isFinite(receipt.total));
  const reference=byId('successOrderId'),copy=byId('copyOrderRef');
  reference.textContent=orderId||'Reference unavailable';
  copy.hidden=!orderId;
  copy.textContent='Copy order ID';
  copy.onclick=async()=>{
    try{
      await navigator.clipboard.writeText(String(orderId));
      copy.textContent='Order ID copied';
    }catch{
      const range=document.createRange();
      range.selectNodeContents(reference);
      const selection=window.getSelection();
      selection.removeAllRanges();selection.addRange(range);
      copy.textContent='ID selected · Copy manually';
    }
  };
  byId('orderSuccessMessage').textContent=message||'Your order has been accepted by the store.';
  byId('successPaymentNote').textContent=paymentLabel==='GIFT'?'Your gift card payment was confirmed. Your order reference is ready.':paymentLabel==='ONLINE'?'Payment verification was completed by the store.':'Your order has been placed successfully. Keep this reference handy to check the latest status.';
  openModal('orderSuccessModal');window.aerlonStep?.("confirmation");
}
function showLoginSuccess(isSignup){
  byId('loginSuccessTitle').textContent=isSignup?'Your account is ready.':'You’re signed in.';
  byId('loginSuccessMessage').textContent=isSignup?'Welcome to AERLON. Your account was created successfully.':'Welcome back. You can now continue exploring your saved styles and orders.';
  openModal('loginSuccessModal');
}
// Use one gesture stream for touch, pen and mouse. The browser still owns scrolling and pinch zoom.
function bindPhotoSwipe(surface, step){
  if(surface._photoStep){surface._photoStep=step;return}
  surface._photoStep=step;
  surface.classList.add('photo-swipe');
  let start=null,blockUntil=0;
  surface.addEventListener('pointerdown',e=>{
    if(!e.isPrimary){start=null;return}
    blockUntil=0;
    if(e.button!==0||e.target.closest('button,a'))return;
    start={id:e.pointerId,x:e.clientX,y:e.clientY};
    e.target.setPointerCapture?.(e.pointerId);
  });
  surface.addEventListener('pointercancel',()=>{start=null});
  surface.addEventListener('pointerup',e=>{
    if(!start||start.id!==e.pointerId)return;
    const dx=e.clientX-start.x,dy=e.clientY-start.y;
    start=null;
    if(Math.abs(dx)<26||Math.abs(dx)<Math.abs(dy)*1.2)return;
    blockUntil=performance.now()+450;
    surface._photoStep(dx<0?1:-1);
  });
  surface.addEventListener('click',e=>{
    if(e.detail&&performance.now()<blockUntil){
      e.preventDefault();e.stopImmediatePropagation();blockUntil=0;
    }
  },true);
  surface.addEventListener('dragstart',e=>e.preventDefault());
}
function attachPhotos(surface,img,product,detail=false,start=0,feature=false){
  surface._cancelPhotos?.();
  const urls=productImages(product);
  const dots=detail?byId('detailThumbs'):null;
  const counter=detail?byId('detailImageCounter'):null;
  const caption=n=>Array.isArray(product.photoDescriptions)?product.photoDescriptions.find(row=>row?.url===urls[n])?.text||'':'';
  const wrap=i=>(i%urls.length+urls.length)%urls.length;
  let visible=-1, requested=0, pending=null, warm=null, disposed=false;
  const retry=document.createElement('button');
  retry.type='button';
  retry.className='photo-retry';
  retry.textContent='Retry photo';
  retry.hidden=true;
  // The detail hero is a button itself. Keep Retry beside it for keyboard users.
  if (detail) surface.after(retry);
  else surface.append(retry);
  surface._cancelPhotos=()=>{
    disposed=true;
    pending?.cancel();
    warm?.request.cancel();
    surface.removeAttribute('aria-busy');
    retry.remove();
  };
  surface.classList.remove('image-unavailable');
  delete surface.dataset.imageIndex;
  img.removeAttribute('src');
  img.style.visibility='hidden';
  // Keep full detail for zoom. Only the wide feature needs a larger catalogue asset.
  const wideFeature=feature && matchMedia('(min-width:980px)').matches;
  const sources=n=>photoCandidates(product,urls[n],detail||wideFeature?1280:480);
  function prefetch(delta) {
    const net=navigator.connection;
    if(!detail || urls.length<2 || net?.saveData || /2g/.test(net?.effectiveType) ||
       !byId('productModal').classList.contains('show'))return;
    const n=wrap(visible+delta);
    warm={index:n,request:preparePhoto(sources(n),'low')};
  }
  function unavailable(index){
    surface.removeAttribute('aria-busy');
    if(visible<0)surface.classList.add('image-unavailable');
    if(detail&&!zoomOverlay.hidden)closeImageZoom();
    if(detail&&urls.length)window.aerlonStep?.('photoError');
    retry.hidden=!urls.length;
    retry.setAttribute('aria-label','Retry photo '+(index+1)+' of '+urls.length);
    retry.onclick=e=>{
      e.stopPropagation();
      if(detail){surface.focus({preventScroll:true});window.aerlonStep?.('photoRetry')}
      show(index);
    };
    if(detail&&visible<0)displayLens(false);
    if(detail)counter.textContent=visible<0?'Photo unavailable':(visible+1)+' / '+urls.length+' · Photo '+(index+1)+' unavailable';
  }
  async function show(index,delta=1,allowAlternate=false){
    if(disposed || !urls.length)return;
    requested=wrap(index);
    pending?.cancel();
    pending=null;
    retry.hidden=true;
    if(visible===requested){
      surface.removeAttribute('aria-busy');
      if(detail)counter.textContent=urls.length>1?(visible+1)+' / '+urls.length:'';
      return;
    }
    const n=requested;
    const reuse=warm?.index===n;
    if(warm&&!reuse)warm.request.cancel();
    const request=reuse?warm.request:preparePhoto(sources(n),detail?'high':'auto');
    warm=null;
    request.image.fetchPriority=detail?'high':'auto';
    pending=request;
    surface.setAttribute('aria-busy','true');
    const photo=await request.ready;
    if(disposed || pending!==request || !surface.isConnected)return;
    pending=null;
    if(!photo){
      if(allowAlternate && visible<0 && urls.length>1)return show(n+delta,delta,false);
      unavailable(n);
      return;
    }
    // Commit the decoded node, its label, counter and selection together.
    if(img.id)photo.id=img.id;
    if(!detail){photo.width=800;photo.height=1000}
    photo.alt=product.name+' image '+(n+1)+' of '+urls.length+(caption(n)?' · '+caption(n):'');
    if(detail)surface.setAttribute('aria-label',photo.alt+'. Enlarge product photo. Swipe or use arrow keys to change photos.');
    img.replaceWith(photo);
    img=photo;
    visible=n;
    surface.dataset.imageIndex=String(n);
    surface.removeAttribute('aria-busy');
    surface.classList.remove('image-unavailable');
    if(!detail){rackBackdrop(product,img,surface);return}
    lastGoodPhoto.set(product.id,urls[n]);
    if(!zoomOverlay.hidden){zoomImage.src=img.src;zoomImage.alt=img.alt+' — enlarged'}
    counter.textContent=urls.length>1?(n+1)+' / '+urls.length:'';
    Array.from(dots.children).forEach((button,i)=>{
      button.classList.toggle('active',i===n);
      button.setAttribute('aria-current',String(i===n));
    });
    const thumb=dots.children[n];
    if(thumb && urls.length>5 && dots.scrollWidth>dots.clientWidth) dots.scrollLeft=thumb.offsetLeft-(dots.clientWidth-thumb.offsetWidth)/2;
    displayLens(n===0);
    prefetch(delta);
  }
  function move(delta){if(urls.length>1)show(requested+delta,delta)}
  if(detail||urls.length>1)bindPhotoSwipe(surface,move);
  if(detail){
    bindPhotoSwipe(zoomOverlay,move);
    displayLens(false);
    byId('vlLens').setAttribute('aria-expanded','true');
    const previous=byId('vlPrev'),next=byId('vlNext');
    previous.hidden=next.hidden=dots.hidden=urls.length<2;
    previous.onclick=()=>move(-1);
    next.onclick=()=>move(1);
    dots.replaceChildren();
    dots.scrollLeft=0;
    urls.forEach((url,n)=>{
      const dot=document.createElement('button');
      dot.type='button';dot.className='slider-dot';
      dot.setAttribute('aria-label','Show image '+(n+1)+' of '+urls.length+(caption(n)?' · '+caption(n):''));
      dot.onclick=()=>show(n);
      // New catalogue photos may not have a 160px build derivative yet.
      // Load the exact photo at low priority and retain the numeric control only
      // when every available source fails. Existing products keep their WebPs.
      const candidates=photoCandidates(product,url,160);
      const thumb=new Image(42,50);
      thumb.alt='';thumb.decoding='async';thumb.fetchPriority='low';thumb.loading='lazy';
      let candidate=0;
      thumb.onerror=()=>{
        if(disposed || !thumb.isConnected)return;
        if(++candidate<candidates.length){thumb.src=candidates[candidate];return;}
        dot.replaceChildren(String(n+1));
      };
      dot.append(thumb);
      dots.append(dot);
      thumb.src=candidates[candidate];
    });
    surface.tabIndex=0;
    surface.setAttribute('role','button');
    surface.setAttribute('aria-label','Enlarge product photo. Swipe or use arrow keys to change photos.');
    surface.onkeydown=e=>{
      if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();move(e.key==='ArrowRight'?1:-1)}
      if(e.key==='Enter'||e.key===' '){e.preventDefault();if(!e.repeat)img.click()}
    };
    counter.textContent='';
  }
  if(!urls.length){unavailable(0);return}
  show(start,1,true);
}
function isWished(id){return safeRead(STORE.wish,[]).some(x=>String(x)===String(id))}
async function saveAndOpenWishlist(id, button) {
  button.disabled = true;
  button.setAttribute('aria-busy','true');
  try {
    const saved = safeRead(STORE.wish, []).map(String);
    if (currentCustomer?.id) await api('/api/wishlist/' + encodeURIComponent(id), {});
    if (!saved.includes(String(id)) && !safeWrite(STORE.wish, [...saved, String(id)]) && !currentCustomer?.id) {
      throw new Error('Device storage is unavailable.');
    }
    location.assign('/wishlist.html');
  } catch {
    button.disabled = false;
    button.removeAttribute('aria-busy');
    toast('Could not save this style. Please try again.', true);
  }
}
function productHeart(product) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'product-heart';
  button.classList.toggle('is-saved', isWished(product.id));
  button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.1 5.3a5 5 0 0 0-7 0L12 6.4l-1.1-1.1a5 5 0 0 0-7 7L12 20.5l8.1-8.2a5 5 0 0 0 0-7Z"/></svg>';
  button.setAttribute('aria-label', isWished(product.id) ? 'View '+product.name+' in wishlist' : 'Save ' + product.name + ' and open wishlist');
  button.onclick = event => {
    event.stopPropagation();
    saveAndOpenWishlist(product.id, button);
  };
  return button;
}
window.addEventListener('pagehide', resetTransientPanels);
// Keep the list URL (including its collection or submitted search) on Back.
let returningToList='';
let restoredHashURL='';
function listAddress(){
  const url=new URL(location.href);
  url.pathname='/';
  for(const key of ['product','panel','intent'])url.searchParams.delete(key);
  return url.pathname+url.search+url.hash;
}
function syncProductAddress(product){
  if(location.protocol==='file:')return;
  const path = window.AerlonSEO?.canonical(product) || '/?product='+encodeURIComponent(product.id);
  const destination = new URL(path,location.origin);
  const next=destination.pathname+destination.search;
  if(location.pathname+location.search===next)return;
  const replacing=Boolean(productSlug()||new URLSearchParams(location.search).has('product'));
  // Back restores the exact entry, including /index.html. A canonicalised path
  // makes popstate treat Add to bag as navigation and close the new drawer.
  const state=replacing?history.state:{aerlonList:location.pathname+location.search+location.hash};
  history[replacing?'replaceState':'pushState'](state,'',next);
}
function leaveProductAddress(){
  if(!productSlug()&&!new URLSearchParams(location.search).has('product'))return;
  const previous=history.state?.aerlonList;
  if(typeof previous==='string' && previous.startsWith('/') && !previous.startsWith('//')){
    returningToList=new URL(previous,location.origin).href;
    history.back();
  }else{
    history.replaceState(null,'',listAddress());
  }
}
window.addEventListener('popstate',()=>{
  restoredHashURL=location.href;
  if(returningToList===location.href){returningToList='';return;}
  returningToList='';
  resetTransientPanels();
  if(!catalogueReady)return;
  const params=new URLSearchParams(location.search);
  const target=productSlug()||params.get('product');
  if(target){
    const product=products.find(p=>String(p.id)===target||p.slug===target);
    if(product)openProduct(product.id,0,false);
    return;
  }
  if(byId('productModal').classList.contains('show')){
    closeModal('productModal',true);
    return;
  }
  // Hash-only collection links also deliver popstate in Chromium.
  resetCollectionControls(false);
  byId('aerlonHeaderSearchInput').value=params.get('q')||'';
  setCollectionFromHash();
});
window.addEventListener('pageshow', event => {
  if (event.persisted) {
    resetTransientPanels();
    renderProducts(); renderRecent(); renderWish(); byId('detailWish').disabled = false;
  }
});
let recentTimer;
function rememberProduct(id){
  const ids=safeRead(STORE.recent,[]).filter(x=>String(x)!==String(id));
  ids.unshift(id);
  safeWrite(STORE.recent,ids.slice(0,8));
  // The recent rail is behind the popup. Keep it out of the tap-to-open path.
  clearTimeout(recentTimer);
  recentTimer=setTimeout(renderRecent,350);
}
function renderMiniGrid(rootId,items){const root=byId(rootId);if(!root)return;root.replaceChildren();if(!items.length){root.innerHTML='<p class="muted">Nothing to show yet.</p>';return}items.forEach(p=>{const card=document.createElement('article');card.className='card';const pic=document.createElement('div');pic.className='pic';const img=document.createElement('img');img.loading='lazy';img.decoding='async';catalogueThumbnail(img,p);img.alt=p.name;pic.append(img);pic.onclick=()=>openProduct(p.id);const info=document.createElement('div');info.className='pinfo';const h=document.createElement('h3');h.textContent=p.name;const price=makePriceElement(p,"price aerlon-price--sm");const row=document.createElement('div');row.style.display='flex';row.style.gap='8px';const view=document.createElement('button');view.className='add';view.textContent='VIEW';view.onclick=()=>openProduct(p.id);pic.append(productHeart(p));markSoldOut(p,card,pic);row.append(view);info.append(h,price,row);card.append(pic,info);root.append(card)})}
function renderWish(){
const w=safeRead(STORE.wish,[]),items=w.map(id=>products.find(p=>String(p.id)===String(id))).filter(Boolean);
const menuCount=byId('menuWishCount');if(menuCount)menuCount.textContent=String(items.length);
const countNode=byId('wishCount');if(countNode)countNode.textContent=String(items.length);
}
function renderRecent(){const ids=[...new Set(safeRead(STORE.recent,[]).map(String))],items=ids.map(id=>products.find(p=>String(p.id)===String(id))).filter(Boolean);renderMiniGrid('recentProducts',items)}
let reviewRequest=0;
let activeProductReviews=[];let activeProductReviewSummary={};
function renderProductReviews(){
  const root=byId('reviewList');
  root.replaceChildren();
  const reviews=activeProductReviews.slice();
  const count=Number(activeProductReviewSummary.count)||reviews.length;
  const avg=Number(activeProductReviewSummary.average)||(reviews.length?reviews.reduce((a,r)=>a+Number(r.rating),0)/reviews.length:0);
  const stars=rating=>{
    const el=document.createElement('span'),n=Math.min(5,Math.max(0,Math.round(rating)));
    el.className='ape-review-stars';
    el.textContent='★'.repeat(n)+'☆'.repeat(5-n);
    el.setAttribute('aria-hidden','true');
    return el;
  };
  const link=byId('apeRatingLink');
  link.textContent=count?'★ '+avg.toFixed(1)+' · '+count+' review'+(count===1?'':'s')+' ↓':'Customer reviews ↓';
  const overview=document.createElement('div'),summary=document.createElement('div');
  overview.className='ape-review-overview';
  summary.className='review-summary-line';
  const value=document.createElement('strong');
  value.textContent=count?avg.toFixed(1)+' / 5':'No ratings yet';
  summary.append(value);
  if(count){
    const caption=document.createElement('span');
    caption.textContent=count+' customer review'+(count===1?'':'s');
    summary.append(stars(avg),caption);
  }else summary.append('Tried this style? Share how it fits and feels.');
  overview.append(summary);
  root.append(overview);
  if(!reviews.length)return;
  const controls=document.createElement('div'),list=document.createElement('div');
  controls.className='review-controls';
  list.className='vl-reviews';
  function dropdown(label,items){
    const select=document.createElement('select');
    select.setAttribute('aria-label',label);
    for(const [id,text] of items)select.add(new Option(text,id));
    select.addEventListener('change',draw);
    controls.append(select);
    return select;
  }
  const rating=dropdown('Filter reviews by rating',[['all','All ratings'],['5','5 stars'],['4','4 stars'],['3','3 stars'],['2','2 stars'],['1','1 star']]);
  const sort=dropdown('Sort reviews',[['newest','Newest first'],['highest','Highest rating'],['lowest','Lowest rating']]);
  if(reviews.length===count){
    const distribution=document.createElement('div');
    distribution.className='ape-distribution';
    for(let star=5;star>=1;star--){
      const n=reviews.filter(r=>Number(r.rating)===star).length;
      const row=document.createElement('button'),meter=document.createElement('progress');
      row.type='button';row.className='ape-rating-row';
      row.setAttribute('aria-label','Filter by '+star+' stars, '+n+' reviews');
      row.setAttribute('aria-pressed','false');
      row.disabled=!n;
      row.dataset.score=String(star);
      row.onclick=()=>{rating.value=rating.value===String(star)?'all':String(star);draw()};
      meter.max=count;meter.value=n;meter.setAttribute('aria-hidden','true');
      row.append(star+' ★',meter,String(n));
      distribution.append(row);
    }
    overview.append(distribution);
  }else{
    const latest=document.createElement('small');
    latest.textContent='Showing the latest '+reviews.length+' reviews';
    summary.append(latest);
  }
  root.append(controls,list);
  function draw(){
    for(const bar of overview.querySelectorAll('[data-score]')){
      bar.setAttribute('aria-pressed',String(bar.dataset.score===rating.value));
    }
    const shown=reviews.filter(r=>rating.value==='all'||Number(r.rating)===Number(rating.value));
    shown.sort((a,b)=>sort.value==='highest'?b.rating-a.rating:sort.value==='lowest'?a.rating-b.rating:new Date(b.createdAt||0)-new Date(a.createdAt||0));
    list.replaceChildren();
    if(!shown.length){
      const empty=document.createElement('p');
      empty.textContent='No reviews match this filter.';
      list.append(empty);
    }
    let offset=0;
    function more(){
      for(const r of shown.slice(offset,offset+5)){
        const item=document.createElement('article'),name=document.createElement('strong');
        item.className='reviewitem';name.textContent=r.customerName||'Customer';
        const score=stars(r.rating);
        score.removeAttribute('aria-hidden');score.setAttribute('role','img');
        score.setAttribute('aria-label',r.rating+' out of 5 stars');
        item.append(name,score);
        if(r.verifiedPurchase===true){
          const verified=document.createElement('span');
          verified.className='verified-purchase';verified.textContent='Verified purchase';item.append(verified);
        }
        if(r.createdAt){
          const date=document.createElement('small');
          date.className='muted';date.textContent=new Date(r.createdAt).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'});
          item.append(date);
        }
        const comment=document.createElement('p');
        comment.textContent=r.comment||'';
        if(r.title){
          const title=document.createElement('b');title.textContent=r.title+' — ';comment.prepend(title);
        }
        item.append(comment);list.append(item);
      }
      offset+=5;
      if(offset<shown.length){
        const next=document.createElement('button');
        next.type='button';next.textContent='Show more reviews ('+(shown.length-offset)+')';
        next.onclick=()=>{next.remove();more()};list.append(next);
      }
    }
    more();
  }
  draw();
}
async function loadProductReviews(productId){
  const request=++reviewRequest;
  const root=byId('reviewList');root.setAttribute('aria-busy','true');root.textContent='Loading customer reviews…';byId('apeRatingLink').textContent='Customer reviews ↓';
  try{const result=await api('/api/products/'+encodeURIComponent(productId)+'/reviews');if(request!==reviewRequest||!selectedProduct||String(selectedProduct.id)!==String(productId))return;activeProductReviews=Array.isArray(result.reviews)?result.reviews:[];activeProductReviewSummary=result.summary||{};
    const schema=byId('aerlonProductSchema');
    if(window.AerlonSEO&&schema&&byId('productModal').classList.contains('show')){
      schema.textContent=JSON.stringify(window.AerlonSEO.product(selectedProduct,selectedProduct.inventoryState==="unavailable"?undefined:!soldOut(selectedProduct),activeProductReviewSummary));
    }
    renderProductReviews()}
  catch(err){
    if(request!==reviewRequest)return;
    root.textContent='Reviews are unavailable right now. ';
    const retry=document.createElement('button');retry.type='button';retry.textContent='Try again';
    retry.onclick=()=>loadProductReviews(productId);root.append(retry);
  }finally{if(request===reviewRequest)root.removeAttribute('aria-busy')}
}
function renderRelatedProducts(product){
  const section=byId('relatedProductsSection'),root=byId('relatedProductsGrid');if(!section||!root)return;
  const category=String(product.category||'').trim().toLowerCase();
  const related=products.filter(p=>String(p.id)!==String(product.id)&&!isPreviewOnlyProduct(p)&&!p.isColorVariantChild)
    .sort((a,b)=>Number(String(b.category||'').trim().toLowerCase()===category)-Number(String(a.category||'').trim().toLowerCase()===category))
    .slice(0,10);
  root.replaceChildren();if(!related.length){section.hidden=true;return}
  related.forEach(p=>{
    const card=document.createElement('article');card.className='card related-product-card';const trigger=productTrigger(card,p);
    const pic=document.createElement('div');pic.className='pic';const img=document.createElement('img');img.loading='lazy';img.decoding='async';img.fetchPriority='low';catalogueThumbnail(img,p);img.alt=p.name||'Related product';pic.append(img,productHeart(p));markSoldOut(p,card,pic);
    const info=document.createElement('div');info.className='pinfo';const name=document.createElement('h3');name.append(trigger);const price=makePriceElement(p,'price aerlon-price--sm');info.append(name,price);card.append(pic,info);root.append(card);
  });section.hidden=false;
  const prev=byId('relatedPrev'),next=byId('relatedNext');
  if(!prev.dataset.bound){
    prev.dataset.bound='1';
    const move=direction=>root.scrollBy({left:direction*root.clientWidth*.8,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
    prev.onclick=()=>move(-1);next.onclick=()=>move(1);
    const sync=()=>{
      if(!root.clientWidth)return;
      const count=root.childElementCount;
      const stride=(root.children[1]?.offsetLeft||0)-(root.children[0]?.offsetLeft||0);
      const visible=stride>0?Math.min(count,Math.ceil((root.scrollLeft+root.clientWidth)/stride)):count;
      const label=visible+' / '+count;
      if(byId('vlRelatedCount').textContent!==label)byId('vlRelatedCount').textContent=label;
      prev.disabled=root.scrollLeft<=1;
      next.disabled=root.scrollLeft+root.clientWidth>=root.scrollWidth-1;
    };
    root.addEventListener('scroll',sync,{passive:true});
    if(window.ResizeObserver)new ResizeObserver(sync).observe(root);
    root._syncRelated=sync;
  }
  requestAnimationFrame(()=>{
    if(selectedProduct!==product)return;
    root.scrollLeft=0;
    root._syncRelated();
  });
}

let restoreShopMetadata=null;
function captureShopMetadata(){
  const title=document.title;
  const nodes=[...document.head.querySelectorAll('meta[name="description"],meta[property="og:title"],meta[property="og:description"],link[rel="canonical"]')];
  const originals=nodes.map(node=>node.cloneNode(true));
  const schema=byId('aerlonProductSchema')?.cloneNode(true);
  return ()=>{
    document.title=title;
    nodes.forEach((node,i)=>node.replaceWith(originals[i]));
    const active=byId('aerlonProductSchema');
    if(schema){
      active?.remove();
      document.title='AERLON™ | Indian Clothing Brand for Shirts, Hoodies & Kurtis';
      const homeDescription='Explore shirts, hoodies and short kurtis from AERLON, an Indian clothing brand based in Gorakhpur.';
      const canonical=document.querySelector('link[rel="canonical"]');
      if(canonical)canonical.href='https://aerlon.in/';
      for(const node of document.querySelectorAll('meta[name="description"],meta[property="og:description"],meta[name="twitter:description"]'))node.content=homeDescription;
      for(const node of document.querySelectorAll('meta[property="og:title"],meta[name="twitter:title"]'))node.content=document.title;
      for(const node of document.querySelectorAll('meta[property="og:image"],meta[name="twitter:image"]'))node.remove();
      const og=document.querySelector('meta[property="og:url"]');if(og)og.content='https://aerlon.in/';
      const type=document.querySelector('meta[property="og:type"]');if(type)type.content='website';
    }
    else active?.remove();
  };
}
function updateProductSEO(product){
  if(!product)return;
  const name=String(product.name||'AERLON product');
  restoreShopMetadata??=captureShopMetadata();
  const seoTitle=String(product.seoTitle||name+' | AERLON').slice(0,75);
  document.title=seoTitle;
  const description=String(product.seoDescription||product.description||product.shortDescription||'Shop '+name+' at AERLON.').replace(/\s+/g,' ').trim().slice(0,180);
  const meta=document.querySelector('meta[name="description"]');if(meta)meta.content=description;
  const ogTitle=document.querySelector('meta[property="og:title"]');if(ogTitle)ogTitle.content=seoTitle;
  const ogDescription=document.querySelector('meta[property="og:description"]');if(ogDescription)ogDescription.content=description;
  if(!window.AerlonSEO)return;
  const productUrl=window.AerlonSEO.canonical(product);
  const canonical=document.querySelector('link[rel="canonical"]');if(canonical)canonical.href=productUrl;
  let schema=byId('aerlonProductSchema');
  if(!schema){schema=document.createElement('script');schema.type='application/ld+json';schema.id='aerlonProductSchema';document.head.append(schema)}
  const entry=window.AerlonSEO.product(product,product.inventoryState==="unavailable"?undefined:!soldOut(product));
  try{
    const existing=JSON.parse(schema.textContent||'{}');
    if(existing.url===entry.url&&existing.aggregateRating)entry.aggregateRating=existing.aggregateRating;
  }catch{}
  schema.textContent=JSON.stringify(entry);
}
// Sort display labels without changing the original variant keys used for stock and checkout.
function openProduct(id,photoIndex=0,writeAddress=true){const p=products.find(x=>String(x.id)===String(id));if(!p||isPreviewOnlyProduct(p))return;if(writeAddress)syncProductAddress(p);window.aerlonStep?.("product");resetInteractiveRating();selectedProduct=p;selectedColorProduct=p;rememberProduct(id);updateProductSEO(p);const palette=[['Black','#171717'],['White','#ffffff'],['Grey','#858585'],['Charcoal','#454545'],['Navy Blue','#172c50'],['Blue','#355c91'],['Sky Blue','#83b9df'],['Red','#c63737'],['Maroon','#711d32'],['Pink','#e6a4b4'],['Purple','#7751a8'],['Lavender','#c5b2e2'],['Green','#35734a'],['Olive','#777744'],['Mint Green','#a8d5bd'],['Yellow','#f0d34f'],['Mustard','#c69b25'],['Orange','#e57b36'],['Beige','#d8c2a4'],['Cream','#f1e6ce'],['Brown','#795548'],['Tan','#bd9168'],['Khaki','#b8aa79'],['Teal','#208c8c'],['Turquoise','#43c6c6'],['Coral','#f08080'],['Wine','#722f37'],['Multicolour','#a58b69'],['Other','#b8b0a5']];const colorRaw=Array.isArray(p.colors)&&p.colors.length?p.colors:(Array.isArray(p.colours)&&p.colours.length?p.colours:[]);const allInventory=Array.isArray(p.inventoryVariants)?p.inventoryVariants:[];const configuredColorNames=colorRaw.map(c=>typeof c==='string'?c:(c.name||c.color||c.colour||'' )).filter(Boolean);const inventory=allInventory.filter(v=>Number(v.quantity)>0&&(!configuredColorNames.length||configuredColorNames.some(c=>String(c).toLowerCase()===String(v.color).toLowerCase())));const inventoryManaged=allInventory.length>0;let colors=colorRaw.length?colorRaw.map(c=>typeof c==='string'?c:(c.name||c.color||c.colour||'Other')):allInventory.length?[...new Set(allInventory.map(v=>v.color))]:palette.slice(0,5).map(x=>x[0]);const sizeOptions=byId('detailSizeOptions'),swatches=byId('detailColourSwatches');byId('detailSize').value='';byId('detailColour').value='';byId('detailSizeWarning').hidden=true;byId('detailSizeOptions').classList.remove('needs-size-selection');function sizesFor(color){const activeInventory=Array.isArray(activeColorProduct.inventoryVariants)?activeColorProduct.inventoryVariants:[];if(activeInventory.length)return [...new Set(activeInventory.filter(v=>Number(v.quantity)>0&&String(v.color).toLowerCase()===String(color).toLowerCase()).map(v=>v.size))];const sizeMap=activeColorProduct.sizesByColor||{};const sizeKey=Object.keys(sizeMap).find(k=>String(k).toLowerCase()===String(color).toLowerCase());const configured=Array.isArray(sizeMap[sizeKey])?sizeMap[sizeKey]:null;if(configured)return configured;return ['XS','S','M','L','XL','XXL','XXXL','Free Size','One Size'];}function renderSizes(color){
  sizeOptions.replaceChildren();byId('detailRestock').replaceChildren();byId('detailSize').value='';byId('detailSizeWarning').hidden=true;sizeOptions.classList.remove('needs-size-selection');
  const addButton=byId('detailAdd'),buyButton=byId('detailBuyNow');
  function purchaseState(available){addButton.disabled=!available;buyButton.disabled=!available;addButton.setAttribute('aria-disabled',String(!available));buyButton.setAttribute('aria-disabled',String(!available));addButton.textContent=available?'Add to bag':'Currently unavailable';buyButton.hidden=!available;}
  if(activeColorProduct.inventoryState==="unavailable"){
    purchaseState(false);
    addButton.textContent="Checking stock";
    const note=document.createElement('p');
    note.className='muted';note.setAttribute('role','status');
    note.textContent="We couldn’t confirm availability. ";
    const retry=document.createElement('button');
    retry.type="button";retry.className="rack-clear";retry.textContent="Retry";
    retry.onclick=async()=>{
      retry.disabled=true;
      await refreshInventoryAvailability(true);
      retry.disabled=false;
      if(retry.isConnected)toast("Stock is still unavailable. Please try again shortly.");
    };
    byId('detailRestock').append(note,retry);
    return;
  }
  const activeInventory=Array.isArray(activeColorProduct.inventoryVariants)?activeColorProduct.inventoryVariants:[];
  const configuredVariants=activeInventory.filter(v=>String(v.color).toLowerCase()===String(color).toLowerCase());
  const sizeMap=activeColorProduct.sizesByColor||{},key=Object.keys(sizeMap).find(k=>k.toLowerCase()===String(color).toLowerCase());
  const sizes=[...new Set([...configuredVariants.map(v=>String(v.size)),...(Array.isArray(sizeMap[key])?sizeMap[key]:[])])];
  const displayed=orderProductSizes(sizes.length?sizes:activeInventory.length?[]:sizesFor(color));
  const low=document.createElement('p');low.className='stock-low-note';low.setAttribute('role','status');low.hidden=true;
  const notify=document.createElement('div');notify.className='stock-notify';notify.hidden=true;
  const unavailable=[];
  let availableCount=0;
  for(const size of displayed){
    const quantity=variantQuantity(activeColorProduct,color,size),available=quantity===null||quantity>0;
    const button=document.createElement('button');button.type='button';button.className='size-option'+(available?'':' sold-out');button.textContent=size;
    button.setAttribute('aria-pressed','false');button.setAttribute('aria-disabled',String(!available));button.setAttribute('aria-label',available?size:size+' sold out');button.title=available?size:'Sold out';
    if(!available){button.disabled=true;if(configuredVariants.some(v=>String(v.size).toLowerCase()===String(size).toLowerCase()))unavailable.push(size);}
    else{availableCount++;button.onclick=()=>{sizeOptions.querySelectorAll('.size-option').forEach(x=>x.setAttribute('aria-pressed','false'));button.setAttribute('aria-pressed','true');byId('detailSize').value=size;window.aerlonStep?.("size");updateSignatureProduct(activeColorProduct,color);byId('detailSizeWarning').hidden=true;sizeOptions.classList.remove('needs-size-selection');low.hidden=!(quantity!==null&&quantity<=lowStockThreshold);low.textContent=low.hidden?'':'Only '+quantity+' left';};}
    sizeOptions.append(button);
  }
  purchaseState(availableCount>0);
  sizeOptions.append(low);
  if(unavailable.length){
    const label=document.createElement('label');label.textContent='Sold out: '+unavailable.join(', ')+'. Choose a size for an email alert.';label.htmlFor='restockSize';
    const select=document.createElement('select');select.id='restockSize';for(const size of unavailable)select.add(new Option(size,size));
    const submit=document.createElement('button');submit.type='button';submit.className='stock-notify-button';submit.textContent='Notify me';
    submit.onclick=async()=>{if(!currentCustomer){toast('Sign in to receive a restock email.');location.assign('/login.html');return;}submit.disabled=true;try{const result=await api('/api/products/'+encodeURIComponent(activeColorProduct.id||p.id)+'/stock-notifications',{color,size:select.value});toast(result.message||'Restock request saved.');}catch(err){toast(err.message||'Could not save request.');}finally{submit.disabled=false;}};
    notify.append(label,select,submit);notify.hidden=false;byId('detailRestock').append(notify);
  }
  if(!displayed.length){const msg=document.createElement('p');msg.className='muted';msg.textContent='No sizes are available for this colour.';sizeOptions.append(msg);}
}
showProductOffers(p.id);byId('detailTitle').textContent=p.name;byId('detailCategory').textContent=p.category||'AERLON';const detailPrice=byId('detailPrice');detailPrice.replaceChildren(makePriceElement(p,'price detail-price-display aerlon-price--lg'));const detailOffer=byId('detailOffer');detailOffer.textContent=productOfferLabel(p);detailOffer.hidden=!detailOffer.textContent;byId('detailDescription').textContent=p.description||p.shortDescription||'A considered everyday essential. Check product details and sizing before ordering.';let activeColorProduct=p;
let initialPhoto=photoIndex;
function renderColorGallery(){
  const image=byId('detailImage');
  attachPhotos(image.closest('.detailhero'),image,activeColorProduct,true,initialPhoto);
  initialPhoto=0;
}
swatches.replaceChildren();const oldColourLabel=byId('detailSelectedColourName');if(oldColourLabel)oldColourLabel.textContent='';let initialColorSet=false;colors.forEach((name,i)=>{const match=palette.find(x=>x[0].toLowerCase()===String(name).toLowerCase()),storedHex=Object.hasOwn(p.colorHexes||{},name)?p.colorHexes[name]:null,hex=/^#[0-9a-f]{6}$/i.test(storedHex||'')?storedHex:match?match[1]:'#b8b0a5',b=document.createElement('button');b.type='button';b.className='colour-swatch';b.style.backgroundColor=hex;b.style.setProperty('--swatch-check',hex.toLowerCase()==='#ffffff'?'#171717':'#fff');b.setAttribute('aria-label','Select colour '+name);b.title=name;b.setAttribute('aria-pressed','false');const linkedId=p.colorVariants&&p.colorVariants[name]?String(p.colorVariants[name]):'';const linkedProduct=linkedId?products.find(x=>String(x.id)===linkedId):null;const familyKey=x=>[String(x?.category||'').trim().toLowerCase(),String(x?.productType||x?.category||'').trim().toLowerCase()].join('::');const validLinkedProduct=!linkedId||(linkedProduct&&familyKey(linkedProduct)===familyKey(p));if(linkedId&&!validLinkedProduct){b.disabled=true;b.title=name+' — linked product is unavailable or belongs to another product type';b.setAttribute('aria-label',name+' unavailable');}b.onclick=()=>{if(b.disabled)return;swatches.querySelectorAll('.colour-swatch').forEach(x=>x.setAttribute('aria-pressed','false'));b.setAttribute('aria-pressed','true');byId('detailColour').value=name;
byId('veilProduct').style.setProperty('--vl-tone',hex);
let label=byId('detailSelectedColourName');if(!label){label=document.createElement('small');label.id='detailSelectedColourName';label.className='muted';byId('detailColourLabel').append(label)}label.textContent=name;const linkedId=p.colorVariants&&p.colorVariants[name]?String(p.colorVariants[name]):'';activeColorProduct=linkedId&&validLinkedProduct?linkedProduct:p;selectedColorProduct=activeColorProduct;renderColorGallery();
byId('detailDescription').textContent=activeColorProduct.description||activeColorProduct.shortDescription||p.description||'Contact us for more details about this style.';
const activePrice=byId('detailPrice');activePrice.replaceChildren(makePriceElement(activeColorProduct,'price detail-price-display aerlon-price--lg'));const activeOffer=byId('detailOffer');activeOffer.textContent=productOfferLabel(activeColorProduct);activeOffer.hidden=!activeOffer.textContent;renderSizes(name);updateSignatureProduct(activeColorProduct,name)};swatches.append(b);if(!b.disabled&&!initialColorSet){initialColorSet=true;b.click()}});if(!initialColorSet){
  renderColorGallery();
  byId('detailSizeOptions').replaceChildren();
  byId('detailRestock').replaceChildren();
  byId('veilProduct').style.removeProperty('--vl-tone');
  byId('detailAdd').disabled=true;byId('detailAdd').textContent='Currently unavailable';
  byId('detailBuyNow').hidden=true;
}
const wishButton=byId('detailWish'),saved=isWished(id);
wishButton.classList.toggle('vl-saved',saved);
wishButton.title=saved?'Saved · Open wishlist':'Save to wishlist';
wishButton.setAttribute('aria-label',wishButton.title);
wishButton.disabled=false;
byId('detailDescriptionPanel').open=false;
byId('sizeGuidePanel').hidden=true;
byId('sizeGuideToggle').textContent='Size guide';
byId('sizeGuideToggle').setAttribute('aria-expanded','false');
byId('deliveryDropdown').open=true;
byId('apeWriteReview').open=false;
byId('vlVerification').open=false;
byId('deliveryPin').value='';
resetDeliveryEstimate();
selectSignatureTab('apeFit');
if(!initialColorSet)updateSignatureProduct(p,'');
byId('reviewName').value='';
byId('reviewText').value='';
renderRelatedProducts(p);
loadProductReviews(p.id);
openModal('productModal');
byId('veilProduct').scrollTop=0;
}

// AERLON signature product experience: reuse the existing purchase and review flows.
function selectSignatureTab(panelId,focus=false){
  if(panelId==='apeReviews'){
    const reviews=byId(panelId);
    if(focus)reviews.focus({preventScroll:true});
    reviews.scrollIntoView({block:'start'});return;
  }
  const root=byId('aerlonProductExperience');if(!root)return;
  const tabs=[...root.querySelectorAll('[role="tab"]')];if(!tabs.some(t=>t.getAttribute('aria-controls')===panelId))return;
  tabs.forEach(t=>{const active=t.getAttribute('aria-controls')===panelId;t.setAttribute('aria-selected',String(active));t.tabIndex=active?0:-1;byId(t.getAttribute('aria-controls')).hidden=!active;if(active&&focus)t.focus()});
  if(panelId==='apeDelivery')byId('deliveryDropdown').open=true;
}
// Use only explicit garment terms. Styling advice like “pair with denim” is not composition.
function listedGarmentDetails(product){
  const name=String(product.name||'');
  const copy=String(product.description||'');
  const text=name+' '+copy;
  const fitRules=[
    [/\boversized\b/i,'Oversized'],[/\bslim[ -]fit\b/i,'Slim fit'],
    [/\bregular[ -]fit\b/i,'Regular fit'],[/\brelaxed (?:fit|silhouette|drop[ -]shoulder)\b/i,'Relaxed fit'],
    [/\bsmart fit\b/i,'Smart fit'],[/\bA-line kurti\b/i,'A-line'],[/\bstraight kurti\b/i,'Straight cut'],
    [/\bdrop[ -]shoulder\b/i,'Drop shoulder']
  ];
  const fit=fitRules.find(([pattern])=>pattern.test(text))?.[1]||'';
  const material=[
    [/\b320 gsm fleece\b/i,'Fleece · 320 GSM'],[/\bfleece interior\b/i,'Fleece interior'],
    [/\bcotton[ -]blend\b/i,'Cotton blend'],[/\brayon[ -]blend\b/i,'Rayon blend'],
    [/\bdenim shirt\b/i,'Denim']
  ].find(([pattern])=>pattern.test(text))?.[1]||'';
  const details=[[/\bmandarin collar\b/i,'Mandarin collar'],[/\bclassic collar\b/i,'Classic collar'],
    [/\bfull[ -]sleeves?\b/i,'Full sleeves'],[/3\/4 sleeves/i,'Three-quarter sleeves'],
    [/\bchest pocket\b/i,'Chest pocket'],[/\bembroidere?d?\b|\bembroidery\b/i,'Embroidery'],
    [/\bdrop[ -]shoulder\b/i,'Drop shoulder'],[/\bkangaroo pocket\b/i,'Kangaroo pocket'],
    [/\bmetal zipper\b/i,'Metal zip'],[/\bflap pockets\b/i,'Flap pockets'],[/\bpintuck\b/i,'Pintuck detail']
  ].filter(([pattern])=>pattern.test(text)).map(([,label])=>label).join(' · ');
  return {fit,material,details};
}
// Only display known details. Lens is attached to the first photo of the active colour.
let activePoint=null;
function dismissLensNote(restore=false){
  byId('vlNote').hidden=true;
  if(activePoint){
    activePoint.setAttribute('aria-expanded','false');
    if(restore)activePoint.focus({preventScroll:true});
    activePoint=null;
  }
}
function displayLens(cover){
  dismissLensNote();
  const toggle=byId('vlLens'),points=byId('vlPoints');
  toggle.hidden=!cover||!points.childElementCount;
  points.hidden=toggle.hidden||toggle.getAttribute('aria-expanded')!=='true';
}
function visitDetails(panel){
  selectSignatureTab(panel);
  const section=byId('aerlonProductExperience');
  section.querySelector('[aria-selected="true"]').focus({preventScroll:true});
  section.scrollIntoView({block:'start'});
}
byId('vlCloseNote').onclick=()=>dismissLensNote(true);
byId('interactiveStars').addEventListener('keydown',event=>{
  if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
  event.preventDefault();
  const stars=event.currentTarget.querySelectorAll('button');
  const i=Number(event.target.dataset.rating)-1;
  const next=event.key==='Home'?0:event.key==='End'?4:(i+(/Right|Down/.test(event.key)?1:4))%5;
  stars[next].focus();stars[next].click();
});
byId('vlLens').onclick=e=>{
  const button=e.currentTarget;
  button.setAttribute('aria-expanded',String(byId('vlPoints').hidden));
  displayLens(true);
};
byId('vlShipping').onclick=()=>{
  selectSignatureTab('apeDelivery');
  byId('apeDeliveryJump').click();
};
byId('vlReturns').onclick=()=>visitDetails('apeDelivery');
function renderLens(product,material,fit,spec){
  const hero=byId('detailImage').closest('.detailhero');
  const points=byId('vlPoints'),facts=byId('vlFacts');
  const construction=String(product.construction||spec.details||'');
  const text=[product.name,product.description].filter(Boolean).join(' ');
  const neck=product.neckline||(/\bhoodie\b/i.test(product.name)?'Hood':text.match(/\b(?:mandarin|spread|classic) collar\b/i)?.[0]);
  const fastening=product.closure||(/\bmetal (?:zipper|zip)\b/i.test(text)?'Metal zip':'');
  const weight=product.fabricGsm?product.fabricGsm+' GSM':'';
  if(weight)material=material.replace(/(?:\s*·\s*)?\b\d+ gsm\b/i,'').trim();
  const fabric=[material,weight,product.weave].filter(Boolean).join(' · ');
  const rows=[['Fabric weight',weight],['Weave / texture',product.weave],['Collar / neckline',neck],
    ['Sleeves',product.sleeve],['Closure',fastening],['Construction',product.construction]];
  const specs=byId('vlSpecs');
  specs.replaceChildren();
  for(const [label,value] of rows){
    if(!value)continue;
    const row=document.createElement('div'),term=document.createElement('dt'),meaning=document.createElement('dd');
    term.textContent=label;meaning.textContent=value;row.append(term,meaning);specs.append(row);
  }
  specs.hidden=!specs.childElementCount;
  facts.replaceChildren();
  for(const [value,panel] of [[fabric,'apeFabric'],[fit,'apeFit']]){
    if(!value)continue;
    const fact=document.createElement('button');
    fact.type='button';fact.textContent=value;fact.title=value;
    fact.setAttribute('aria-controls',panel);fact.onclick=()=>visitDetails(panel);
    facts.append(fact);
  }
  facts.hidden=!facts.childElementCount;
  points.replaceChildren();
  function addPoint(position,label,heading,body,panel='apeFabric'){
    if(!body)return;
    const pin=document.createElement('button');
    pin.type='button';pin.className='vl-pin '+position;pin.textContent=label;
    pin.setAttribute('aria-expanded','false');
    pin.setAttribute('aria-controls','vlNote');
    pin.onclick=()=>{
      const wasOpen=activePoint===pin;
      dismissLensNote();
      if(wasOpen)return;
      activePoint=pin;
      const note=byId('vlNote'),link=byId('vlExplore');
      pin.setAttribute('aria-expanded','true');
      note.querySelector('strong').textContent=heading;
      note.querySelector('p').textContent=body;
      link.textContent=panel==='apeFit'?'See size & fit':'See fabric & care';
      link.onclick=()=>{dismissLensNote();visitDetails(panel)};
      note.hidden=false;
      byId('vlCloseNote').focus({preventScroll:true});
    };
    points.append(pin);
  }
  if(neck)addPoint('upper',neck==='Hood'?'Hood':'Neck','Neckline',neck==='Hood'?'Hooded neckline':neck);
  else addPoint('upper','Fit','Cut & fit',fit,'apeFit');
  if(fastening)addPoint('middle',/zip/i.test(fastening)?'Zip':'Closure','Fastening',fastening);
  else if(neck&&fit)addPoint('middle','Fit','Cut & fit',fit,'apeFit');
  else addPoint('middle','Detail','Construction',construction);
  if(fabric)addPoint('lower','Fabric','Fabric & texture',fabric);
  else if(product.sleeve)addPoint('lower','Sleeve','Sleeves',product.sleeve);
  else addPoint('lower','Care','Care instructions',product.washCare);
  // If a style has no listed specifications, still offer its actual size guide.
  if(!points.childElementCount)addPoint('lower','Size','Sizing',product.sizeNotes||'Check the size guide or ask us about measurements for this style.','apeFit');
  displayLens(hero.dataset.imageIndex==='0');
}
function showGarmentGuide(product){
  const panel=byId('sizeGuidePanel'),chart=byId('styleChart'),general=byId('generalChart');
  if(!panel||!chart||!general)return false;
  const data=Array.isArray(product.garmentMeasurements)?product.garmentMeasurements:[];
  const entries=new Map(data.filter(r=>r?.size&&r.width>0&&r.length>0).map(r=>[r.size.toLowerCase(),r]));
  const body=chart.querySelector('tbody');
  body.replaceChildren();
  const buttons=byId('detailSizeOptions').querySelectorAll('.size-option');
  for(const button of buttons){
    const size=button.textContent.trim(),item=entries.get(size.toLowerCase());
    if(!item)continue;
    const row=body.insertRow();
    const title=document.createElement('th');title.scope='row';title.textContent=size;row.append(title);
    for(const key of ['width','length'])row.insertCell().textContent=String(item[key]);
    if(size===byId('detailSize').value)row.style.fontWeight='700';
  }
  const hasRows=body.rows.length>0;
  chart.hidden=!hasRows;general.hidden=hasRows;
  const chosen=byId('detailSize').value;
  byId('styleMeasureHelp').textContent=hasRows
    ?(chosen&&!entries.has(chosen.toLowerCase())?'Measurements for '+chosen+' are not listed. Ask us before ordering.':'Compare with a similar garment laid flat. Measure across the chest between underarms and from shoulder to hem.')
    :'Body measurements only. For the exact chest width and length of this garment, ask us before ordering.';
  return hasRows;
}
function updateSignatureProduct(product,colour){
  if(!byId('aerlonProductExperience'))return;
  const value=(...fields)=>fields.find(v=>typeof v==='string'&&v.trim())?.trim()||'';
  const set=(id,v)=>{byId(id).textContent=v};
  const spec=listedGarmentDetails(product);
  const material=value(product.fabric,product.composition,product.material,spec.material);
  const chosen=byId('detailSize').value;
  const stock=byId('vlAvailability');
  const actions=byId('detailAdd').parentElement;
  actions.dataset.selection=chosen?[colour,chosen].filter(Boolean).join(' · '):'';
  const unavailable=byId('detailAdd').disabled;
  stock.textContent=product.inventoryState==='unavailable'?'Checking stock':unavailable?'Unavailable':chosen?'In stock · '+chosen:'In stock';
  stock.classList.toggle('vl-out',unavailable);
  set('detailSizeLabel',chosen?'Size · '+chosen:'Choose your size');
  const note=byId('productLabelNote');
  note.hidden=!product.labelNote;note.textContent=product.labelNote||'';
  const structuredFit=value(product.fit,product.fitType,product.fitStyle);
  const fit=structuredFit||spec.fit||'';
  if(!chosen)renderLens(product,material,fit,spec);
  const measured=showGarmentGuide(product);
  set('apeFitName',fit&&!structuredFit?fit+' · From description':fit||'Fit information');
  set('apeFitCopy',value(product.sizeNotes,product.fitDescription)||(measured?'Compare the size chart with a garment you own.':'The general size guide shows approximate body measurements. Ask us about this style before choosing a size.'));
  const scale=byId('apeFitScale'),normalized=fit.toLowerCase().replace(/[-_]/g,' ').trim();
  const levels=[/^(slim|skinny)( fit)?$/,/^(tailored|fitted)( fit)?$/,/^(regular|classic|standard)( fit)?$/,/^(relaxed|loose)( fit)?$/,/^(oversize|oversized)( fit)?$/];
  const position=levels.findIndex(rule=>rule.test(normalized));scale.hidden=position<0||!structuredFit;
  scale.querySelectorAll('i').forEach((dot,index)=>dot.classList.toggle('active',index===position));
  const sizes=[...byId('detailSizeOptions').querySelectorAll('.size-option:not(:disabled)')].map(button=>button.textContent.trim()).filter(Boolean);
  set('apeAvailableSizes',product.inventoryState==='unavailable'?'Retry to check available sizes.':sizes.length?'Available sizes: '+sizes.join(' · '):'No sizes available for the selected colour.');
  const question=byId('garmentQuestion');
  if(question){
    const size=byId('detailSize')?.value;
    const style=[product.name,colour,size].filter(Boolean).join(' / ');
    const fitHelp=byId('fitQuestion');
    fitHelp.hidden=measured && (!size || (product.garmentMeasurements||[]).some(row=>row.size?.toLowerCase()===size.toLowerCase()));
    fitHelp.href='https://wa.me/919648629929?text='+encodeURIComponent('Please confirm the flat chest width and length in inches for '+style+'.');
    question.href='https://wa.me/919648629929?text='+encodeURIComponent('Please confirm the fabric and garment measurements for '+style+'.');
  }
  set('apeMaterial',(product.fabricGsm?material.replace(/(?:\s*·\s*)?\b\d+ gsm\b/i,'').trim():material)||'Fibre content not specified. Ask about this garment below.');
  set('apeType',value(product.productType,product.category)||'Not specified');
  set('apeColour',colour||'Not selected');set('apeCare',value(product.washCare,product.careInstructions)||'Follow the garment care label.');
  const details=spec.details.split(' · ').filter(d=>d&&!(product.neckline&&/collar/i.test(d))&&!(product.sleeve&&/sleeves/i.test(d))&&d!=='Metal zip'&&!product.construction).join(' · ');
  set('apeDescription',details);byId('apeDescription').hidden=!details;
}
const signatureTabs=[...document.querySelectorAll('#aerlonProductExperience [role="tab"]')];
signatureTabs.forEach((tab,i)=>{
  tab.addEventListener('click',()=>selectSignatureTab(tab.getAttribute('aria-controls')));
  tab.addEventListener('keydown',event=>{
    let index;
    if(event.key==='ArrowRight')index=(i+1)%signatureTabs.length;
    else if(event.key==='ArrowLeft')index=(i+signatureTabs.length-1)%signatureTabs.length;
    else if(event.key==='Home')index=0;else if(event.key==='End')index=signatureTabs.length-1;else return;
    event.preventDefault();selectSignatureTab(signatureTabs[index].getAttribute('aria-controls'),true);
  });
});
for(const id of ['apeRatingLink','apeTabReviews'])byId(id).onclick=()=>selectSignatureTab('apeReviews',true);
byId('apeDeliveryJump')?.addEventListener('click',()=>{byId('deliveryDropdown').open=true;byId('deliveryPin').focus();byId('deliveryDropdown').scrollIntoView({block:'nearest'});});
byId('apeGuide')?.addEventListener('click',()=>{if(byId('sizeGuidePanel').hidden)byId('sizeGuideToggle').click();byId('sizeGuideToggle').focus();byId('sizeGuidePanel').scrollIntoView({block:'nearest'});});
byId('sizeGuideToggle')?.addEventListener('click',()=>{const panel=byId('sizeGuidePanel');panel.hidden=!panel.hidden;byId('sizeGuideToggle').textContent=panel.hidden?'Size guide':'Hide guide';byId('sizeGuideToggle').setAttribute('aria-expanded',String(!panel.hidden));if(!panel.hidden)panel.scrollIntoView({block:'nearest'})});
byId('shareProductBtn')?.addEventListener('click',async()=>{if(!selectedProduct)return;const url=selectedProduct.slug?new URL('/product/'+encodeURIComponent(selectedProduct.slug),location.origin):new URL('/',location.origin);if(!selectedProduct.slug)url.searchParams.set('product',String(selectedProduct.id));const data={title:selectedProduct.name||'AERLON product',text:'Discover this AERLON product.',url:url.toString()};try{if(navigator.share)await navigator.share(data);else if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(data.url);toast('Product link copied.')}else{const field=document.createElement('textarea');field.value=data.url;document.body.append(field);field.select();document.execCommand('copy');field.remove();toast('Product link copied.')}}catch(err){if(err.name!=='AbortError')toast('Could not share this product link.',true)}});
// Rating is empty by default; clicked stars fill gold up to the selected value.
function resetInteractiveRating(){
  const select=byId('reviewRating');if(select)select.value='';
  byId('interactiveStars')?.querySelectorAll('button[data-rating]').forEach(star=>{star.classList.remove('active');star.textContent='☆';star.setAttribute('aria-checked','false')});
  const caption=document.querySelector('.rating-caption');if(caption)caption.textContent='Tap a star';
}
byId('interactiveStars')?.querySelectorAll('button[data-rating]').forEach(btn=>btn.addEventListener('click',()=>{
  const value=Number(btn.dataset.rating);byId('reviewRating').value=String(value);
  byId('interactiveStars').querySelectorAll('button').forEach(star=>{const active=Number(star.dataset.rating)<=value;star.classList.toggle('active',active);star.textContent=active?'★':'☆';star.setAttribute('aria-checked',String(Number(star.dataset.rating)===value))});
  const caption=document.querySelector('.rating-caption');if(caption)caption.textContent=['','Poor','Fair','Good','Very good','Excellent'][value];
}));
// Tap the product photo to open a full-screen zoom view; return keeps the product modal intact.
const zoomOverlay=byId('imageZoomOverlay'),zoomImage=byId('zoomedProductImage');
byId('detailImage')?.closest('.detailhero').addEventListener('click',()=>{if(!byId('detailImage').src||byId('detailImage').style.visibility==='hidden')return;zoomImage.src=byId('detailImage').src;zoomImage.alt=byId('detailImage').alt+' — enlarged';zoomOverlay.hidden=false;byId('zoomCloseBtn')?.focus();document.body.classList.add('image-zoom-open')});
function closeImageZoom(){if(zoomOverlay){zoomOverlay.hidden=true;byId('detailImage').closest('.detailhero').focus({preventScroll:true});zoomImage.removeAttribute('src');document.body.classList.remove('image-zoom-open')}}
byId('zoomBackBtn')?.addEventListener('click',closeImageZoom);byId('zoomCloseBtn')?.addEventListener('click',closeImageZoom);zoomOverlay?.addEventListener('click',e=>{if(e.target===zoomOverlay)closeImageZoom()});document.addEventListener('keydown',e=>{if(e.key==='Escape'&&zoomOverlay&&!zoomOverlay.hidden)closeImageZoom()});
function resetDeliveryEstimate(){
  const out=byId('deliveryEstimate'),btn=byId('checkDeliveryBtn');
  if(!out||!btn)return;
  out.dataset.requestId=String(Number(out.dataset.requestId||0)+1);
  out.setAttribute('role','status');
  out.setAttribute('aria-live','polite');
  out.textContent='Enter your PIN code to check the destination and estimated delivery.';
  btn.disabled=false;
}
function deliveryWindow(now=new Date()){
  const parts=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',year:'numeric',month:'numeric',day:'numeric'}).formatToParts(now);
  const part=type=>Number(parts.find(p=>p.type===type).value);
  const date=new Date(Date.UTC(part('year'),part('month')-1,part('day')));
  function addDays(days){while(days>0){date.setUTCDate(date.getUTCDate()+1);if(date.getUTCDay()!==0)days--;}}
  const format=d=>d.toLocaleDateString('en-IN',{day:'numeric',month:'short',timeZone:'UTC'});
  addDays(5);const from=format(date);addDays(3);return from+'–'+format(date);
}
byId('deliveryPin')?.addEventListener('input',e=>{
  e.target.value=e.target.value.replace(/\D/g,'').slice(0,6);
  resetDeliveryEstimate();
});
byId('deliveryPin')?.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();byId('checkDeliveryBtn')?.click()}});
byId('checkDeliveryBtn')?.addEventListener('click',async()=>{
  const input=byId('deliveryPin'),pin=input.value.trim(),out=byId('deliveryEstimate'),btn=byId('checkDeliveryBtn');
  if(btn.disabled)return;
  resetDeliveryEstimate();
  if(!/^[1-9]\d{5}$/.test(pin)){out.textContent='Please enter a valid 6-digit Indian PIN code.';input.focus();return;}
  const requestId=out.dataset.requestId;
  const isCurrent=()=>out.dataset.requestId===requestId&&input.value.trim()===pin;
  btn.disabled=true;
  out.textContent='Checking PIN code…';
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),9000);
  try{
    const response=await fetch('/api/checkout/address/pin',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({pin}),signal:controller.signal});
    if(!isCurrent())return;
    if(response.status===404){out.textContent='PIN code not found in our directory. Please check it or contact customer care.';return;}
    if(response.status===429){out.textContent='Too many PIN checks. Please try again in a minute.';return;}
    if(!response.ok)throw new Error('Lookup failed');
    const area=await response.json();
    if(!isCurrent())return;
    if(typeof area.city!=='string'||!area.city||typeof area.state!=='string'||!area.state)throw new Error('Invalid lookup result');
    out.textContent='Estimated delivery to '+area.city+', '+area.state+' ('+pin+'): '+deliveryWindow()+'. Standard estimate; courier serviceability and final ETA are not yet confirmed.';
  }catch{
    if(isCurrent())out.textContent='Unable to check delivery right now. Please try again.';
  }finally{
    clearTimeout(timeout);
    if(isCurrent())btn.disabled=false;
  }
});
function requireProductSize(){
  const color=byId('detailColour').value,size=byId('detailSize').value;
  if(color&&size)return true;
  const warning=byId('detailSizeWarning');
  warning.textContent=!size?'⚠ Please select your size before continuing.':'⚠ Please choose a colour before continuing.';
  warning.hidden=false;byId('detailSizeOptions').classList.add('needs-size-selection');
  byId('detailSizeOptions').scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  toast(warning.textContent);return false;
}
byId('detailAdd').onclick=()=>{if(!selectedProduct||!requireProductSize())return;const color=byId('detailColour').value,size=byId('detailSize').value;if(!add((selectedColorProduct||selectedProduct).id,color,size))return;closeModal('productModal');showBag(true)};
byId('detailBuyNow').onclick=()=>{if(!selectedProduct||!requireProductSize())return;const color=byId('detailColour').value,size=byId('detailSize').value;if(!add((selectedColorProduct||selectedProduct).id,color,size))return;closeModal('productModal');showBag(false);updateCheckoutSummary();showCheckout(true)};
byId('detailWish').onclick = event => { if (selectedProduct) saveAndOpenWishlist(selectedProduct.id, event.currentTarget); };

byId('menuBtn').onclick=()=>{
  const opening=!byId('settingsModal').classList.contains('show');
  if(opening)openModal('settingsModal');else closeModal('settingsModal');
  byId('menuBtn').setAttribute('aria-expanded',String(opening));
};
byId('mobileSearchBtn')?.addEventListener('click',()=>{
  byId('aerlonHeaderSearchInput')?.focus();
});
document.querySelectorAll('[data-menu-close]').forEach(link=>link.addEventListener('click',()=>{
  closeModal('settingsModal');
  byId('menuBtn').setAttribute('aria-expanded','false');
  if(/^#(men|women|jackets|sneakers|shirts|hoodies|kurtis)$/.test(link.getAttribute('href')||'')){
    requestAnimationFrame(()=>byId('shop')?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'}));
  }
}));
byId('settingsModal')?.addEventListener('click',event=>{
  if(event.target===byId('settingsModal')){
    closeModal('settingsModal');
    byId('menuBtn').setAttribute('aria-expanded','false');
  }
});byId('trackMenuBtn').onclick=()=>{closeModal('settingsModal');byId('menuBtn').setAttribute('aria-expanded','false');location.assign('/track-order.html')};

document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>{closeModal(b.dataset.close);if(b.dataset.close==='settingsModal')byId('menuBtn').setAttribute('aria-expanded','false')});
let currentCustomer=null;
let customerExpiryTimer;
let lastCustomerActivity = 0;

function clearCustomerIdentity() {
  clearTimeout(customerExpiryTimer);
  currentCustomer = null;
  safeRemove('aerlon_session_v1');
  byId('recentOrdersList').textContent = '';
}

async function checkCustomerExpiry() {
  if (!currentCustomer) return;
  try {
    const session = await api('/api/auth/me');
    if (!session.authenticated) clearCustomerIdentity();
  } catch {
    clearCustomerIdentity();
  }
}

function observeCustomerSession(response) {
  const remaining = Number(response.headers.get('X-Customer-Remaining-Ms'));
  if (remaining > 0) {
    clearTimeout(customerExpiryTimer);
    customerExpiryTimer = setTimeout(checkCustomerExpiry, remaining + 20);
  } else if (response.status === 401 && currentCustomer) {
    clearCustomerIdentity();
  }
}

function customerActivity(event) {
  if (!currentCustomer || document.hidden || !event.isTrusted || Date.now() - lastCustomerActivity < 15000) return;
  lastCustomerActivity = Date.now();
  api('/api/auth/activity', {}).catch(() => {});
}
for (const event of ['pointerdown', 'keydown', 'wheel', 'touchmove']) {
  document.addEventListener(event, customerActivity, { passive: true });
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) checkCustomerExpiry();
});
async function syncWishlistWithAccount(){
  if(!currentCustomer?.id)return;
  const localIds=[...new Set(safeRead(STORE.wish,[]).map(String))];
  for(const id of localIds){
    try{await api('/api/wishlist/'+encodeURIComponent(id),{});}catch(error){
      if(error.message&&error.message.toLowerCase().includes('sign in'))return;
      // A product may have been removed from the live catalogue; ignore that stale ID.
    }
  }
  try{
    const result=await api('/api/wishlist');
    const serverIds=Array.isArray(result.wishlist)?result.wishlist.map(p=>String(p.id)).filter(Boolean):[];
    safeWrite(STORE.wish,[...new Set([...serverIds,...localIds])]);
    renderWish();renderProducts();
  }catch(error){console.warn('Could not load account wishlist.')}
}
async function refreshCustomerSession(){try{const r=await api('/api/auth/me');currentCustomer=r.authenticated?r.user:null;if(currentCustomer){safeWrite('aerlon_session_v1',currentCustomer);await syncWishlistWithAccount()}else safeRemove('aerlon_session_v1')}catch(e){currentCustomer=null}}
// Older emailed reset links now use the dedicated secure reset page, not a modal.
const resetTokenFromUrl=new URLSearchParams(location.search).get('token')||'';
if(resetTokenFromUrl)location.replace('/reset-password.html?token='+encodeURIComponent(resetTokenFromUrl));
byId('reviewForm').addEventListener('submit',async e=>{
  e.preventDefault();if(!selectedProduct)return;
  if(!byId('reviewRating').value){toast('Please select a star rating before submitting.');return}
  const session=currentCustomer;
  if(!session){toast('Please sign in to submit a review.');location.assign('/login.html');return}
  const submit=e.submitter||byId('reviewForm').querySelector('button[type="submit"]');
  if(submit){submit.disabled=true;submit.textContent='SUBMITTING…'}
  const reviewedId=selectedProduct.id;
  try{
    const result=await api('/api/products/'+encodeURIComponent(reviewedId)+'/reviews',{
      rating:Number(byId('reviewRating').value),title:byId('reviewName').value.trim(),comment:byId('reviewText').value.trim()
    });
    toast(result.message||'Review saved successfully.');
    if(selectedProduct?.id!==reviewedId)return;
    resetInteractiveRating();byId('apeWriteReview').open=false;
    byId('reviewText').value='';
    byId('reviewName').value='';
    await loadProductReviews(selectedProduct.id);
  }catch(err){
    toast('Review not saved: '+err.message+(err.message.includes('sign in')?' Please log in to your account.':''));
  }finally{if(submit){submit.disabled=false;submit.textContent='Submit review'}}
});
byId('themeSelect').value=safeRead(STORE.theme,'light');function applyTheme(v){document.body.classList.toggle('dark',v==='dark');safeWrite(STORE.theme,v);byId('themeSelect').value=v;byId('themeLabel').textContent=v==='dark'?'Dark mode':'Light mode';byId('themeSymbol').textContent=v==='dark'?'☾':'☼';document.querySelector('meta[name=theme-color]')?.setAttribute('content',v==='dark'?'#151515':'#ffffff')}applyTheme(byId('themeSelect').value);byId('themeSelect').onchange=e=>applyTheme(e.target.value);
byId('recentOrdersBtn').onclick=async()=>{closeModal('settingsModal');byId('menuBtn').setAttribute('aria-expanded','false');openModal('recentOrdersModal');const root=byId('recentOrdersList');root.textContent='Loading your orders…';try{const me=await api('/api/auth/me');if(!me.authenticated){root.textContent='Please sign in to view orders placed using your customer account.';location.assign('/login.html');return}currentCustomer=me.user;safeWrite('aerlon_session_v1',me.user);const result=await api('/api/orders/my');const orders=Array.isArray(result.orders)?result.orders:[];root.replaceChildren();if(!orders.length){root.textContent='No recent orders found for this account yet.';return}orders.slice(0,10).forEach(o=>{const d=document.createElement('div');d.className='reviewitem';const id=document.createElement('strong');id.textContent=(o.id||o.orderId||'Order');const meta=document.createElement('p');meta.textContent=(o.orderStatus||o.status||'received').replaceAll('_',' ')+' · '+(o.paymentStatus||'pending')+' · '+money(Number(o.total||o.amount)||0);const date=document.createElement('p');date.className='muted';date.textContent=o.createdAt?'Placed '+new Date(o.createdAt).toLocaleDateString('en-IN'):'';d.append(id,meta,date);if(o.paymentMethod==="COD"&&o.paymentStatus==="pending"&&!o.shipmentDispatched&&["received","confirmed","processing"].includes(o.orderStatus)){const cancel=document.createElement("button");cancel.className="add";cancel.type="button";cancel.textContent="Cancel order";cancel.onclick=async()=>{const reason=prompt("Cancellation reason");if(!reason?.trim()||!confirm("Cancel order "+o.id+"?"))return;cancel.disabled=true;try{await api("/api/orders/"+encodeURIComponent(o.id)+"/cancel",{reason:reason.trim()});meta.textContent="cancelled · "+o.paymentStatus;cancel.remove();toast("Order cancelled.");}catch(e){toast(e.message);cancel.disabled=false;}};d.append(cancel);}root.append(d)})}catch(err){root.textContent='Could not load orders: '+err.message+'. Please sign in again if your session has expired.'}}
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&byId('settingsModal').classList.contains('show')){closeModal('settingsModal');byId('menuBtn').setAttribute('aria-expanded','false')}});
// Product cards intentionally show no View Product or Wishlist buttons; click the card to open details.
// Wrap the existing add-to-bag behaviour so cart contents survive refreshes.
const originalAdd=add;add=function(id,color='',size=''){const added=originalAdd(id,color,size);safeWrite('aerlon_cart_v1',cart);return added;};
const oldChange=change;change=function(id,d){oldChange(id,d);safeWrite('aerlon_cart_v1',cart)};
const oldRenderCart=renderCart;renderCart=function(){oldRenderCart();safeWrite("aerlon_cart_v1",cart);if(byId('checkout')?.classList.contains('show')){renderCheckoutItems();updateCheckoutSummary()}};
// Load owner-managed promotional banners from the public storefront API.
async function applySalesBanners(){
  const section=byId('salesBannerSection'),track=byId('salesBannerTrack');
  if(!section||!track)return;
  try{
    const response=await fetch('/api/storefront/banners',{headers:{'Accept':'application/json'}});
    if(!response.ok)return;
    const data=await response.json();
    const banners=Array.isArray(data.banners)?data.banners.filter(b=>b&&b.active!==false&&b.title):[];
    track.replaceChildren();
    banners.forEach(b=>{
      const card=document.createElement('article');card.className='sales-banner';
      const hasDesignedArt=typeof b.imageUrl==='string'&&/^https:\/\//i.test(b.imageUrl);
      if(hasDesignedArt){card.classList.add('has-designed-art');const image=document.createElement('img');image.className='sales-banner-image';image.src=b.imageUrl;image.alt=b.title||'AERLON campaign banner';image.loading='eager';image.decoding='async';image.referrerPolicy='no-referrer';card.append(image)}
      const copy=document.createElement('div');copy.className='sales-banner-copy';
      const title=document.createElement('h2');title.textContent=b.title;copy.append(title);
      if(b.subtitle){const subtitle=document.createElement('p');subtitle.textContent=b.subtitle;copy.append(subtitle)}
      if(b.buttonText&&b.buttonUrl){const link=document.createElement('a');link.textContent=b.buttonText;link.href=b.buttonUrl;link.rel='noopener';if(/^https:\/\//i.test(b.buttonUrl)){link.target='_blank'}copy.append(link)}
      if(!hasDesignedArt)card.append(copy);track.append(card);
    });
    section.hidden=!banners.length;
  }catch(error){console.warn('AERLON promotions could not be loaded.')}
}

// Apply owner-managed storefront header settings without blocking the page.
const defaultFooterSettings={enabled:true,brandText:'AERLON',tagline:'Defined by style. Built for you.',intro:'Considered fashion and everyday essentials, curated for a distinctive point of view.',showBrand:true,showTagline:true,showIntro:true,socials:{},columns:[],newsletterEnabled:true,newsletterKicker:'THE AERLON EDIT',newsletterTitle:'A considered edit, delivered.',newsletterDescription:'Discover new arrivals, style stories and occasional AERLON updates.',newsletterButtonText:'SUBSCRIBE',newsletterConsentText:'I agree to receive occasional AERLON updates by email.',trustEnabled:true,trustItems:['SECURE CHECKOUT','PAYMENT OPTIONS AT CHECKOUT','SHOP WITH CONFIDENCE'],copyrightText:'ALL RIGHTS RESERVED.',backToTopEnabled:true};
function applyFooterColumns(columns){
  const host=byId('mcFooterLinks');if(!host)return;host.replaceChildren();
  (Array.isArray(columns)?columns:[]).forEach((column,index)=>{
    const nav=document.createElement('nav');nav.className='mc-footer-links';nav.setAttribute('aria-label',String(column.title||`Footer links ${index+1}`));
    const heading=document.createElement('h3');heading.textContent=String(column.title||'LINKS');nav.appendChild(heading);
    (Array.isArray(column.links)?column.links:[]).forEach(link=>{
      const label=String(link.label||'').trim();if(!label)return;
      let el;
      if(link.action==='track'){el=document.createElement('button');el.type='button';el.dataset.footerAction='track';}
      else{const url=String(link.url||'').trim();if(!(/^(https:\/\/|\/(?!\/)|#|mailto:|tel:)/i.test(url)))return;el=document.createElement('a');el.href=url;if(/^https:\/\//i.test(url)){el.target='_blank';el.rel='noopener noreferrer';}}
      if(el.tagName==='A'&&/^mailto:/i.test(el.getAttribute('href')||'')){
        el.classList.add('mc-footer-email-link');
        const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
        icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('aria-hidden','true');
        icon.innerHTML='<rect x="3" y="5" width="18" height="14" rx="2"></rect><path d="m3.5 7 8.5 6 8.5-6"></path>';
        const text=document.createElement('span');text.textContent=label;
        el.append(icon,text);
      }else{el.textContent=label;}
      nav.appendChild(el);
    });
    host.appendChild(nav);
  });
  prepareFooterAccordions();
}
function prepareFooterAccordions(){
  const host=byId('mcFooterLinks');
  const about=host?.querySelector('a[href="#about"]');
  if(about)about.href='/customer-care.html#about';
  const info=host?.querySelector('a[href="/customer-care.html#about"]')?.closest('nav')||host?.querySelector('nav:last-child');
  const panel=info?.querySelector('.mc-footer-link-list')||info;
  if(panel){
    for(const [id,label] of [['shipping','Shipping'],['privacy','Privacy'],['terms','Shopping terms']]){
      const href='/customer-care.html#'+id;
      if(host.querySelector('a[href="'+href+'"]'))continue;
      const link=document.createElement('a');
      link.href=href;link.textContent=label;panel.append(link);
    }
  }
  document.querySelectorAll('#mcFooterLinks .mc-footer-links').forEach((nav,index)=>{
    if(nav.querySelector('.mc-footer-accordion-button'))return;
    const heading=nav.querySelector('h3');if(!heading)return;
    const text=heading.textContent.trim();
    const button=document.createElement('button');
    button.type='button';
    button.className='mc-footer-accordion-button';
    button.setAttribute('aria-expanded',String(!matchMedia('(max-width:720px)').matches));
    const panel=document.createElement('div');
    panel.className='mc-footer-link-list';
    panel.id='mcFooterPanel'+index;
    button.setAttribute('aria-controls',panel.id);
    const caption=document.createElement('span');caption.textContent=text;
    const caret=document.createElement('span');caret.className='mc-footer-accordion-caret';caret.textContent='⌄';caret.setAttribute('aria-hidden','true');
    button.append(caption,caret);
    heading.replaceChildren(button);
    for(const item of [...nav.children]){if(item!==heading)panel.appendChild(item);}
    nav.appendChild(panel);
    button.addEventListener('click',()=>button.setAttribute('aria-expanded',String(button.getAttribute('aria-expanded')!=='true')));
  });
}
async function applyStorefrontFooter(){
  try{
    const response=await fetch('/api/storefront/footer',{headers:{'Accept':'application/json'},cache:'no-store'});if(!response.ok)return;
    const payload=await response.json();const f={...defaultFooterSettings,...(payload.footer||{}),socials:{...defaultFooterSettings.socials,...(payload.footer?.socials||{})}};
    const footer=byId('siteFooter');if(!footer)return;footer.hidden=f.enabled===false;
    f.brandText=String(f.brandText||'AERLON').replace(/[.\s]+$/g,'').replace(/^aerlon$/i,'AERLON')||'AERLON';
    const brand=byId('mcFooterBrand');if(brand){brand.hidden=f.showBrand===false;brand.replaceChildren();if(f.logoUrl&&/^https:\/\//i.test(f.logoUrl)){const img=document.createElement('img');img.src=f.logoUrl;img.alt=f.brandText||'AERLON';img.loading='lazy';img.style.cssText='max-height:42px;max-width:190px;object-fit:contain';brand.appendChild(img);}else{brand.appendChild(document.createTextNode(f.brandText||'AERLON'));const dot=document.createElement('span');dot.textContent='.';brand.appendChild(dot);}}
    const tagline=byId('mcFooterTagline');if(tagline){tagline.textContent=f.tagline||'';tagline.hidden=f.showTagline===false||!f.tagline||String(f.tagline).replace(/[.\s]+$/g,'').toLowerCase()===f.brandText.toLowerCase();}
    const intro=byId('mcFooterIntro');if(intro){intro.textContent=f.intro||'';intro.hidden=f.showIntro===false||!f.intro;}
    document.querySelectorAll('[data-social]').forEach(link=>{const url=String(f.socials?.[link.dataset.social]||'').trim();let valid=false;
      try {
        const parsed=new URL(url), host=parsed.hostname.replace(/^www\./,'');
        const hosts={instagram:['instagram.com'],facebook:['facebook.com'],youtube:['youtube.com'],pinterest:['pinterest.com','pinterest.in'],x:['x.com','twitter.com'],whatsapp:['wa.me','api.whatsapp.com']};
        valid=parsed.protocol==='https:' && !parsed.username && !parsed.password && !parsed.port && hosts[link.dataset.social]?.includes(host) && parsed.pathname.length>1;
      } catch {}
      if (!valid) link.removeAttribute('href');link.hidden=!valid;if(valid){link.href=url;link.target='_blank';link.rel='noopener noreferrer';}});
    if(Array.isArray(f.columns)&&f.columns.length)applyFooterColumns(f.columns);
    syncCollectionLinks();
    const newsletter=byId('mcFooterNewsletter');if(newsletter)newsletter.hidden=f.newsletterEnabled===false;
    const setText=(id,value)=>{const el=byId(id);if(el&&typeof value==='string')el.textContent=value;};
    setText('mcFooterNewsletterKicker',f.newsletterKicker);setText('mcFooterNewsletterTitle',f.newsletterTitle);setText('mcFooterNewsletterDescription',f.newsletterDescription);setText('mcFooterNewsletterButtonText',f.newsletterButtonText);setText('mcFooterNewsletterConsentText',f.newsletterConsentText);
    const trust=byId('mcFooterTrust');if(trust){trust.hidden=f.trustEnabled===false;(f.trustItems||[]).slice(0,3).forEach((value,index)=>{const label=trust.querySelectorAll('.mc-trust-label')[index];if(label)label.textContent=value||'';});}
    setText('mcFooterCopyrightBrand',f.brandText||'AERLON');setText('mcFooterCopyrightText',f.copyrightText||'ALL RIGHTS RESERVED.');
    const back=byId('mcFooterBackTop');if(back)back.hidden=f.backToTopEnabled===false;
  }catch(_error){/* Keep the default footer if settings are unavailable. */}
}

async function applyStorefrontHeader(){
  try{
    const response=await fetch('/api/storefront/header',{headers:{'Accept':'application/json'}});
    if(!response.ok)return;
    const data=await response.json();
    const h=data.header||{};
    const strip=byId('announcementStrip');
    if(strip){
      if(h.showAnnouncement===false){strip.hidden=true;}
      else if(typeof h.announcement==='string'&&h.announcement.trim()){
        strip.hidden=false;
        const formatter=window.AerlonAnnouncement;
        const parts=formatter ? formatter.parts(h.announcement,h.announcementHighlights ?? h.announcementHighlight) :
          h.announcement.split(/[✦|·•]/).map(x=>x.trim()).filter(Boolean).slice(0,8).map(value=>({value}));
        if(parts.length){
          strip.classList.toggle('single-message', parts.length === 1);
          const track=strip.querySelector('.announce-track');
          track.replaceChildren();
          for(let copy=0;copy<2;copy++){
            const group=document.createElement('div');group.className='announce-group';
            parts.forEach(part=>{
              const item=document.createElement('span');
              item.className='announce-item';
              if(formatter)formatter.render(item,part);
              else item.textContent=part.value;
              group.appendChild(item);
            });
            track.appendChild(group);
          }
          const accessible=byId('announcementAccessible');if(accessible)accessible.textContent=parts.map(part=>part.value).join('. ')+'.';
        }
      }
    }
    byId('storeHeader').dispatchEvent(new CustomEvent('store-brand', {detail:h}));
    if(typeof h.tagline==='string'){
      const tagline=document.querySelector('#mcFooterTagline');
      if(tagline){tagline.textContent=h.tagline;tagline.hidden=h.showTagline===false;}
    }

  }catch(_error){/* Keep the default storefront if settings are unavailable. */}
}
applyStorefrontHeader().then(applyStorefrontFooter);
applySalesBanners();
cart=safeRead('aerlon_cart_v1',[]).filter(item=>item&&item.id&&Number.isInteger(Number(item.quantity))&&Number(item.quantity)>0&&Number(item.quantity)<=10).map(item=>({id:String(item.id),color:String(item.color||''),size:String(item.size||''),quantity:Number(item.quantity)}));safeWrite('aerlon_cart_v1',cart);renderCart();refreshCustomerSession();

byId('successContinueBtn').addEventListener('click',()=>closeModal('orderSuccessModal'));
byId('successTrackBtn').addEventListener('click',()=>{const id=byId('successOrderId').textContent;closeModal('orderSuccessModal');try{if(id&&id!=='Reference unavailable')sessionStorage.setItem('aerlon_track_ref',id)}catch{}location.assign('/track-order.html');});
byId('loginSuccessContinue').addEventListener('click',()=>closeModal('loginSuccessModal'));

// Luxury puzzle entry: show once per tab; skip for reduced-motion users.
function enableAnnouncementPause(){
  const strip=byId('announcementStrip'),track=strip?.querySelector('.announce-track');
  if(!track || strip.querySelector('.ticker-pause'))return;
  const pause=document.createElement('button');
  pause.type='button';pause.className='ticker-pause';
  let paused=false;
  function update(){
    pause.setAttribute('aria-label',paused?'Play store announcements':'Pause store announcements');
    pause.textContent=paused?'▶':'Ⅱ';
    track.style.animationPlayState=paused?'paused':'';
  }
  pause.onclick=()=>{paused=!paused;update();};
  update();strip.append(pause);
}
enableAnnouncementPause();
const intro=byId('mcIntro');
let introDismissed=false;
function dismissIntro(){if(introDismissed||!intro)return;introDismissed=true;intro.classList.add('is-leaving');document.body.style.overflow='';setTimeout(()=>intro.remove(),560)}
dismissIntro();

// Keep the existing payment value used by the checkout/API logic, while presenting premium selection cards.
function syncPaymentButtons(){document.querySelectorAll('[data-payment]').forEach(button=>{const active=button.dataset.payment===byId('payment').value;button.classList.toggle('active',active);button.querySelector('input').checked=active})}
document.querySelectorAll('[data-payment]').forEach(button=>button.addEventListener('change',()=>{byId('payment').value=button.dataset.payment;syncPaymentButtons();}));
syncPaymentButtons();

// Continue shopping now sits beside checkout in the cart footer.
byId('continueShoppingFooter').addEventListener('click',()=>{showBag(false);const target=document.querySelector('#products')||document.querySelector('#home')||document.querySelector('main')||document.body;requestAnimationFrame(()=>target.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'}));});

// Newsletter signups are stored by the storefront API; email campaigns require a mailing provider to be configured.
const footerNewsletterForm=byId('footerNewsletterForm');
if(footerNewsletterForm){
  footerNewsletterForm.addEventListener('submit',async event=>{
    event.preventDefault();
    const email=byId('footerNewsletterEmail').value.trim();
    const consent=byId('footerNewsletterConsent').checked;
    const status=byId('footerNewsletterStatus');
    const submit=footerNewsletterForm.querySelector('button[type="submit"]');
    status.textContent='';
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){status.textContent='Please enter a valid email address.';return;}
    if(!consent){status.textContent='Please confirm that you agree to receive updates.';return;}
    submit.disabled=true;
    try{
      const result=await api('/api/storefront/newsletter',{email,consent:true});
      status.textContent=result.message||'Your subscription has been saved.';
      footerNewsletterForm.reset();
    }catch(error){status.textContent=error.message||'We could not save your subscription. Please try again.';}
    finally{submit.disabled=false;}
  });
}
byId('siteFooter')?.addEventListener('click',event=>{const track=event.target.closest('[data-footer-action="track"]');if(track){location.assign('/track-order.html');return;}const link=event.target.closest('.mc-footer-links a');if(link&&collectionKeys.map(k=>'#'+k).includes(link.getAttribute('href'))){setTimeout(()=>byId('shop')?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'}),0);}});
byId('mcFooterBackTop')?.addEventListener('click',event=>{event.preventDefault();window.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});});

prepareFooterAccordions();
setCollectionFromHash();

 // Re-read stock while the tab is visible; the checkout server remains final.
 let inventoryRefreshRunning=false;
 const inventorySignature=records=>JSON.stringify(records.map(p=>[p.id,p.inventoryState,p.stock,p.price,p.salePrice,p.inventoryVariants,p.colorVariants]));
 async function refreshInventoryAvailability(force=false){
   if(document.hidden||inventoryRefreshRunning||!catalogueReady||!navigator.onLine)return;
   if(!force&&Date.now()-lastInventoryRead<15000)return;
   lastInventoryRead=Date.now();
   inventoryRefreshRunning=true;
   try{
     const headers=catalogueRevision&&!force?{"X-Aerlon-Catalogue":catalogueRevision}:{};
     const result=await api("/api/products",undefined,12000,null,headers);
     if(result.unchanged && result.revision===catalogueRevision)return;
     if(!Array.isArray(result.products))return;
     const latest=catalogueProducts(result.products);
     const revisionChanged=Boolean(result.revision&&catalogueRevision!==result.revision);
     catalogueRevision=result.revision||'';
     const threshold=Number.isInteger(result.lowStockThreshold)?result.lowStockThreshold:3;
     const configChanged=Object.hasOwn(result,'collections')&&JSON.stringify(result.collections)!==JSON.stringify(managedCollectionCards);
     if(configChanged)updateCollectionConfig(result.collections);
     if(!revisionChanged&&threshold===lowStockThreshold&&inventorySignature(latest)===inventorySignature(products)){
       if(configChanged)syncCollections();
       return;
     }
     const open=byId("productModal")?.classList.contains("show");
     const currentPhoto=Number(byId('detailImage').closest('.detailhero').dataset.imageIndex||0);
     const currentId=selectedProduct?.id,color=byId("detailColour")?.value,size=byId("detailSize")?.value;
     const previousTotal=total();
     const beforeCount=cart.length;
     products=latest;lowStockThreshold=threshold;
     const available=new Set(products.map(p=>String(p.id)));
     cart=cart.filter(item=>available.has(String(item.id)));
     if(beforeCount!==cart.length||previousTotal!==total()){
       clearAppliedCoupon();
       toast(beforeCount!==cart.length?"Unavailable styles removed. Please review your bag.":"Price updated. Please review your bag.");
       if(!cart.length&&byId("checkout").classList.contains("show")){showCheckout(false);showBag(true);}
     }
     renderCart();
     syncCollections();renderRecent();renderWish();
     if(open&&currentId){const p=products.find(x=>x.id===String(currentId));if(!p){closeModal("productModal");toast("This product is no longer available.");return;}openProduct(p.id,0,false);const swatch=[...byId("detailColourSwatches").querySelectorAll("button")].find(b=>b.title===color&&!b.disabled);swatch?.click();byId('detailThumbs').children[currentPhoto]?.click();const option=[...byId("detailSizeOptions").querySelectorAll(".size-option")].find(b=>b.textContent===size&&!b.disabled);option?.click();}
   }catch{ /* checkout remains authoritative if stock refresh fails */ }
   finally{inventoryRefreshRunning=false;}
 }
 document.addEventListener("visibilitychange",()=>{if(!document.hidden)refreshInventoryAvailability();});
 window.addEventListener("online",()=>{
   if(byId("retryProducts"))init();
   else refreshInventoryAvailability();
 });
 setInterval(refreshInventoryAvailability,45000);

init();
api("/api/storefront/weekly-pick",undefined,12000).then(data=>{weeklyBestsellers=Array.isArray(data.productIds)?data.productIds.map(String):[];if(products.length&&weeklyBestsellers.length)renderProducts();}).catch(()=>{});
;
document.getElementById('aerlonHeaderSearch').addEventListener('submit', event => {
  event.preventDefault();
  const input=byId('aerlonHeaderSearchInput');
  input.blur();
  if(byId('productModal').classList.contains('show')){
    closeModal('productModal',true);
    history.replaceState(null,'',listAddress());
  }
  searchAllCollections(!history.state?.storeSearch);
  scrollToResults();
});
