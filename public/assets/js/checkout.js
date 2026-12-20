// AERLON Obsidian Flow. Request retry keys contain no address or gift code.
let lastCheckoutAttempt;
async function checkoutAttempt(method,body){
  const bytes=new TextEncoder().encode(JSON.stringify([method,body]));
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  try{lastCheckoutAttempt||=JSON.parse(sessionStorage.getItem('aerlon_checkout_attempt'));}catch{}
  if(lastCheckoutAttempt?.digest!==digest){
    lastCheckoutAttempt={digest,id:crypto.randomUUID()};
    try{sessionStorage.setItem('aerlon_checkout_attempt',JSON.stringify(lastCheckoutAttempt));}catch{}
  }
  return lastCheckoutAttempt.id;
}
function endCheckoutAttempt(){
  lastCheckoutAttempt=null;
  try{sessionStorage.removeItem('aerlon_checkout_attempt');}catch{}
}
(() => {
  const by=id=>document.getElementById(id);
  const dialog=by('checkout'),box=dialog.querySelector('.checkout-box');
  const form=by('orderForm'),delivery=by('deliveryFields');
  const status=by('addressMessage'),locate=by('locateAddress');
  const addressList=by('checkoutSavedAddresses'),addressNote=by('checkoutAddressSaveMessage');
  const error=by('checkoutError'),save=by('checkoutSaveAddress'),addNew=by('checkoutAddAddress');
  const giftDetails=by('checkoutGiftDetails'),giftInput=by('checkoutGiftCode'),giftMessage=by('checkoutGiftMessage');
  const keys=['name','phone','pin','city','state','house','address','landmark','addressType','email'];
  const addressFields=by('checkoutAddressFields'),addressType=by('addressType');
  function setAddressFieldsOpen(open){
    addressFields.hidden=!open;
    addNew.setAttribute('aria-expanded',String(open));
  }
  function syncAddressType(){
    document.querySelectorAll('#checkout [data-address-type]').forEach(button=>{
      const selected=button.dataset.addressType===addressType.value;
      button.classList.toggle('is-selected',selected);
      button.setAttribute('aria-pressed',String(selected));
    });
  }
  document.querySelectorAll('#checkout [data-address-type]').forEach(button=>{
    button.addEventListener('click',()=>{
      addressType.value=button.dataset.addressType;
      syncAddressType();revision++;setError('');
    });
  });
  syncAddressType();setAddressFieldsOpen(true);
  by('checkoutContinueShopping').addEventListener('click',()=>{
    showCheckout(false);
    document.querySelector('#products')?.scrollIntoView({behavior:'smooth',block:'start'});
  });
  let addresses=[],activeId=null,account=null,loadingAddresses=false,lookupId=0,revision=0,previousPin='',gpsRetry=false,locationRequest=0;
  function setError(text){
    error.hidden=!text;
    error.textContent=text||'';
    if(text){error.scrollIntoView({block:'nearest',behavior:'auto'});}
  }
  let stage=1,summaryExpanded=false;
  const layout=dialog.querySelector('.checkout-layout');
  const next=by('checkoutNext'),back=by('checkoutBack'),place=by('placeOrder');
  const summaryToggle=by('checkoutSummaryToggle'),title=by('checkoutTitle');
  title.tabIndex=-1;
  // The keyboard and collapsing browser chrome can change the visual viewport
  // without changing the layout viewport on mobile Chrome/WebView/Safari.
  // Only the content pane may scroll; keep the shell and action dock in view.
  let viewportFrame=0;
  function syncViewport(){
    if(!dialog.classList.contains('show'))return;
    const viewport=window.visualViewport;
    const mobile=window.matchMedia('(max-width:780px)').matches;
    if(mobile&&viewport&&Math.abs(viewport.scale-1)<.02){
      const height=Math.round(viewport.height);
      dialog.style.setProperty('--checkout-viewport-height',height+'px');
      dialog.style.setProperty('--checkout-viewport-top',Math.max(0,Math.round(viewport.offsetTop))+'px');
      dialog.dataset.compactViewport=String(height<480);
    }else{
      dialog.style.removeProperty('--checkout-viewport-height');
      dialog.style.removeProperty('--checkout-viewport-top');
      delete dialog.dataset.compactViewport;
    }
  }
  function scheduleViewport(){
    if(!dialog.classList.contains('show')||viewportFrame)return;
    viewportFrame=requestAnimationFrame(()=>{viewportFrame=0;syncViewport();});
  }
  window.addEventListener('resize',scheduleViewport,{passive:true});
  window.visualViewport?.addEventListener('resize',scheduleViewport,{passive:true});
  window.visualViewport?.addEventListener('scroll',scheduleViewport,{passive:true});
  function resetStageScroll(){
    // overflow:hidden alone can still be scrolled by focus/scrollIntoView.
    // Reset both outer containers for browsers without overflow:clip.
    dialog.scrollTop=0;box.scrollTop=0;layout.scrollTop=0;
  }
  function syncSummary(){
    dialog.dataset.summaryExpanded=String(summaryExpanded);
    summaryToggle.setAttribute('aria-expanded',String(summaryExpanded));
    summaryToggle.textContent=summaryExpanded?'Hide details −':'Show details +';
  }
  function setStep(step,{scroll=true,clear=true}={}){
    const changed=stage!==step;
    // Release a focused address/coupon input before hiding its step. Otherwise
    // a mobile keyboard may leave the modal panned up even after the step changes.
    if(changed&&layout.contains(document.activeElement))document.activeElement.blur();
    stage=step;
    dialog.dataset.obsidianStep=String(step);
    by('checkoutMain').hidden=step===1;
    delivery.hidden=step!==2;
    by('couponPanel').hidden=step!==3;
    if(step===3)showCheckoutOffers();
    by('paymentStep').hidden=step!==3;
    by('checkoutContinueShopping').hidden=step!==1;
    next.hidden=step===3;
    back.hidden=step===1;
    place.hidden=step!==3;
    next.textContent=step===1?'Continue to address':'Continue to payment';
    title.textContent=['Your selection','Delivery details','Secure payment'][step-1];
    by('checkoutStageCaption').textContent='Step '+step+' of 3';
    for(const button of dialog.querySelectorAll('[data-checkout-stage]')){
      const n=Number(button.dataset.checkoutStage);
      button.disabled=n>step||place.disabled;
      button.classList.toggle('is-complete',n<step);
      button.querySelector('.obsidian-step-icon').textContent=n<step?'✓':String(n).padStart(2,'0');
      if(n===step)button.setAttribute('aria-current','step');else button.removeAttribute('aria-current');
    }
    if(step===3){
      const a=addressData();
      by('checkoutDeliveryReview').textContent=[a.name,a.house,a.address,a.city,a.state,a.postalCode].filter(Boolean).join(', ')+' · '+a.phone;
    }
    summaryExpanded=false;syncSummary();
    if(clear)setError('');
    if(scroll){
      syncViewport();
      if(changed&&dialog.classList.contains('show'))title.focus({preventScroll:true});
      resetStageScroll();
    }
  }
  function advance(){
    if(place.disabled)return;
    if(stage===1){if(validateBag())setStep(2);}
    else if(stage===2){if(!invalidField())setStep(3);}
  }
  next.addEventListener('click',advance);
  back.addEventListener('click',()=>{if(!place.disabled&&stage>1)setStep(stage-1);});
  by('checkoutEditAddress').addEventListener('click',()=>setStep(2));
  summaryToggle.addEventListener('click',()=>{summaryExpanded=!summaryExpanded;syncSummary();});
  dialog.querySelectorAll('[data-checkout-stage]').forEach(button=>button.addEventListener('click',()=>{
    const target=Number(button.dataset.checkoutStage);
    if(!place.disabled&&target<stage)setStep(target);
  }));
  form.addEventListener('keydown',event=>{
    if(event.key==='Enter'&&stage!==3&&event.target.matches('input:not([type=button]):not([type=submit])')){
      event.preventDefault();advance();
    }
  });
  window.aerlonCheckoutProcessing=busy=>{
    next.disabled=busy;back.disabled=busy;by('checkoutEditAddress').disabled=busy;by('closeCheckout').disabled=busy;
    dialog.querySelectorAll('[data-checkout-stage]').forEach(button=>button.disabled=busy||Number(button.dataset.checkoutStage)>stage);
    if(busy){place.setAttribute('aria-busy','true');form.setAttribute('aria-busy','true');}
    else{place.removeAttribute('aria-busy');form.removeAttribute('aria-busy');}
  };
  const inferredArea=new Map();
  function resetAreaLookup(){
    lookupId++;
    locationRequest++;
    previousPin='';
    inferredArea.clear();
    locate.disabled=false;
    locate.removeAttribute('aria-busy');
    locate.textContent='⌖ Use my location';
    locationStatus('','');
  }
  function locationStatus(state,text){
    status.dataset.state=state;
    status.setAttribute('aria-live',state==='error'?'assertive':'polite');
    status.textContent=(state==='success'?'✓ ':state==='error'?'⚠ ':state==='loading'?'Checking: ':'')+text;
  }
  function invalidField(){
    const input=delivery.querySelector('input:invalid,select:invalid');
    if(input){
      if(stage!==2)setStep(2,{clear:false});
      setAddressFieldsOpen(true);
      setError('Please complete your delivery address. Check the highlighted field and try again.');
      input.focus();input.reportValidity();
      return true;
    }
    setError('');return false;
  }
  form.addEventListener('invalid',event=>{
    if(delivery.contains(event.target)){
      if(stage!==2)setStep(2,{clear:false});
      setAddressFieldsOpen(true);
      setError('Please enter your delivery details correctly before placing your order.');
    }
  },true);
  function addressData(){
    return {name:by('name').value.trim(),phone:by('phone').value.trim(),
      email:by('email').value.trim(),postalCode:by('pin').value.trim(),
      city:by('city').value.trim(),state:by('state').value.trim(),
      house:by('house').value.trim(),address:by('address').value.trim(),
      landmark:by('landmark').value.trim(),addressType:by('addressType').value};
  }
  function applyAddress(address,edit=false){
    for(const key of keys){
      const actual=key==='pin'?'postalCode':key;
      if(address[actual]!==undefined)by(key).value=address[actual];
    }
    activeId=address.id||null;
    revision++;resetAreaLookup();
    setError('');syncAddressType();setAddressFieldsOpen(edit);drawAddresses();
    addressNote.textContent=edit?'Editing this saved address. Tap Save address when ready.':'Saved address selected. Tap Edit to change it.';
  }
  function drawAddresses(){
    addressList.replaceChildren();
    addressList.hidden=!addresses.length;
    for(const address of addresses){
      const row=document.createElement('div');
      row.className='checkout-saved-address'+(address.id===activeId?' selected':'');
      const pick=document.createElement('button');pick.type='button';pick.className='checkout-use-address';
      const type=address.addressType||'Home';
      const radio=document.createElement('span');radio.className='checkout-address-radio';radio.setAttribute('aria-hidden','true');
      const tile=document.createElement('span');tile.className='checkout-address-icon';tile.textContent=type==='Home'?'⌂':type==='Work'?'▣':'⌖';tile.setAttribute('aria-hidden','true');
      const details=document.createElement('span');details.className='checkout-address-details';
      const name=document.createElement('strong');name.textContent=type;
      const line=document.createElement('small');
      line.textContent=[address.name,address.house,address.address,address.city,address.state,address.postalCode].filter(Boolean).join(', ');
      details.append(name,line);pick.append(radio,tile,details);pick.onclick=()=>applyAddress(address);
      pick.setAttribute('aria-pressed',String(address.id===activeId));
      const remove=document.createElement('button');remove.type='button';remove.className='checkout-remove-address';remove.textContent='Delete';
      remove.setAttribute('aria-label','Delete saved address '+(address.addressType||''));
      remove.onclick=async()=>{
        if(!window.confirm('Delete this saved address from your account?'))return;
        remove.disabled=true;
        try{await api('/api/customer/addresses/'+encodeURIComponent(address.id),undefined,15000,'DELETE');
          addresses=addresses.filter(item=>item.id!==address.id);
          if(activeId===address.id)activeId=null;
          drawAddresses();addressNote.textContent='Address removed from your account.';
        }catch(err){addressNote.textContent='Could not delete address: '+err.message;remove.disabled=false;}
      };
      const edit=document.createElement('button');edit.type='button';edit.className='checkout-edit-address';edit.textContent='Edit';
      edit.setAttribute('aria-label','Edit saved address '+(address.addressType||''));
      edit.onclick=()=>{applyAddress(address,true);by('house').focus();};
      row.append(pick,edit,remove);addressList.append(row);
    }
  }
  async function loadAddresses(){
    if(loadingAddresses)return;
    loadingAddresses=true;addressNote.textContent='Checking saved addresses…';
    try{
      const me=await api('/api/auth/me');
      if(!dialog.classList.contains('show'))return;
      const previousAccountId=account?.id;
      account=me.authenticated?me.user:null;
      if(previousAccountId!==account?.id){addresses=[];activeId=null;}
      if(!account){
        addresses=[];activeId=null;drawAddresses();
        addressNote.textContent='Sign in to save addresses across devices. Guest checkout is available.';
        setAddressFieldsOpen(true);syncAddressType();
        return;
      }
      const result=await api('/api/customer/addresses');
      if(!dialog.classList.contains('show'))return;
      addresses=Array.isArray(result.addresses)?result.addresses:[];drawAddresses();
      if(!by('name').value)by('name').value=account.name||'';
      if(!by('email').value)by('email').value=account.email||'';
      if(!by('phone').value)by('phone').value=account.phone||'';
      if(!activeId&&addresses.length&&!by('address').value)applyAddress(addresses[0]);
       else if(!addresses.length)setAddressFieldsOpen(true);
      addressNote.textContent=addresses.length?'Choose a saved address or add a new one.':'Your address will be saved to this account when you place an order.';
    }catch(err){
      addressNote.textContent='Saved addresses unavailable: '+err.message+'. You can still enter an address manually.';
    }finally{loadingAddresses=false;}
  }
  async function persistAddress(showMessage=true){
    if(!account){
      if(showMessage)addressNote.textContent='Please sign in to save an address to your customer account.';
      return false;
    }
    setAddressFieldsOpen(true);
    if(invalidField())return false;
    const data=addressData();
    const result=await api('/api/customer/addresses',{...data,...(activeId?{id:activeId}:{})});
    const updated=result.address;
    activeId=updated.id;
    addresses=[updated,...addresses.filter(x=>x.id!==updated.id)];
    drawAddresses();setAddressFieldsOpen(false);
    if(showMessage)addressNote.textContent='✓ Address saved to your AERLON account.';
    return true;
  }
  save.addEventListener('click',async()=>{
    save.disabled=true;addressNote.textContent='Saving address…';
    try{const saved=await persistAddress(true);if(saved||!account)addressNote.scrollIntoView({block:'nearest'});}catch(err){addressNote.textContent='Could not save address: '+err.message;addressNote.scrollIntoView({block:'nearest'});}
    finally{save.disabled=false;}
  });
  addNew.addEventListener('click',()=>{
    activeId=null;revision++;resetAreaLookup();
    for(const key of keys)if(key!=='email')by(key).value=key==='addressType'?'Home':'';
    if(account){
      by('name').value=account.name||'';
      by('phone').value=account.phone||'';
      by('email').value=account.email||'';
    }
    drawAddresses();setError('');locationStatus('','');syncAddressType();setAddressFieldsOpen(true);
    addressNote.textContent='Enter the new address below, then tap Save address.';
    by('house').focus();
  });
  // The account ID lives on the server; no address or phone is placed in localStorage.
  window.aerlonSaveCheckoutAddress=()=>account?persistAddress(false).catch(()=>false):Promise.resolve(false);
  new MutationObserver(()=>{
    if(dialog.classList.contains('show')){syncViewport();setStep(1);loadAddresses();}
    else{if(viewportFrame){cancelAnimationFrame(viewportFrame);viewportFrame=0;}
      dialog.style.removeProperty('--checkout-viewport-height');
      dialog.style.removeProperty('--checkout-viewport-top');
      delete dialog.dataset.compactViewport;
      lookupId++;revision++;locationRequest++;gpsRetry=false;locationStatus('','');locate.disabled=false;locate.removeAttribute('aria-busy');locate.textContent='⌖ Use my location';}
  }).observe(dialog,{attributes:true,attributeFilter:['class']});
  const syncGift=()=>{
    const gift=by('payment').value==='GIFT';
    giftDetails.hidden=!gift;
    by('checkoutGrandLabel').textContent=gift?'Gift card total':'Total on delivery';
    giftInput.required=gift;
    if(!gift){giftMessage.textContent='The gift card must cover your full order total.';}
  };
  document.querySelector('.payment-methods').addEventListener('change',()=>{syncGift();setError('');});
  syncGift();
  by('checkoutCheckGift').onclick=async()=>{
    const code=giftInput.value.trim().toUpperCase();
    if(!code){giftMessage.textContent='Enter your AERLON gift code first.';giftInput.focus();return;}
    const button=by('checkoutCheckGift');button.disabled=true;button.textContent='Checking…';
    giftMessage.textContent='Verifying gift card balance…';
    try{
      const result=await api('/api/gift-cards/check',{code});
      const amount=Number(result.balance)||0,due=checkoutDue();
      giftMessage.textContent=amount>=due&&due>0?
        '✓ Card balance '+money(amount)+' covers the total '+money(due)+'.':
        'Card balance '+money(amount)+' is insufficient for '+money(due)+'. Use Cash on Delivery or a fully funded card.';
    }catch(e){giftMessage.textContent='Could not verify gift card: '+e.message;}
    finally{button.disabled=false;button.textContent='Check balance';}
  };
  const pin=by('pin');
  delivery.addEventListener('input',event=>{
    revision++;setError('');
    inferredArea.delete(event.target.id);
  });
  pin.addEventListener('input',async()=>{
    const code=pin.value;
    if(code===previousPin && code && status.dataset.state==='success')return;
    for(const [key,value] of inferredArea){
      if(by(key).value===value)by(key).value='';
    }
    resetAreaLookup();
    if(!/^[1-9]\d{5}$/.test(code)){
      if(code)locationStatus('','Enter a six-digit PIN code.');
      return;
    }
    const id=lookupId;
    locationStatus('loading','Checking PIN and delivery area…');
    const old=[by('city').value,by('state').value];
    try{
      const found=await api('/api/checkout/address/pin',{pin:code},9000);
      if(id!==lookupId||pin.value!==code)return;
      previousPin=code;
      for(const [index,key] of ['city','state'].entries())if(found[key]&&by(key).value===old[index]){
        by(key).value=found[key];
        inferredArea.set(key,found[key]);
      }
      locationStatus('success','PIN verified. Please confirm your city and state.');
    }catch(err){if(id===lookupId)locationStatus('error',err.message+' You may enter the details manually.');}
  });
  by('enterPin').addEventListener('click',()=>{
    revision++;locationRequest++;lookupId++;
    locate.disabled=false;locate.removeAttribute('aria-busy');locate.textContent='⌖ Use my location';
    setAddressFieldsOpen(true);
    locationStatus('','Enter your six-digit PIN code to find the area.');
    pin.focus();
  });
  locate.addEventListener('click',async()=>{
    setAddressFieldsOpen(true);
    if(!navigator.geolocation){
      locationStatus('error','Location is unavailable in this browser. Please enter your PIN.');
      pin.focus();return;
    }
    locate.disabled=true;locate.setAttribute('aria-busy','true');locate.textContent='Finding location…';
    const current=++revision,request=++locationRequest;lookupId++;
    locationStatus('loading','Requesting your location. You can also enter your address manually.');
    try{
      const position=await new Promise((resolve,reject)=>
        navigator.geolocation.getCurrentPosition(resolve,reject,{
          enableHighAccuracy:gpsRetry,timeout:gpsRetry?30000:20000,maximumAge:gpsRetry?0:120000
        })
      );
      if(request!==locationRequest)return;
      if(current!==revision){locationStatus('','Location lookup stopped because the address was edited.');return;}
      if(position.coords.accuracy>1200)throw new Error('Your location is approximate. Retry or enter a PIN.');
      locationStatus('loading','Location received. Finding your city, state and PIN…');
      const found=await api('/api/checkout/address/location',{
        lat:position.coords.latitude,lon:position.coords.longitude
      },12000);
      if(request!==locationRequest)return;
      if(current!==revision){locationStatus('','Location lookup stopped because the address was edited.');return;}
      for(const key of ['pin','city','state','address'])if(found[key])by(key).value=found[key];
      inferredArea.clear();
      for(const key of ['city','state'])if(found[key])inferredArea.set(key,found[key]);
      previousPin=found.pin||'';
      locationStatus('success','Area fetched successfully. Check your PIN and add your house and street before placing the order.');
      gpsRetry=false;locate.textContent='⌖ Update location';
    }catch(err){
      if(request!==locationRequest)return;
      if(current!==revision){locationStatus('','Location lookup stopped because the address was edited.');return;}
      gpsRetry=true;locate.textContent='⌖ Retry location';
      const explanation={1:'Location permission was denied.',2:'Your device could not determine location.',3:'Location request timed out.'};
      locationStatus('error',(explanation[err.code]||err.message)+' Enter the address manually or retry.');
    }finally{if(request===locationRequest){locate.disabled=false;locate.removeAttribute('aria-busy');if(locate.textContent==='Finding location…')locate.textContent='⌖ Use my location';}}
  });
  by('removeCoupon').onclick=()=>clearAppliedCoupon('Coupon removed.');
  by('checkoutItems').addEventListener('click',e=>{
    const quantityButton=e.target.closest('[data-checkout-quantity]');
    if(quantityButton){
      const item=cart.find(row=>cartKey(row)===quantityButton.dataset.checkoutQuantity);
      if(!item)return;
      change(cartKey(item),Number(quantityButton.dataset.delta));
      if(!cart.length){showCheckout(false);showBag(true);return;}
      renderCheckoutItems();updateCheckoutSummary();
      return;
    }
    const button=e.target.closest('[data-fix-variant]');
    if(!button)return;
    const item=cart.find(row=>cartKey(row)===button.dataset.fixVariant);
    if(!item)return;
    const product=products.find(p=>String(p.id)===String(item.id));
    clearAppliedCoupon();
    cart=cart.filter(row=>row!==item);
    renderCart();
    showCheckout(false);
    if(product)openProduct(product.id);
  });
  function validateBag(){
    if(!cart.length){setError('Your bag is empty. Add a product before ordering.');return false;}
    const incomplete=cart.find(item=>{
      const p=products.find(x=>String(x.id)===String(item.id));
      const variants=Array.isArray(p?.inventoryVariants)?p.inventoryVariants:[];
      return !item.size || (!item.color && (variants.length||p?.colors?.length));
    });
    if(incomplete){
      if(stage!==1)setStep(1,{clear:false});
      setError('⚠ Please select your size'+(!incomplete.color?' and colour':'')+' for every product before placing an order. Use “Select size” in the order summary.');
      by('checkoutItems').scrollIntoView({block:'nearest'});
      return false;
    }
    return true;
  }
  window.aerlonCheckoutValidate=()=>{
    if(stage!==3||!validateBag()||invalidField())return false;
    if(by('payment').value==='GIFT'&&!giftInput.value.trim()){
      setError('Enter your gift card code to continue.');
      giftInput.focus();return false;
    }
    setError('');return true;
  };
  form.addEventListener('reset',()=>{
    activeId=null;gpsRetry=false;resetAreaLookup();
    setAddressFieldsOpen(true);
    setTimeout(()=>{syncGift();syncAddressType();setStep(1);},0);
  });
})();

