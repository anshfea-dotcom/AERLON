(() => {
  'use strict';
  const root=document.getElementById('recentSection');
  if(!root)return;
  const $=selector=>root.querySelector(selector);
  const track=$('.arv-track'),room=$('.arv-room'),panel=$('.arv-panel'),controls=$('.arv-controls'),meter=$('.arv-meter');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const behavior=()=>reduced.matches?'instant':'smooth';
  const entries=new Map();
  let current=null, drag=null, suppressUntil=0, frame=0;
  function node(tag,cls,text){
    const el=document.createElement(tag);el.className='arv-'+cls;if(text)el.textContent=text;return el;
  }
  function sync(){
    frame=0;
    const max=track.scrollWidth-track.clientWidth, left=Math.max(0,Math.min(max,track.scrollLeft));
    controls.hidden=meter.hidden=max<2;
    controls.firstElementChild.disabled=left<2;controls.lastElementChild.disabled=left>=max-2;
    room.toggleAttribute('data-start-fade',max>1&&left>1);room.toggleAttribute('data-end-fade',left<max-1);
    if(max>1)meter.firstElementChild.style.transform='translateX('+100*left/track.scrollWidth+'%) scaleX('+track.clientWidth/track.scrollWidth+')';
  }
  function schedule(){if(!frame)frame=requestAnimationFrame(sync)}
  function center(entry){track.scrollTo({left:track.scrollLeft+entry.item.getBoundingClientRect().left-track.getBoundingClientRect().left+(entry.item.offsetWidth-track.clientWidth)/2,behavior:behavior()})}
  function load(entry,view){
    if(entry.photos[view]||!entry.sources[view])return;
    const img=node('img','photo');img.classList.add('arv-'+view);img.alt='';img.decoding='async';img.draggable=false;
    entry.photos[view]=img;
    let fallback=false;
    img.onload=()=>{
      entry.form.classList.remove('arv-loading');
      if(view==='side')entry.item.classList.add('arv-with-side');
      if(current===entry)panelPhoto(entry);
    };
    img.onerror=()=>{
      if(!fallback){fallback=true;img.src=entry.sources[view];return}
      img.remove();entry.form.classList.remove('arv-loading');
      if(view==='front'&&!entry.form.querySelector('.arv-unavailable'))entry.form.append(node('span','unavailable','Image unavailable'));
    };
    // A renamed or replaced catalogue image gets a fresh browser cache key.
    let version=2166136261;
    for(const char of entry.sources[view])version=Math.imul(version^char.charCodeAt(0),16777619);
    img.src='/recently-viewed/image/'+encodeURIComponent(entry.product.id)+'/'+view+'?v='+(version>>>0);
    entry.form.append(img);
  }
  function reveal(entry){load(entry,'front');load(entry,'side')}
  const visible=new IntersectionObserver(records=>{
    for(const record of records)if(record.isIntersecting){
      const entry=entries.get(record.target.dataset.id);if(entry)reveal(entry);visible.unobserve(record.target);
    }
  },{rootMargin:'100px'});
  function panelPhoto(entry){
    const wrap=$('.arv-panel-photo'), img=entry.photos.front;
    if(!img?.naturalWidth){wrap.replaceChildren();return}
    if(wrap.firstElementChild?.src!==img.currentSrc){const copy=document.createElement('img');copy.alt='';copy.src=img.currentSrc;wrap.replaceChildren(copy)}
  }
  function close(restore=false){
    if(!current)return;
    const entry=current;current=null;
    entry.item.classList.remove('arv-open');entry.pick.setAttribute('aria-expanded','false');entry.close.hidden=true;
    track.classList.remove('arv-selected');panel.hidden=true;$('.arv-status').textContent='';
    if(restore)entry.pick.focus({preventScroll:true});
  }
  function open(entry){
    if(current===entry){close(true);return}
    close();current=entry;reveal(entry);center(entry);
    track.classList.add('arv-selected');entry.item.classList.add('arv-open');entry.pick.setAttribute('aria-expanded','true');entry.close.hidden=false;
    const p=entry.product, url=p.slug?'/product/'+encodeURIComponent(p.slug):'/?product='+encodeURIComponent(p.id);
    $('#arv-name').textContent=p.name;$('.arv-view').href=url;$('.arv-review').href=url+'#reviewList';
    panelPhoto(entry);panel.hidden=false;$('.arv-status').textContent=p.name+' details opened.';
  }
  function create(product,index,total){
    const item=node('div','item'),pick=node('button','pick'),stage=node('span','stage'),swing=node('span','swing'),form=node('span','form');
    const remove=node('button','close','×');remove.type='button';remove.classList.add('arv-item-close');remove.hidden=true;remove.setAttribute('aria-label','Close '+product.name);
    pick.type='button';pick.setAttribute('aria-controls','arv-detail');pick.setAttribute('aria-expanded','false');pick.setAttribute('aria-label','Inspect '+product.name);
    const sources=arvViews(product);
    if(sources.front)form.classList.add('arv-loading');else form.append(node('span','unavailable','Image unavailable'));
    stage.setAttribute('aria-hidden','true');item.dataset.id=String(product.id);
    swing.append(form);stage.append(swing);pick.append(stage,node('span','index',String(index+1).padStart(2,'0')+' / '+String(total).padStart(2,'0')),node('span','label',product.name));item.append(pick,remove);
    const entry={product,item,pick,form,sources,photos:{},close:remove};entries.set(item.dataset.id,entry);
    pick.onclick=()=>{if(performance.now()>suppressUntil)open(entry)};remove.onclick=()=>close(true);
    return item;
  }
  root.addEventListener('arv:update',event=>{
    const products=event.detail;
    close();visible.disconnect();entries.clear();
    track.replaceChildren(...products.map((p,i)=>create(p,i,products.length)));
    root.hidden=!products.length;
    $('.arv-count').textContent=products.length+' '+(products.length===1?'piece':'pieces');
    for(const {item} of entries.values())visible.observe(item);sync();
  });
  $('.arv-panel-close').onclick=()=>close(true);
  // On a closed, already-loaded product URL a fragment alone would not reopen the dialog.
  panel.addEventListener('click',event=>{
    const a=event.target.closest('a');
    if(!a||!current||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
    const url=new URL(a.href);
    if(url.pathname===location.pathname&&url.search===location.search){
      event.preventDefault();const id=current.product.id;openProduct(id);
      if(url.hash)requestAnimationFrame(()=>document.getElementById('reviewList').scrollIntoView({block:'start',behavior:'instant'}));
    }
  });
  controls.onclick=event=>{const step=Number(event.target.closest('button')?.dataset.arvStep);if(step)track.scrollBy({left:step*track.firstElementChild.offsetWidth,behavior:behavior()})};
  track.addEventListener('keydown',event=>{
    if(!['ArrowRight','ArrowLeft','Home','End'].includes(event.key))return;
    const list=[...entries.values()],index=list.findIndex(e=>e.item.contains(event.target));if(index<0)return;
    event.preventDefault();const next=list[event.key==='Home'?0:event.key==='End'?list.length-1:Math.max(0,Math.min(list.length-1,index+(event.key==='ArrowRight'?1:-1)))];
    next.pick.focus({preventScroll:true});center(next);
  });
  document.addEventListener('keydown',event=>{if(current&&event.key==='Escape')close(true)});
  track.addEventListener('wheel',event=>{
    if(event.ctrlKey||event.shiftKey||Math.abs(event.deltaX)>=Math.abs(event.deltaY))return;
    const delta=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?track.clientWidth:1);
    if((delta<0&&track.scrollLeft>1)||(delta>0&&track.scrollLeft<track.scrollWidth-track.clientWidth-1)){event.preventDefault();track.scrollLeft+=delta}
  },{passive:false});
  track.onpointerdown=event=>{if(event.pointerType==='mouse'&&event.button===0)drag={id:event.pointerId,x:event.clientX,left:track.scrollLeft,moved:false}};
  track.onpointermove=event=>{
    if(!drag||event.pointerId!==drag.id)return;
    if(!event.buttons){drag=null;track.classList.remove('arv-dragging');return}
    const dx=event.clientX-drag.x;
    if(!drag.moved&&Math.abs(dx)<6)return;
    if(!drag.moved){drag.moved=true;track.setPointerCapture(drag.id);track.classList.add('arv-dragging')}
    track.scrollLeft=drag.left-dx;
  };
  function endDrag(){if(drag?.moved)suppressUntil=performance.now()+300;drag=null;track.classList.remove('arv-dragging')}
  track.onpointerup=track.onpointercancel=track.onlostpointercapture=endDrag;
  track.addEventListener('scroll',schedule,{passive:true});new ResizeObserver(schedule).observe(track);
})();
