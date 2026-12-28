(()=>{
const base='/api/admin/order-alerts';
const events={new_order:'New order',status_confirmed:'Confirmed',status_processing:'Processing',status_shipped:'Shipped',status_delivered:'Delivered',status_cancelled:'Cancelled'};
let recipients=[], team=[], busy=false;
const request=(path,method='GET',body)=>api(base+path,{method,...(body?{body:JSON.stringify(body)}:{})});
const run=async fn=>{if(busy)return;busy=true;const panel=$('#section-orderalerts');panel.setAttribute('aria-busy','true');try{await fn();await load();}catch(e){toast(e.message,true);}finally{busy=false;panel.removeAttribute('aria-busy');}};
const pill=(label,tone='')=>'<span class="alerts-pill '+tone+'">'+esc(label)+'</span>';
function render(){
 const q=$('#alertsSearch').value.toLowerCase().trim();
 const display=recipients.filter(r=>r.email.toLowerCase().includes(q));
 $('#alertsCount').textContent='('+display.length+' of '+recipients.length+')';
 $('#alertsRecipients').innerHTML=display.map(r=>{
  const member=team.find(s=>s.id===r.staff_id);
  const account=r.staff_id?(member?member.name+' · '+member.role:'Staff account unavailable'):'Owner';
  return '<article class="alerts-row" data-id="'+esc(r.id)+'"><div class="alerts-row-top"><div class="alerts-identity"><strong>'+esc(r.email)+'</strong><span class="alerts-meta">'+esc(account)+'</span></div>'+
   (r.verified_at?pill(r.active?'Active':'Paused',r.active?'good':'warn'):pill('Unverified','warn'))+'</div>'+
   '<span class="alerts-meta">Alerts: '+esc((r.events||[]).map(e=>events[e]||e).join(' · ')||'None')+'</span><div class="alerts-actions">'+
   (!r.verified_at?'<button class="btn small" data-action="verify">Send code</button><button class="btn small gold" data-action="confirm">Verify code</button>':'<button class="btn small" data-action="toggle">'+(r.active?'Pause':'Enable')+'</button><button class="btn small" data-action="test">Test email</button><button class="btn small" data-action="preferences">Preferences</button>')+
   '<button class="btn small danger" data-action="remove">Remove</button></div></article>';
 }).join('')||'<p class="alerts-empty">'+(q?'No matching recipients.':'No recipients yet. Add an email above.')+'</p>';
}
async function load(){
 if(!currentUser?.isOwner)return;
 const d=await request('/recipients');
 recipients=d.recipients;team=d.staff;
 const state=$('#alertsState');state.textContent=d.enabled?'● Order alerts enabled':'● Delivery disabled';state.dataset.enabled=String(d.enabled);
 const select=$('#alertsForm').elements.staffId,selected=select.value;
 select.replaceChildren(new Option('Owner',''),...team.map(s=>new Option(s.name+' · '+s.role,s.id)));
 if(team.some(s=>s.id===selected))select.value=selected;
 render();
 try{
 const logs=await request('/logs');
 $('#alertsLogs').innerHTML=logs.logs.map(l=>'<article class="alerts-row"><div class="alerts-row-top"><div class="alerts-identity"><strong>'+esc(l.order_id)+'</strong><span class="alerts-meta">'+esc(l.email)+'</span></div>'+pill(l.status==='sent'?'Sent':pretty(l.status),l.status==='sent'?'good':l.status==='failed'?'bad':'warn')+'</div><span class="alerts-meta">'+esc(events[l.event]||pretty(l.event))+' · '+esc(date(l.created_at))+' · '+Number(l.attempts)+' attempt(s)</span><a class="alerts-link" href="/admin.html?order='+encodeURIComponent(l.order_id)+'">View order →</a></article>').join('')||'<p class="alerts-empty">No delivery history yet.</p>';
 }catch(e){$('#alertsLogs').innerHTML='<p class="alerts-empty">Could not load delivery history. Refresh to retry.</p>';throw e;}
}
function dialog(title,body,read){
 const el=$('#alertsDialog');$('#alertsDialogTitle').textContent=title;$('#alertsDialogBody').innerHTML=body;
 el.returnValue='';return new Promise(resolve=>{el.addEventListener('close',()=>resolve(el.returnValue==='save'?read():null),{once:true});el.showModal();});
}
window.loadOrderAlerts=()=>run(async()=>{});
$('#alertsRefresh').onclick=window.loadOrderAlerts;
$('#alertsSearch').oninput=render;
$('#alertsForm').onsubmit=e=>{e.preventDefault();const f=e.currentTarget;run(async()=>{await request('/recipients','POST',{email:f.elements.email.value,staffId:f.elements.staffId.value||null});f.reset();toast('Recipient added. Verify the email next.');});};
$('#alertsRecipients').onclick=e=>{const b=e.target.closest('[data-action]');if(!b)return;const r=recipients.find(x=>x.id===b.closest('[data-id]').dataset.id);if(!r)return;const path='/recipients/'+encodeURIComponent(r.id);
 run(async()=>{switch(b.dataset.action){
 case 'verify':await request(path+'/verify','POST',{});toast('Verification email sent');break;
 case 'confirm':{const code=await dialog('Verify email','<p class="muted">Enter the 32-character code received by email.</p><label class="alerts-field"><span>Verification code</span><input id="alertsCode" class="field" required minlength="32" maxlength="32" pattern="[a-f0-9]{32}" autocomplete="off" spellcheck="false"></label>',()=>$('#alertsCode').value.trim());if(code)await request(path+'/confirm','POST',{code});break;}
 case 'toggle':await request(path,'PATCH',{active:!r.active});break;
 case 'test':await request(path+'/test','POST',{});toast('Test email accepted');break;
 case 'preferences':{const value=await dialog('Notification preferences',Object.entries(events).map(([key,label])=>'<label class="alerts-choice"><input type="checkbox" name="alertEvent" value="'+key+'" '+((r.events||[]).includes(key)?'checked':'')+'> '+label+'</label>').join(''),()=>[...$('#alertsDialogBody').querySelectorAll('input:checked')].map(x=>x.value));if(value!==null)await request(path+'/preferences','PATCH',{events:value});break;}
 case 'remove':if(confirm('Remove this recipient from future alerts?'))await request(path,'DELETE');break;
 }});
};
})();