(() => {
  const track = document.getElementById('recentProducts');
  const controls = document.getElementById('recentControls');
  const prev = document.getElementById('recentPrev');
  const next = document.getElementById('recentNext');
  function sync() {
    const end = track.scrollWidth - track.clientWidth;
    controls.hidden = end < 2;
    prev.disabled = track.scrollLeft <= 1;
    next.disabled = track.scrollLeft >= end - 1;
  }
  function move(direction) {
    const card = track.querySelector('.card');
    if (card) track.scrollBy({ left: direction * (card.offsetWidth + parseFloat(getComputedStyle(track).columnGap)), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }
  prev.onclick = () => move(-1);
  next.onclick = () => move(1);
  track.addEventListener('keydown', e => {
    if (['ArrowLeft','ArrowRight'].includes(e.key)) { e.preventDefault(); move(e.key === 'ArrowLeft' ? -1 : 1); }
  });
  track.addEventListener('scroll', sync, { passive: true });
  new ResizeObserver(sync).observe(track);
  new MutationObserver(sync).observe(track, { childList: true });
})();


function finishCheckout(result,method){
  // Kick off optional account address saving before resetting the form.
  try{window.aerlonSaveCheckoutAddress?.();}catch{}
  endCheckoutAttempt();
  showCheckout(false);
  cart=[];
  appliedCoupon=null;
  document.getElementById('orderForm').reset();
  document.getElementById('couponMessage').textContent='';
  syncPaymentButtons();
  renderCart();
  showOrderSuccess(result.orderId,result.message,method);
}

document.getElementById('orderForm').addEventListener('submit',async event=>{
  event.preventDefault();
  const button=document.getElementById('placeOrder');
  if(document.getElementById('checkout').dataset.obsidianStep!=='3'||button.disabled||!window.aerlonCheckoutValidate?.())return;
  if(document.getElementById('applyCouponBtn').disabled){toast('Please wait for coupon validation.');return;}
  const method=document.getElementById('payment').value;
  if(!['COD','GIFT'].includes(method))return;
  button.disabled=true;window.aerlonCheckoutProcessing?.(true);button.textContent='Placing your order…';
  try{
    const body=payload();
    body.expectedTotal=checkoutDue();
    if(method==='GIFT')body.giftCode=document.getElementById('checkoutGiftCode').value.trim().toUpperCase();
    body.attemptId=await checkoutAttempt(method,body);
    const url=method==='GIFT'?'/api/orders/gift':'/api/orders/cod';
    const result=await api(url,body,30000);
    finishCheckout(result,method);
  }catch(error){
    const node=document.getElementById('checkoutError');
    node.textContent='⚠ '+(error.message||'Could not place the order. Please retry.');
    node.hidden=false;node.scrollIntoView({block:'nearest'});
  }finally{
    button.disabled=false;window.aerlonCheckoutProcessing?.(false);
    updateCheckoutSummary();
  }
});
function refreshCheckoutMethods(){
  // Intentionally COD and funded gift cards only; keep legacy online verification
  // routes on the server for orders that were already started.
}
