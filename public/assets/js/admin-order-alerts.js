(()=>{
const base='/api/admin/order-alerts';
let recipients=[];
const request=(path,method='GET',body)=>api(base+path,{method,...(body?{body:JSON.stringify(body)}:{})});
const run=async fn=>{try{await fn();await load();}catch(e){toast(e.message,true);}};
function render(){
 const q=$('#alertsSearch').value.toLowerCase().trim();
 $('#alertsRecipients').innerHTML=recipients.filter(r=>r.email.includes(q)).map(r=>'<div class="audititem"><strong>'+esc(r.email)+'</strong> · '+(r.staff_id?'Staff':'Owner')+' · '+(r.verified_at?(r.active?'Active':'Paused'):'Unverified')+'<div class="table-actions">'+(!r.verified_at?'<button class="btn small" data-action="verify">Send code</button><button class="btn small" data-action="confirm">Verify code</button>':'<button class="btn small" data-action="toggle">'+(r.active?'Pause':'Enable')+'</button>')+(r.verified_at?'<button class="btn small" data-action="test">Test</button><button class="btn small" data-action="preferences">Preferences</button>':'')+'<button class="btn small danger" data-action="remove">Remove</button></div></div>').join('')||'<p class="muted">No recipients.</p>';
 const display=recipients.filter(r=>r.email.includes(q));
 [...$('#alertsRecipients').querySelectorAll('.audititem')].forEach((el,i)=>el.dataset.id=display[i].id);
}
async function load(){
 if(!currentUser?.isOwner)return;
 const d=await request('/recipients');
 recipients=d.recipients;
 $('#alertsState').textContent=d.enabled?'Order alerts enabled':'Delivery disabled';
 const select=$('#alertsForm').elements.staffId;
 select.replaceChildren(new Option('Owner',''),...d.staff.map(s=>new Option(s.name+' · '+s.role,s.id)));
 render();
 const logs=await request('/logs');
 $('#alertsLogs').innerHTML=logs.logs.map(l=>'<div class="audititem"><strong>'+esc(l.order_id)+'</strong> · '+esc(l.email)+' · '+esc(l.status)+' · '+Number(l.attempts)+' attempts</div>').join('')||'<p class="muted">No delivery history.</p>';
}
window.loadOrderAlerts=()=>load().catch(e=>toast(e.message,true));
$('#alertsRefresh').onclick=window.loadOrderAlerts;
$('#alertsSearch').oninput=render;
$('#alertsForm').onsubmit=e=>{e.preventDefault();const f=e.currentTarget;run(async()=>{await request('/recipients','POST',{email:f.elements.email.value,staffId:f.elements.staffId.value||null});f.reset();});};
$('#alertsRecipients').onclick=e=>{const b=e.target.closest('[data-action]');if(!b)return;const r=recipients.find(x=>x.id===b.closest('[data-id]').dataset.id);if(!r)return;const path='/recipients/'+encodeURIComponent(r.id);
 run(async()=>{switch(b.dataset.action){case 'verify':await request(path+'/verify','POST',{});toast('Verification email sent');break;case 'confirm':{const code=prompt('Enter the verification code from the email');if(code)await request(path+'/confirm','POST',{code:code.trim()});break;}case 'toggle':await request(path,'PATCH',{active:!r.active});break;case 'test':await request(path+'/test','POST',{});toast('Test email accepted');break;case 'preferences':{const value=prompt('Events (comma separated): new_order, status_confirmed, status_processing, status_shipped, status_delivered, status_cancelled',r.events.join(','));if(value!==null)await request(path+'/preferences','PATCH',{events:value.split(',').map(x=>x.trim()).filter(Boolean)});break;}case 'remove':if(confirm('Remove this recipient from future alerts?'))await request(path,'DELETE');break;}});
};
})();
