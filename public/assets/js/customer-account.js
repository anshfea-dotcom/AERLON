(() => {
  "use strict";
  const $=id=>document.getElementById(id), q=(s,root=document)=>root.querySelector(s);
  const profileForm=$("ac-profile-form"), addressForm=$("ac-address-form");
  let user=null, avatar="", addressId=null, generation=0, photoRevision=0, photoTask=Promise.resolve();
  const sections=[
    ["profile","Personal profile","Manage your details"],
    ["orders","My orders","Tracking and invoices"],
    ["addresses","Address book","Saved delivery addresses"],
    ["wishlist","Wishlist","Your favourite styles"],
    ["returns","Returns & refunds","Policy and assistance"],
    ["security","Login & security","Secure account access"],
    ["notifications","Notifications","Email preferences"],
    ["appearance","Appearance","Light or dark theme"],
    ["privacy","Privacy & support","Customer care"]
  ];
  // Local, decorative line icons. Paths are static and never derived from user data.
  const iconPaths={
    profile:"M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
    orders:"M12 22 3 17V7l9-5 9 5v10l-9 5ZM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5",
    addresses:"M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
    wishlist:"M20.8 5.7a5.4 5.4 0 0 0-7.6 0L12 6.9l-1.2-1.2a5.4 5.4 0 0 0-7.6 7.6L12 22l8.8-8.7a5.4 5.4 0 0 0 0-7.6Z",
    returns:"M20 10a8 8 0 0 0-14-5L3 8 M3 3v5h5 M4 14a8 8 0 0 0 14 5l3-3 M21 21v-5h-5",
    security:"M12 22s8-3.5 8-10V5l-8-3-8 3v7c0 6.5 8 10 8 10ZM9 12l2 2 4-4",
    notifications:"M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21a2 2 0 0 0 4 0",
    appearance:"M12.8 3.2a8.5 8.5 0 1 0 8 10.2 7.1 7.1 0 0 1-8-10.2ZM18 2v4M16 4h4M21 8v2M20 9h2",
    privacy:"M3 13v-1a9 9 0 0 1 18 0v1M3 13v4a2 2 0 0 0 2 2h2v-7H5a2 2 0 0 0-2 1ZM21 13v4a2 2 0 0 1-2 2h-2v-7h2a2 2 0 0 1 2 1ZM21 17v1a4 4 0 0 1-4 4h-4",
    arrow:"M7 17 17 7M7 7h10v10"
  };
  function outlineIcon(key,cls){
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    for(const [k,v] of Object.entries({viewBox:"0 0 24 24",fill:"none",stroke:"currentColor","stroke-width":"1.7","stroke-linecap":"round","stroke-linejoin":"round","aria-hidden":"true",focusable:"false",class:cls}))svg.setAttribute(k,v);
    const path=document.createElementNS("http://www.w3.org/2000/svg","path");path.setAttribute("d",iconPaths[key]);svg.append(path);return svg;
  }
  function node(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;}
  function notice(id,text,error=false){const n=$(id);n.textContent=text;n.dataset.error=String(error);}
  function signedOut(){generation++;user=null;$("ac-content").hidden=true;$("ac-guest").hidden=false;notice("ac-status","");try{localStorage.removeItem("aerlon_session_v1")}catch{}}
  async function api(path,method="GET",body){
    const res=await fetch(path,{method,credentials:"same-origin",cache:"no-store",headers:{Accept:"application/json",...(body===undefined?{}:{"Content-Type":"application/json"})},...(body===undefined?{}:{body:JSON.stringify(body)})});
    if(res.status===401){signedOut();throw Error("Your session has expired. Please sign in again.");}
    const data=await res.json().catch(()=>({}));
    if(!res.ok)throw Error(data.error||"Unable to complete your request. Please try again.");
    return data;
  }
  function button(text,action){const b=node("button",text,"ac-button");b.type="button";b.addEventListener("click",action);return b;}
  function link(text,url,cls="ac-button"){const a=node("a",text,cls);a.href=url;return a;}
  function deviceTheme(){try{return JSON.parse(localStorage.getItem("aerlon_theme_v1"))==="dark"?"dark":"light"}catch{return "light"}}
  function saveUser(next){user=next;user.theme=user.theme||deviceTheme();avatar=user.avatar||"";$("ac-name").textContent=user.name;$("ac-email").textContent=user.email;drawAvatar();for(const key of ["name","size","email","phone"])profileForm.elements[key].value=user[key]||"";$("ac-notifications-form").elements.marketing.checked=!!user.marketing;$("ac-theme-form").elements.theme.value=user.theme||"light";try{localStorage.setItem("aerlon_session_v1",JSON.stringify({id:user.id,name:user.name,email:user.email,phone:user.phone,createdAt:user.createdAt}))}catch{}}
  function drawAvatar(){const el=$("ac-avatar");el.replaceChildren();if(avatar.startsWith("data:image/jpeg;base64,")){const img=node("img");img.alt="";img.src=avatar;el.append(img)}else el.textContent=(user?.name||"A").trim().split(/\s+/).slice(0,2).map(s=>s[0]?.toUpperCase()).join("");}
  function applyTheme(theme){const resolved=theme==="system"?(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):theme;document.documentElement.dataset.aerlonTheme=resolved;try{localStorage.setItem("aerlon_theme_v1",JSON.stringify(resolved))}catch{}}
  function formatDate(s){const d=new Date(s);return Number.isNaN(d.getTime())?"":d.toLocaleDateString("en-IN",{day:"numeric",month:"short",year:"numeric"});}
  const stages={
    awaiting_payment:"Awaiting payment",received:"Order received",confirmed:"Order confirmed",
    processing:"Being prepared",shipped:"Shipped",delivered:"Delivered",cancelled:"Cancelled"
  };
  function orderList(orders,root,returns){
    root.replaceChildren();
    const visible=returns?orders.filter(o=>o.refundStatus||/return|refund/i.test(o.orderStatus||"")||o.items?.some(i=>i.returnedQuantity>0)):orders;
    if(!visible.length){
      root.append(node("p",returns?"No return or refund activity found.":"You have no orders associated with this account yet."));
      return;
    }
    for(const order of visible){
      const card=node("article",undefined,"ac-item"),status=order.orderStatus;
      const payment=order.paymentStatus==="paid"?"Paid":order.paymentMethod==="COD"&&["received","confirmed","processing","shipped"].includes(status)?"Cash on delivery":"";
      const amount=Number.isFinite(Number(order.total))?Number(order.total).toLocaleString("en-IN",{style:"currency",currency:"INR"}):"";
      card.append(node("h3",order.id),node("p",[formatDate(order.createdAt),amount,payment,order.refundStatus?("Refund: "+order.refundStatus):""].filter(Boolean).join(" · ")));
      card.append(node("strong",stages[status]||"Check order status"));
      if(order.history?.length){
        const history=node("details");
        history.append(node("summary","Order updates"));
        const timeline=node("ol");
        for(const step of order.history){
          const when=new Date(step.at);
          if(!Number.isFinite(when.getTime())||!stages[step.status])continue;
          timeline.append(node("li",stages[step.status]+" · "+when.toLocaleString("en-IN",{day:"numeric",month:"short",year:"numeric",hour:"numeric",minute:"2-digit",timeZone:"Asia/Kolkata"})+" IST"));
        }
        history.append(timeline);card.append(history);
      }
      for(const line of order.items||[]){
        const received=Number(line.quantity||1)-Number(line.cancelledQuantity||0);
        const info=[line.name,line.color,line.size,"Qty "+(line.quantity||1),line.cancelledQuantity>0?line.cancelledQuantity+" cancelled":"",line.returnedQuantity>0?line.returnedQuantity+" returned":""];
        card.append(node("p",info.filter(Boolean).join(" · ")));
        if(returns||status!=="delivered"||received<=0||!line.productId)continue;
        const url="/?product="+encodeURIComponent(line.productId);
        const shortcuts=node("div",undefined,"ac-actions");
        shortcuts.append(link("Buy again",url+"&intent=buy-again"),link("Write a review",url+"&intent=review"));
        card.append(shortcuts);
      }
      const actions=node("div",undefined,"ac-actions");
      actions.append(link("Track order","/track-order.html#order="+encodeURIComponent(order.id)));
      if(order.invoice)actions.append(link("Download invoice","/api/customer/orders/"+encodeURIComponent(order.id)+"/invoice"));
      card.append(actions);root.append(card);
    }
  }
  let latestRead=0;
  async function loadOrders(returns,quiet=false){
    const root=$(returns?"ac-returns":"ac-orders"),g=generation,read=++latestRead;
    if(!quiet)root.textContent="Loading orders…";
    try{
      const r=await api("/api/customer/orders");
      if(g!==generation||read!==latestRead)return;
      if(!Array.isArray(r.orders))throw Error("Orders are unavailable. Please refresh.");
      if(quiet&&root.contains(document.activeElement))return;
      const expanded=new Set([...root.querySelectorAll("details[open]")].map(el=>el.closest("article").querySelector("h3").textContent));
      orderList(r.orders,root,returns);
      for(const entry of root.querySelectorAll("details"))entry.open=expanded.has(entry.closest("article").querySelector("h3").textContent);
      if(!returns)$("ac-order-status").textContent="Updated "+new Date().toLocaleTimeString("en-IN",{hour:"numeric",minute:"2-digit"});
    }catch(e){
      if(g!==generation||read!==latestRead)return;
      if(!quiet)root.textContent=e.message;
      if(!returns)$("ac-order-status").textContent="Could not refresh. Please try again.";
    }
  }
  $("ac-refresh-orders").onclick=()=>loadOrders(false);
  document.addEventListener("visibilitychange",()=>{
    if(user&&!document.hidden&&!$("ac-orders").closest("[data-section]").hidden)loadOrders(false,true);
  });
  function editAddress(a){addressId=a?.id||null;addressForm.reset();for(const key of ["name","phone","email","postalCode","city","state","house","address","landmark","addressType"])addressForm.elements[key].value=a?.[key]||(key==="addressType"?"Home":["name","phone","email"].includes(key)?user[key]:"");$("ac-address-title").textContent=a?"Edit address":"New address";addressForm.hidden=false;notice("ac-address-status","");addressForm.elements.name.focus();}
  async function loadAddresses(){const root=$("ac-addresses"),g=generation;root.textContent="Loading addresses…";try{const r=await api("/api/customer/addresses");if(g!==generation)return;root.replaceChildren();if(!r.addresses.length)root.append(node("p","No saved addresses yet."));for(const a of r.addresses){const item=node("article",undefined,"ac-item");item.append(node("h3",a.addressType+" · "+a.name));if(a.isDefault)item.append(node("span","Default","ac-tag"));item.append(node("p",[a.house,a.address,a.city,a.state,a.postalCode].filter(Boolean).join(", ")),node("p",a.phone));const actions=node("div",undefined,"ac-actions");actions.append(button("Edit",()=>editAddress(a)));if(!a.isDefault)actions.append(button("Set default",async()=>{try{await api("/api/customer/addresses/"+encodeURIComponent(a.id)+"/default","PATCH",{});await loadAddresses()}catch(e){notice("ac-status",e.message,true)}}));actions.append(button("Delete",async()=>{if(!confirm("Delete this saved address?"))return;try{await api("/api/customer/addresses/"+encodeURIComponent(a.id),"DELETE");if(addressId===a.id)addressForm.hidden=true;await loadAddresses()}catch(e){notice("ac-status",e.message,true)}}));item.append(actions);root.append(item);}}catch(e){if(g===generation)root.textContent=e.message;}}
  function go(section,write=true){if(!["overview",...sections.map(s=>s[0]).filter(s=>s!=="wishlist")].includes(section))section="overview";for(const el of document.querySelectorAll("[data-section]"))el.hidden=el.dataset.section!==section;for(const el of document.querySelectorAll(".ac-nav [data-go]")){if(el.dataset.go===section)el.setAttribute("aria-current","page");else el.removeAttribute("aria-current")}if(write)history.replaceState(null,"","#"+section);if(section==="orders"||section==="returns")loadOrders(section==="returns");if(section==="addresses")loadAddresses();}
  for(const [key,title,desc] of sections){const el=key==="wishlist"?link("","/wishlist.html","ac-card"):button("",()=>go(key));el.className="ac-card";el.append(outlineIcon(key,"ac-card-icon"),node("strong",title),node("small",desc),outlineIcon("arrow","ac-card-arrow"));$("ac-grid").append(el)}
  document.querySelectorAll("[data-go]").forEach(b=>b.addEventListener("click",()=>go(b.dataset.go)));
  window.addEventListener("hashchange",()=>{if(user)go(location.hash.slice(1),false)});
  $("ac-new-address").onclick=()=>editAddress(null);$("ac-cancel-address").onclick=()=>{addressForm.hidden=true};
  async function submit(form,status,work){const btn=q('button[type="submit"],button:not([type])',form);if(btn)btn.disabled=true;notice(status,"Saving…");try{await work();notice(status,"Changes saved.")}catch(e){notice(status,e.message,true)}finally{if(btn)btn.disabled=false}}
  profileForm.elements.photo.addEventListener("change",()=>{const f=profileForm.elements.photo.files[0];if(!f)return;const revision=++photoRevision;photoTask=(async()=>{if(f.size>8*1024*1024||!["image/jpeg","image/png","image/webp"].includes(f.type))throw Error("Choose a JPEG, PNG or WebP below 8 MB.");const url=URL.createObjectURL(f);try{const img=new Image();img.src=url;await img.decode();const canvas=document.createElement("canvas");canvas.width=canvas.height=128;const side=Math.min(img.width,img.height);canvas.getContext("2d").drawImage(img,(img.width-side)/2,(img.height-side)/2,side,side,0,0,128,128);if(revision!==photoRevision)return;avatar=canvas.toDataURL("image/jpeg",.8);drawAvatar();notice("ac-profile-status","Photo ready. Save changes to update.")}finally{URL.revokeObjectURL(url)}})();photoTask.catch(e=>notice("ac-profile-status",e.message,true))});
  $("ac-remove-photo").onclick=()=>{photoRevision++;avatar="";photoTask=Promise.resolve();profileForm.elements.photo.value="";drawAvatar();notice("ac-profile-status","Save changes to remove your photo.")};
  profileForm.onsubmit=e=>{e.preventDefault();submit(profileForm,"ac-profile-status",async()=>{await photoTask;const r=await api("/api/customer/profile","PATCH",{name:profileForm.elements.name.value.trim(),size:profileForm.elements.size.value,avatar});saveUser(r.user);profileForm.elements.photo.value="";});};
  addressForm.onsubmit=e=>{e.preventDefault();submit(addressForm,"ac-address-status",async()=>{const data=Object.fromEntries(new FormData(addressForm));if(addressId)data.id=addressId;await api("/api/customer/addresses","POST",data);addressForm.hidden=true;await loadAddresses();});};
  const notificationForm=$("ac-notifications-form");notificationForm.onsubmit=e=>{e.preventDefault();submit(notificationForm,"ac-notifications-status",async()=>{const r=await api("/api/customer/notifications","PATCH",{marketing:notificationForm.elements.marketing.checked});user.marketing=r.marketing;});};
  const themeForm=$("ac-theme-form");themeForm.onsubmit=e=>{e.preventDefault();submit(themeForm,"ac-theme-status",async()=>{const r=await api("/api/customer/profile","PATCH",{theme:themeForm.elements.theme.value});user.theme=r.user.theme;applyTheme(user.theme);});};
  $("ac-logout").onclick=async()=>{if(!confirm("Sign out of your AERLON account?"))return;try{await api("/api/auth/logout","POST",{});signedOut();location.assign("/")}catch(e){notice("ac-status",e.message,true)}};
  async function start(){try{const r=await api("/api/customer/profile");saveUser(r.user);applyTheme(user.theme);$("ac-content").hidden=false;notice("ac-status","");go(location.hash.slice(1)||"overview",false)}catch(e){if($("ac-guest").hidden)notice("ac-status",e.message,true)}}
  window.addEventListener("pageshow",e=>{if(e.persisted)location.reload()});
  start();
})();
