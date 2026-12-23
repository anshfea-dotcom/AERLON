(() => {
const labels={men:'Men',women:'Women',shirts:'Shirts',hoodies:'Hoodies',kurtis:'Kurtis','new-arrivals':'New Arrivals',jackets:'Jackets',sneakers:'Sneakers'};
const priority=['shirts','hoodies','kurtis','new-arrivals','jackets','sneakers','men','women'];
function legacyMatches(p,key){
  if(key==="all")return true;
  if(key==="new-arrivals")return String(p.category||"New Arrivals").trim().toLowerCase()==="new arrivals";
  if(key==="shirts"||key==="hoodies"||key==="kurtis")
    return String(p.category||'').trim().toLowerCase().replace(/s$/,'')===key.slice(0,-1);
  const rawAudience=String(p.audience||p.gender||p.department||"").trim().toLowerCase().replace(/[’']/g,"").replace(/[._-]+/g," ").replace(/\s+/g," ");
  const audience=rawAudience.replace(/\s/g,"");
  const type=String(p.productType||p.category||p.type||"").toLowerCase();
  const text=[p.name,type,p.tags,p.collection].flatMap(v=>Array.isArray(v)?v:[v||""]).join(" ").toLowerCase();
  const menAudience=new Set(["men","mens","man","male","boy","boys","menswear"]);
  const womenAudience=new Set(["women","womens","woman","female","girl","girls","womenswear","ladies","lady"]);
  const unisexAudience=new Set(["unisex","all","allgender","all genders","menandwomen","womenandmen"]);
  if(key==="men")return menAudience.has(audience)||unisexAudience.has(audience)||(!menAudience.has(audience)&&!womenAudience.has(audience)&&/\b(men|mens|man|male|boy|boys|menswear)\b/.test(text));
  if(key==="women")return womenAudience.has(audience)||unisexAudience.has(audience)||(!menAudience.has(audience)&&!womenAudience.has(audience)&&/\b(women|womens|woman|female|girl|girls|womenswear|ladies|lady)\b/.test(text));
  if(key==="jackets")return /\b(jacket|jackets|outerwear|windbreaker|bomber)\b/.test(type+" "+text);
  return key==="sneakers"&&/sneaker|trainer|footwear|shoe|shoes|kick/.test(type+" "+text);
}

function matches(p,card){
  if(!card)return false;
  if(card.kind==='legacy')return Object.hasOwn(labels,card.value)&&legacyMatches(p,card.value);
  return card.kind==='category'&&String(p.category||'New Arrivals').trim().toLowerCase()===String(card.value).trim().toLowerCase();
}
function defaultCards(products){
  return priority.filter(k=>products.some(p=>legacyMatches(p,k))).slice(0,4).map(value=>({id:'collection-'+value,label:labels[value],kind:'legacy',value,photo:'',enabled:true}));
}
window.AerlonCollections={labels,priority,legacyMatches,matches,defaultCards};
})();
