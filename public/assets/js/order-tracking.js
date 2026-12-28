(() => {
'use strict';
const form=document.getElementById('tracking-form'), result=document.getElementById('tracking-result'), message=document.getElementById('tracking-message'), submit=form.querySelector('button');
const labels={awaiting_payment:'Awaiting payment',received:'Order placed',confirmed:'Confirmed',processing:'Preparing your order',shipped:'Shipped',delivered:'Delivered',cancelled:'Cancelled'};
const stages=['received','confirmed','processing','shipped','delivered'];
const node=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=String(text);return e;};
const date=value=>{const d=new Date(value||'');return Number.isFinite(d.getTime())?d.toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'}):'';};
const statusText=value=>labels[value]||'Status unavailable';
function row(list,key,value){if(value===undefined||value===null||value==='')return;const div=node('div');div.append(node('dt','',key),node('dd','',value));list.append(div);}
function card(title){const el=node('section','tracking-card');el.append(node('h3','',title));return el;}
function setMessage(text,error=false){message.textContent=text;message.toggleAttribute('data-error',error);}
let lastQuery=null,busy=false;
function render(order){
 const status=order.orderStatus||'',active=stages.indexOf(status),history=Array.isArray(order.statusHistory)?order.statusHistory:[],shipment=order.shipment||{};
 const header=node('div','tracking-status'),intro=node('div');intro.append(node('p','tracking-kicker','LATEST ORDER STATUS'),node('h2','',statusText(status)),node('div','tracking-ref','Order #'+order.id));
 const aside=node('aside'),estimate=shipment.estimatedDelivery&&date(shipment.estimatedDelivery);
 aside.append(node('span','','Estimated delivery'),node('strong','',status==='delivered'?'Delivered':status==='cancelled'?'Order cancelled':estimate||'Not available yet'));header.append(intro,aside);
 const grid=node('div','tracking-results-grid'),journey=card('Delivery journey'),timeline=node('ol','tracking-timeline');
 if(status==='cancelled'||status==='awaiting_payment'||active<0)journey.append(node('p','tracking-note',status==='cancelled'?'This order has been cancelled. Contact customer care for assistance.':status==='awaiting_payment'?'Payment is awaiting confirmation. Do not make another payment unless the store confirms your first attempt failed.':'A progress update is not available yet.'));
 stages.forEach((stage,index)=>{const event=history.filter(h=>h.status===stage).at(-1),isCurrent=index===active,done=active>=0&&index<active;const item=node('li',done?'done':isCurrent?'current':'');if(isCurrent)item.setAttribute('aria-current','step');const dot=node('span','tracking-dot',done?'✓':String(index+1));dot.setAttribute('aria-hidden','true');const text=node('div'),name=node('strong','tracking-step-name',statusText(stage));if(isCurrent)name.append(node('span','tracking-current-label','CURRENT'));text.append(name,node('small','tracking-step-date',date(event?.at||(stage==='received'&&active>=0?order.createdAt:null))|| (done?'Completed':isCurrent?'Latest status':'Pending')));item.append(dot,text);timeline.append(item);});
 if(active>=0)journey.append(timeline);
 const summary=card('Order summary'),items=Array.isArray(order.items)?order.items:[];items.forEach(item=>{const el=node('div','tracking-item');el.append(node('strong','',(item.name||'Product')+' × '+(item.quantity||1)),node('small','',[item.color,item.size].filter(Boolean).join(' · ')));summary.append(el);});if(!items.length)summary.append(node('p','tracking-note','Item details are unavailable.'));
 const details=node('dl','tracking-data');row(details,'Order placed',date(order.createdAt));row(details,'Payment',String(order.paymentStatus||'').replaceAll('_',' '));row(details,'Payment method',order.paymentMethod);row(details,'Courier',shipment.carrier||'Not assigned yet');row(details,'Tracking reference',shipment.trackingNumber);summary.append(details);grid.append(journey,summary);
 const events=node('details','tracking-card tracking-events');events.append(node('summary','','Shipment history'));if(history.length){history.slice().reverse().forEach(event=>{const el=node('div','tracking-event');el.append(node('strong','',statusText(event.status)),node('small','',date(event.at)));events.append(el);});}else events.append(node('p','tracking-note','No additional events recorded yet.'));
 const actions=node('div','tracking-actions'),refresh=node('button','tracking-button tracking-outline','Refresh status ↻');refresh.type='button';refresh.onclick=()=>lookup(lastQuery);actions.append(refresh,node('span','tracking-note','Checked '+date(new Date())+' IST · Based on store updates'));
 result.replaceChildren(header,grid,events,actions);result.hidden=false;
}
async function lookup(query){if(!query||busy)return;busy=true;submit.disabled=true;const refresh=result.querySelector('button');if(refresh)refresh.disabled=true;setMessage('Checking your order securely…');
 try{const response=await fetch('/api/orders/track',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(query),cache:'no-store'});if(!response.ok){if(response.status===429)throw new Error('rate');if(response.status===404||response.status===400)throw new Error('invalid');throw new Error('network');}const data=await response.json();if(!data.order||!data.order.id)throw new Error('network');lastQuery=query;render(data.order);setMessage('');}
 catch(error){setMessage(error.message==='rate'?'Too many attempts. Please try again later.':error.message==='invalid'?'No matching order. Check your order reference, country code and mobile number.':'Unable to retrieve updates right now. Please try again.',true);}
 finally{busy=false;submit.disabled=false;const button=result.querySelector('button');if(button)button.disabled=false;}
}
const country=form.elements.countryCode, customCountry=form.elements.customCountryCode, phone=form.elements.phone;
function syncCountry(){const other=country.value==='other',india=country.value==='+91';customCountry.hidden=!other;customCountry.disabled=!other;customCountry.required=other;phone.pattern=india?'[0-9]{10}':'[0-9]{4,14}';phone.maxLength=india?10:14;phone.placeholder=india?'10-digit mobile number':'National number';}
country.addEventListener('change',syncCountry);syncCountry();
form.addEventListener('submit',event=>{event.preventDefault();lastQuery=null;result.replaceChildren();result.hidden=true;const fields=new FormData(form);lookup({orderId:String(fields.get('orderId')).trim(),countryCode:country.value==='other'?customCountry.value.trim():country.value,phone:String(fields.get('phone')).trim()});});
let ref=new URLSearchParams(location.hash.slice(1)).get('order');
try{ref=ref||sessionStorage.getItem('aerlon_track_ref');sessionStorage.removeItem('aerlon_track_ref');}catch{}
if(ref&&ref.length<=100){form.elements.orderId.value=ref;form.elements.phone.value='';if(location.hash.startsWith('#order='))history.replaceState(null,'',location.pathname+location.search);}
})();