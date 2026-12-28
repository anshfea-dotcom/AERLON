const $=s=>document.querySelector(s);const $$=s=>[...document.querySelectorAll(s)];let currentUser=null,allOrders=[],products=[],staff=[],showArchivedOrders=false;let toastTimer;
const money=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:0,maximumFractionDigits:2}).format(Number(n)||0);const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));const pretty=s=>String(s||'').replaceAll('_',' ');const date=s=>s?new Date(s).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}):'—';
let sessionTimer;
let sessionDeadline = 0;
let loginAttempt = 0;
const workspaceReady = document.readyState === 'loading'
  ? new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }))
  : Promise.resolve();
const dashboardReads = new Set(['/api/admin/orders', '/api/admin/analytics', '/api/admin/products']);
const pendingReads = new Map();

function lockAdmin() {
  if (!currentUser) return;
  loginAttempt++;
  pendingReads.clear();
  currentUser = null;
  clearTimeout(sessionTimer);
  document.documentElement.style.visibility = 'hidden';
  location.reload();
}

async function checkDeadline() {
  if (!currentUser) return;
  if (Date.now() >= sessionDeadline) return lockAdmin();
  try {
    await api('/api/admin/me');
  } catch {
    // A temporary network error is not evidence of session expiry.
    if (Date.now() >= sessionDeadline) lockAdmin();
    else if (currentUser) toast('Could not verify session. Check your connection.', true);
  }
}

async function api(url, opts = {}) {
  // Share only simultaneous reads. Refreshes after a write must see fresh data.
  const read = !opts.method || opts.method === 'GET';
  if (!read && url !== '/api/admin/session/activity') pendingReads.clear();
  if (!read || !dashboardReads.has(url) || Object.keys(opts).length) return requestAdmin(url, opts);
  if (pendingReads.has(url)) return pendingReads.get(url);
  const pending = requestAdmin(url, opts);
  pendingReads.set(url, pending);
  try {
    return await pending;
  } finally {
    if (pendingReads.get(url) === pending) pendingReads.delete(url);
  }
}

async function requestAdmin(url, opts) {
  const attempt = loginAttempt;
  const started = Date.now();
  const timedRead = !opts.method && !opts.signal && (dashboardReads.has(url) || url === '/api/admin/me' || /^\/api\/admin\/orders\/[^/]+\/photos$/.test(url));
  const controller = timedRead ? new AbortController() : null;
  const timer = controller && setTimeout(() => controller.abort(), 20000);
  try {
    const r = await fetch(url, {
      credentials: 'same-origin', ...opts, signal: controller?.signal || opts.signal,
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) }
    });
    const d = r.status === 204 ? {} : await r.json().catch(() => null);
    // A slow pre-login session probe must never log out the newly signed-in user.
    if (attempt !== loginAttempt) throw Error('Session changed.');
    if (r.status === 401 && currentUser) lockAdmin();
    if (!r.ok) throw Object.assign(Error(d?.error || `Request failed (${r.status})`), {
      status:r.status,
      reason:r.status===403&&d?.reason==='admin_challenge_expired'?'admin_challenge_expired':undefined
    });
    if (!d && timedRead) throw Error('Could not load store data. Please retry.');
    const remaining = Number(r.headers.get('X-Session-Remaining-Ms') ??
      (url === '/api/admin/me' && d?.authenticated ? d.sessionRemainingMs : 0));
    if (Number.isFinite(remaining) && remaining > 0) {
      const deadline = started + remaining;
      sessionDeadline = Math.max(sessionDeadline, deadline);
      clearTimeout(sessionTimer);
      sessionTimer = setTimeout(lockAdmin, Math.max(0, sessionDeadline - Date.now()));
    }
    return d || {};
  } catch (error) {
    if (controller?.signal.aborted) throw Error('The request timed out. Please retry.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// Refresh idle time only for genuine workspace interaction, never a background poll.
let lastSessionActivityPing = 0;
function markAdminActivity() {
  if (!currentUser || document.hidden || Date.now() >= sessionDeadline) return;
  const now = Date.now();
  if (now - lastSessionActivityPing < 120_000) return;
  lastSessionActivityPing = now;
  api('/api/admin/session/activity', { method: 'POST', body: '{}' }).catch(() => {
    // Protected routes and the local deadline continue to enforce expiration.
  });
}
for (const event of ['pointerdown', 'keydown', 'input']) {
  document.addEventListener(event, markAdminActivity, { passive: true });
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) checkDeadline();
});
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
function toast(msg,bad=false){const el=$('#toast');el.textContent=msg;el.style.background=bad?'var(--bad)':'var(--text)';el.style.color=bad?'#fff':'var(--bg)';el.classList.remove('hidden');clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.add('hidden'),3200)}
function has(p){return currentUser?.permissions?.includes(p)}
function showApp(user){
  if (!user?.authenticated || Date.now() >= sessionDeadline) throw Error('Could not verify your session. Please sign in again.');
  currentUser = user;
  $('#sessionRestore').classList.add('hidden');
  for (const [name, permission] of [['orders','orders.view'], ['products','products.view'], ['inventory','products.view']]) {
    const allowed = has(permission);
    $('#nav button[data-section="'+name+'"]').classList.toggle('hidden', !allowed);
    $$('#section-overview [data-goto="'+name+'"]').forEach(button => button.hidden = !allowed);
  }
  $('#orderAlertsNav').classList.toggle('hidden',!user.isOwner);queueMicrotask(admin20SyncPermissions);$('#loginScreen').classList.add('hidden');$('#app').classList.remove('hidden');$('#sideName').textContent=user.displayName||user.username;$('#sideRole').textContent=user.role;$('#avatar').textContent=(user.displayName||user.username||'AE').slice(0,2).toUpperCase();$('#staffNav').classList.toggle('hidden',!user.isOwner);$('#addStaff').hidden=!user.isOwner;$('#invoicesNav').classList.toggle('hidden',!has('invoices.issue'));$('#posNav').classList.toggle('hidden',!user.isOwner);$('#paymentsNav').classList.toggle('hidden',!user.isOwner);$('#shippingNav').classList.toggle('hidden',!has('orders.update'));$('#warehousesNav').classList.toggle('hidden',!user.isOwner);$('#reportsNav').classList.toggle('hidden',!has('analytics.view'));$('#categoriesNav').classList.toggle('hidden',!has('products.view'));$('#brandsNav').classList.toggle('hidden',!has('products.view'));$('#backupsNav').classList.toggle('hidden',!user.isOwner);$('#giftcardsNav').classList.toggle('hidden',!user.isOwner);$('#affiliatesNav').classList.toggle('hidden',!user.isOwner);$('#automationsNav').classList.toggle('hidden',!user.isOwner);$('#seoNav').classList.toggle('hidden',!user.isOwner);$('#walletNav').classList.toggle('hidden',!user.isOwner);document.querySelectorAll('[data-requires]').forEach(el=>{el.hidden=el.dataset.requires==='owner'?!user.isOwner:!has(el.dataset.requires)});$('#offersNav').classList.toggle('hidden',!user.isOwner);$('#imagesNav').classList.toggle('hidden',!user.isOwner);$('#settingsNav').classList.toggle('hidden',!user.isOwner);$('#footerNav').classList.toggle('hidden',!user.isOwner);$('#bannersNav').classList.toggle('hidden',!user.isOwner);$('#customersNav').classList.toggle('hidden',!has('customers.view'));$('#activityNav').classList.toggle('hidden',!has('audit.view'));$('#addProductTop').classList.toggle('hidden',!has('products.manage'));$('#imageStudioNav').classList.toggle('hidden',!has('products.manage'));$('#inventoryNav').classList.toggle('hidden',!has('products.view'));$('#addInventory').classList.toggle('hidden',!has('products.manage'));$('#toggleArchivedOrders').classList.toggle('hidden',!user.isOwner);navigate('overview');
  // Resolve an order link once, before the user can choose another section.
  const id = new URLSearchParams(location.search).get('order');
  if (id && has('orders.view')) {
    $('#orderSearch').value = id;
    navigate('orders');
  }
  refreshAll(false);
}
const pageInfo={orderalerts:['TEAM MANAGEMENT','Order Email Alerts','Manage verified recipients and delivery history.'],imagestudio:['CATALOGUE','Image Studio','Align product photos for a consistent storefront.'],images:['STOREFRONT','Homepage images','Manage slideshow images and editable Shop by Collection cards.'],overview:['STORE OVERVIEW','Store overview','Orders, revenue and fulfilment at a glance.'],orders:['ORDER MANAGEMENT','Orders','Manage fulfilment, payments and cancellations.'],customers:['CUSTOMER MANAGEMENT','Customers','Owner-only customer profiles and order history.'],products:['CATALOGUE','Products','Manage product details, stock and availability.'],inventory:['INVENTORY CONTROL','Inventory & Stock','Track quantities by product, colour and size.'],banners:['STOREFRONT MARKETING','Sales Banners','Manage promotional banners shown on your storefront.'],staff:['TEAM ACCESS','Team access','Control who can access your store operations.'],activity:['SECURITY','Activity log','Review recent changes and admin actions.'],offers:['OWNER CONTROLS','Offers & codes','Create and manage checkout discounts.'],settings:['STOREFRONT','Store Header','Customize the live storefront announcement and brand identity.'],footer:['STOREFRONT','Footer Management','Manage footer links, social profiles, newsletter and brand details.'],invoices:['FINANCE','Invoices & Billing','Issue invoices and download PDFs.'],reports:['MANAGEMENT','Reports & Analytics','Monitor store performance.'],pos:['COMMERCE','Point of Sale','Create a verified walk-in cash sale.'],payments:['FINANCE','Payments','Review settled and outstanding payments.'],shipping:['COMMERCE','Shipping & Delivery','Track fulfilment and shipping references.'],warehouses:['OPERATIONS','Warehouses','Manage physical locations and stock assignments.'],categories:['CATALOGUE','Categories','Manage product categories.'],brands:['CATALOGUE','Brands','Manage product brands.'],backups:['MANAGEMENT','Backups & Audit Logs','Download a secure data export and review activity.'],giftcards:['MARKETING','Gift Cards','Manually manage gift cards and offline redemptions.'],affiliates:['MARKETING','Affiliates','Partner links, visits, paid commissions.'],automations:['MANAGEMENT','Automations','Internal alerts and automation rules.'],seo:['STOREFRONT','SEO Settings','Homepage search and social metadata.'],wallet:['MANAGEMENT','Wallet & Rewards','Coming Soon.']};function navigate(name){
  if (!currentUser || !pageInfo[name] || !$('#section-'+name)) return;
  if ((name==='orders' && !has('orders.view')) || (name==='products' && !has('products.view'))) return;
  if(name==='orderalerts'&&!currentUser?.isOwner)return;if((name==='imagestudio'&&!has('products.manage'))||(name==='images'&&!currentUser?.isOwner)||(name==='footer'&&!currentUser?.isOwner)||(name==='settings'&&!currentUser?.isOwner)||(name==='banners'&&!currentUser?.isOwner)||(name==='staff'&&!currentUser?.isOwner)||(name==='offers'&&!currentUser?.isOwner)||(name==='customers'&&!has('customers.view'))||(name==='activity'&&!has('audit.view'))||(name==='inventory'&&!has('products.view'))||(name==='invoices'&&!has('invoices.issue'))||(name==='reports'&&!has('analytics.view'))||(name==='pos'&&!currentUser?.isOwner)||(name==='payments'&&!currentUser?.isOwner)||(name==='shipping'&&!has('orders.update'))||(name==='warehouses'&&!currentUser?.isOwner)||(['categories','brands'].includes(name)&&!has('products.view'))||(name==='backups'&&!currentUser?.isOwner)||(['giftcards','affiliates','automations','seo','wallet'].includes(name)&&!currentUser?.isOwner))return;document.querySelector('#workspaceMenu').setAttribute('aria-expanded','false');$$('.section').forEach(e=>e.classList.toggle('active',e.id==='section-'+name));document.querySelectorAll('#nav button').forEach(e=>e.classList.toggle('active',e.dataset.section===name));document.querySelectorAll('#admin20Bottom button').forEach(e=>e.classList.toggle('active',e.dataset.goto===name));$('#pageEyebrow').textContent=pageInfo[name][0];$('#pageTitle').textContent=pageInfo[name][1];$('#pageSubtitle').textContent=pageInfo[name][2];$('#addProductTop').classList.toggle('hidden',name!=='products'||!has('products.manage'));
  window.scrollTo({top:0,behavior:'instant'});
  if (name === 'orders') {
    if (ordersFailed) loadOrders();
    else if (ordersReady) renderOrders();
  }
  if (name === 'overview') {
    if (ordersFailed) loadOrders();
    if (productsFailed) loadProducts();
  }
  if (name === 'products') {
    if (productsReady) renderProducts();
    loadProducts();
  }
  updateLoadNotice();
  if(name==='images')window.loadAerlonCollectionsEditor?.();if(name==='inventory')loadInventory();if(name==='banners')loadBanners();if(name==='customers')loadCustomers();if(name==='staff')loadStaff();if(name==='orderalerts')window.loadOrderAlerts?.();if(name==='offers')loadOffers();if(name==='activity')loadAudit();if(name==='settings')loadHeaderSettings();if(name==='footer'){loadFooterSettings();loadFooterSubscribers();loadNewsletterDeliveries()}if(window.loadAerlonV3Section)window.loadAerlonV3Section(name)}
$('#workspaceMenu').onclick=e=>e.currentTarget.setAttribute('aria-expanded',String(e.currentTarget.getAttribute('aria-expanded')!=='true'));
$('#nav').addEventListener('click',e=>{const b=e.target.closest('button[data-section]');if(b)navigate(b.dataset.section)});document.querySelectorAll('[data-goto]').forEach(b=>b.addEventListener('click',()=>navigate(b.dataset.goto)));
function admin20SyncPermissions(){document.querySelectorAll('.admin20-quick [data-goto],#admin20Bottom [data-goto]').forEach(b=>{const section=b.dataset.goto,original=document.querySelector('#nav button[data-section="'+section+'"]');b.hidden=!original||original.classList.contains('hidden')||((section==='products'||section==='inventory')&&!has('products.view'))||((section==='orders')&&!has('orders.view'));});}

const loginButton = $('#loginButton');
loginButton.disabled = false;
$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (currentUser || loginButton.disabled) return;
  loginAttempt++;
  clearTimeout(sessionTimer);
  sessionDeadline = 0;
  const label = loginButton.textContent;
  loginButton.disabled = true;
  loginButton.textContent = 'Signing in…';
  $('#loginError').textContent = '';
  try {
    const credentials=JSON.stringify({username:$('#username').value,password:$('#password').value});
    // Reissue once only when the server confirms credential verification never
    // ran. Bad passwords, rate limits, and network failures are not retried.
    for(let attempt=0;attempt<2;attempt++){
      try{
        const {token}=await api('/api/admin/login-challenge',{method:'POST',cache:'no-store',headers:{'X-Admin-Login':'1'}});
        if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))throw Object.assign(Error('Could not prepare sign-in.'),{reason:'admin_challenge_expired'});
        await api('/api/admin/login',{method:'POST',cache:'no-store',headers:{'X-Admin-Login-Token':token},body:credentials});
        break;
      }catch(err){
        if(err.reason!=='admin_challenge_expired')throw err;
        if(attempt===1)throw Error('Could not establish a secure session. Allow cookies for aerlon.in, open the admin page directly, and try again.');
        loginButton.textContent='Refreshing sign-in…';
      }
    }
    $('#password').value = '';
    const me = await api('/api/admin/me');
    await workspaceReady;
    showApp(me);
  } catch (err) {
    $('#loginError').textContent = err.message;
  } finally {
    loginButton.disabled = false;
    loginButton.textContent = label;
  }
});
$('#logout').addEventListener('click', async () => {
  try {
    await api('/api/admin/logout', { method: 'POST', body: '{}' });
    lockAdmin();
  } catch (error) {
    toast(error.message, true);
  }
});
$('#refresh').addEventListener('click',()=>refreshAll());$('#refreshCustomers').addEventListener('click',()=>loadCustomers());$('#customerSearch').addEventListener('input',queueCustomerSearch);$('#addProductTop').addEventListener('click',()=>productModal());$('#addInventory').addEventListener('click',async()=>{if(!products.length)await loadProducts();inventoryModal()});$('#bulkInventory').addEventListener('click',async()=>{if(!products.length)await loadProducts();bulkInventoryModal()});$('#addBanner').addEventListener('click',()=>bannerModal());$('#inventorySearch').addEventListener('input',renderInventory);$('#inventoryStockFilter').addEventListener('change',renderInventory);$('#addStaff').addEventListener('click',()=>staffModal());$('#addOffer').addEventListener('click',()=>offerModal());$('#orderSearch').addEventListener('input',renderOrders);$('#orderFilter').addEventListener('change',renderOrders);
const storedTheme=(()=>{try{return localStorage.getItem('mc-admin-theme')}catch{return null}})()||'dark';document.documentElement.dataset.theme=storedTheme;function themeButton(){const dark=document.documentElement.dataset.theme==='dark';$('#themeToggle span').textContent=dark?'Light mode':'Dark mode'}themeButton();$('#themeToggle').addEventListener('click',()=>{const next=document.documentElement.dataset.theme==='dark'?'light':'dark';document.documentElement.dataset.theme=next;try{localStorage.setItem('mc-admin-theme',next)}catch{}themeButton();if(allOrders.length)renderOverview()});
let ordersReady = false, productsReady = false;
let ordersFailed = false, productsFailed = false;
let ordersLoad = 0, productsLoad = 0;

function updateLoadNotice() {
  const section = $('.section.active')?.id;
  const failed = [];
  if (ordersFailed && ['section-orders','section-overview'].includes(section)) failed.push('orders');
  if (productsFailed && ['section-products','section-overview'].includes(section)) failed.push('products');
  $('#adminLoadNotice').classList.toggle('hidden', !failed.length);
  $('#adminLoadMessage').textContent = failed.length ? 'Could not load ' + failed.join(' and ') + '. ' : '';
}

function setOrdersState(message = '', detail = '') {
  const status = $('#ordersLoadState');
  status.classList.toggle('hidden', !message);
  $('#ordersTableWrap').classList.toggle('hidden', !!message);
  status.querySelector('strong').textContent=message;
  status.querySelector('p').textContent=detail;
  if(message)$('#section-orders').classList.remove('order-photo-view');
}
function showOrderMessage(message) {
  setOrdersState(message,message==='Loading orders…'?'Retrieving your latest order details.':'');
  for (const id of ['#statOrders', '#statRevenue', '#statCustomers']) $(id).textContent = '—';
  $('#chart').textContent = $('#orderHealth').textContent = message;
  for (const [id, columns] of [['#recentOrders', 5], ['#ordersBody', 7]]) {
    $(id).innerHTML = '<tr><td class="empty" colspan="' + columns + '">' + esc(message) + '</td></tr>';
  }
  $('#orderCount').textContent = '';
}

async function loadOrders() {
  if (!has('orders.view')) return showOrderMessage('Order data is not available for this role.');
  const load = ++ordersLoad;
  ordersFailed = false;
  updateLoadNotice();
  if (!ordersReady) showOrderMessage('Loading orders…');
  try {
    const d = await api('/api/admin/orders' + (showArchivedOrders ? '?includeArchived=true' : ''));
    if (load !== ordersLoad || !currentUser) return;
    if (!Array.isArray(d.orders) || d.orders.some(order => !order || !order.id)) throw Error('Invalid orders response.');
    allOrders = d.orders;
    ordersReady = true;
    renderOverview();
    // Build the full interactive table only when it is on screen.
    if ($('#section-orders').classList.contains('active')) renderOrders();
  } catch (error) {
    if (load !== ordersLoad || !currentUser) return;
    ordersReady = false;
    ordersFailed = true;
    showOrderMessage('Order data unavailable.');
    updateLoadNotice();
  }
}

async function refreshAll(refreshAlerts = true) {
  // One failed service should not block the rest of the workspace.
  await Promise.all([
    loadOrders(),
    has('products.view') && loadProducts(),
    refreshAlerts && window.refreshAerlonV3?.()
  ]);
}
$('#adminRetry').addEventListener('click', () => refreshAll());
function badge(status){const s=String(status||'').toLowerCase();const cls=['paid','delivered','confirmed'].includes(s)?'good':['cancelled','failed'].includes(s)?'bad':['received','processing','shipped','pending','created','awaiting_payment'].includes(s)?'warn':'';return `<span class="pill ${cls}">${esc(pretty(s||'unknown'))}</span>`}
function renderOverview(){if(!ordersReady)return;const custom=window.adminDateRange;const selectedDays=Number($('#adminPeriod')?.value)||30;const cutoff=custom?new Date(custom.from+'T00:00:00'):new Date();if(!custom)cutoff.setDate(cutoff.getDate()-selectedDays);const endCutoff=custom?new Date(custom.to+'T23:59:59.999'):null;const activeOrders=allOrders.filter(o=>!o.archivedAt&&new Date(o.createdAt||0)>=cutoff&&(!endCutoff||new Date(o.createdAt||0)<=endCutoff));const paid=activeOrders.filter(o=>o.paymentStatus==='paid');const pending=activeOrders.filter(o=>!['cancelled','delivered'].includes(o.orderStatus));const cancelled=activeOrders.filter(o=>o.orderStatus==='cancelled');$('#statOrders').textContent=activeOrders.length;$('#statRevenue').textContent=money(paid.reduce((s,o)=>s+Number(o.total||0),0));$('#statCustomers').textContent=new Set(activeOrders.map(o=>String(o.customer?.email||o.customer?.phone||'').toLowerCase()).filter(Boolean)).size;const spanDays=custom?Math.max(1,Math.round((new Date(custom.to+'T12:00:00')-new Date(custom.from+'T12:00:00'))/86400000)+1):0;const range=custom?(spanDays>90?365:spanDays>30?90:spanDays):Number($('#salesRange')?.value||7),days=[];const now=custom?new Date(custom.to+'T12:00:00'):new Date();const buckets=range===365?12:range===90?13:range;for(let i=buckets-1;i>=0;i--){const d=new Date(now);if(range===365){d.setDate(1);d.setMonth(d.getMonth()-i)}else if(range===90){d.setDate(d.getDate()-i*7)}else d.setDate(d.getDate()-i);d.setHours(0,0,0,0);const start=d.getTime(),next=new Date(d);if(range===365)next.setMonth(next.getMonth()+1);else next.setDate(next.getDate()+(range===90?7:1));const os=paid.filter(o=>{const t=new Date(o.createdAt||0).getTime();return t>=start&&t<next.getTime()});days.push({key:d.toISOString().slice(0,10),label:range===365?d.toLocaleDateString('en-IN',{month:'short'}):range===90?d.toLocaleDateString('en-IN',{day:'numeric',month:'short'}):d.toLocaleDateString('en-IN',{weekday:'short'}),revenue:os.reduce((sum,o)=>sum+Number(o.total||0),0)})}const max=Math.max(1,...days.map(d=>d.revenue));const pts=days.map((d,i)=>[16+608*i/Math.max(1,days.length-1),204-d.revenue/max*180]);const line=pts.map((p,i)=>(i?'L':'M')+p[0].toFixed(1)+' '+p[1].toFixed(1)).join(' ');const area=line+' L624 204 L16 204 Z';$('#chart').innerHTML='<svg viewBox="0 0 640 220" preserveAspectRatio="none" role="img" aria-label="Paid sales trend"><defs><linearGradient id="adminSalesFill" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#d9a94e" stop-opacity=".5"/><stop offset="1" stop-color="#d9a94e" stop-opacity=".02"/></linearGradient></defs><path d="'+area+'" fill="url(#adminSalesFill)"/><path d="'+line+'" fill="none" stroke="#f0c573" stroke-width="3" vector-effect="non-scaling-stroke"/></svg><div class="admin-ref-chart-labels"><span>'+esc(days[0]?.label||'')+'</span><span>'+esc(days[Math.floor(days.length/2)]?.label||'')+'</span><span>'+esc(days[days.length-1]?.label||'')+'</span></div>';const statuses=['received','confirmed','processing','shipped','delivered','cancelled','awaiting_payment'];const palette=['#19d883','#168df1','#f5c461','#be78ef','#9ca5b7','#ec7373','#8a8c96'];const counts=statuses.map(st=>activeOrders.filter(o=>o.orderStatus===st).length);let acc=0;const slices=counts.map((n,i)=>{const start=acc;acc+=activeOrders.length?n/activeOrders.length*100:0;return palette[i]+' '+start+'% '+acc+'%'}).join(',');$('#orderHealth').innerHTML='<div class="admin-ref-donut" style="background:conic-gradient('+(activeOrders.length?slices:'#333943 0% 100%')+')"><div><strong>'+activeOrders.length+'</strong><span>Orders</span></div></div><div class="admin-ref-legend">'+statuses.map((st,i)=>'<div class="admin-ref-legend-row"><span class="admin-ref-dot" style="background:'+palette[i]+'"></span><span>'+esc(pretty(st))+'</span><b>'+(activeOrders.length?Math.round(counts[i]/activeOrders.length*100):0)+'% ('+counts[i]+')</b></div>').join('')+'</div>';$('#recentOrders').innerHTML=activeOrders.slice(0,6).map(o=>`<tr><td><strong>${esc(o.id)}</strong></td><td>${esc(o.customer?.name)}<br><span class="muted">${esc(o.customer?.phone)}</span></td><td>${esc(money(o.total))}</td><td>${badge(o.orderStatus)}</td><td>${esc(date(o.createdAt))}</td></tr>`).join('')||'<tr><td colspan="5" class="empty">No orders yet.</td></tr>'}$('#salesRange')?.addEventListener('change',renderOverview);$('#adminPeriod')?.addEventListener('change',()=>{const period=$('#adminPeriod').value;if(period==='custom'){document.querySelector('#adminCalendarPanel')?.removeAttribute('hidden');document.querySelector('#adminCalendarButton')?.setAttribute('aria-expanded','true');return;}window.adminDateRange=null;const el=$('#salesRange');if(el)el.value=period;renderOverview()});
// Photos are fetched only for the order opened by a secure View Order link.
let orderPhotoRequest=null, orderPhotos=new Map(), orderPhotoState='idle', orderPhotoGeneration=0;
function orderPhotoMarkup(id,name){
 const src=orderPhotos.get(String(id));
 const label=orderPhotoState==='loading'?'Loading…':orderPhotoState==='failed'?'Unavailable':src?'Loading…':'No photo';
 return '<span>'+label+'</span>'+(src?'<img src="'+esc(src)+'" alt="'+esc(name)+'" loading="lazy" decoding="async" referrerpolicy="no-referrer">':'');
}
function orderLinePhoto(item){
 return '<span class="order-line-thumb" data-item-id="'+esc(item.id)+'" data-item-name="'+esc(item.name)+'">'+orderPhotoMarkup(item.id,item.name)+'</span>';
}
function updateLinkedOrderPhotos(id){
 if(!currentUser||orderPhotoRequest!==id||$('#orderSearch').value.trim().toLowerCase()!==String(id).toLowerCase())return;
 for(const node of $('#ordersBody').querySelectorAll('.order-line-thumb')){
  node.innerHTML=orderPhotoMarkup(node.dataset.itemId,node.dataset.itemName);
 }
}
async function loadLinkedOrderPhotos(id){
 if(orderPhotoRequest===id&&orderPhotoState!=='failed')return;
 const generation=++orderPhotoGeneration;
 orderPhotoRequest=id;
 orderPhotos=new Map();
 orderPhotoState='loading';
 try{
  const data=await api('/api/admin/orders/'+encodeURIComponent(id)+'/photos');
  if(generation!==orderPhotoGeneration||orderPhotoRequest!==id||!currentUser)return;
  if(!Array.isArray(data.photos))throw Error('Invalid photos response.');
  orderPhotos=new Map(data.photos.map(p=>[String(p.id),p.image]));
  orderPhotoState='ready';
 }catch{
  if(generation!==orderPhotoGeneration||orderPhotoRequest!==id||!currentUser)return;
  orderPhotoState='failed';
 }
 updateLinkedOrderPhotos(id);
}
document.addEventListener('error',e=>{
 if(!e.target.matches?.('.order-line-thumb img'))return;
 const box=e.target.parentElement;
 e.target.remove();
 if(box?.querySelector('span'))box.querySelector('span').textContent='Unavailable';
},true);
function renderOrders(){if(!ordersReady)return;const q=($('#orderSearch')?.value||'').toLowerCase().trim(),st=$('#orderFilter')?.value||'all';const rows=allOrders.filter(o=>(showArchivedOrders?!!o.archivedAt:!o.archivedAt)&&(st==='all'||o.orderStatus===st)&&(!q||[o.id,o.customer?.name,o.customer?.phone,o.customer?.email].some(v=>String(v||'').toLowerCase().includes(q))));const exact=rows.find(o=>q&&String(o.id).toLowerCase()===q);$('#section-orders').classList.toggle('order-photo-view',!!exact&&rows.length===1);if(exact&&(orderPhotoRequest!==exact.id||orderPhotoState==='failed'))loadLinkedOrderPhotos(exact.id);$('#orderCount').textContent=`${rows.length} order${rows.length===1?'':'s'}`;setOrdersState(rows.length?'':'No matching orders found.',rows.length?'':'Try another search or status filter.');$('#ordersBody').innerHTML=rows.map(o=>{const linked=!!q&&String(o.id).toLowerCase()===q&&orderPhotoRequest===o.id;const itemText=(Array.isArray(o.items)?o.items:[]).filter(Boolean).map(i=>`${linked?'<div class="order-line-preview">'+orderLinePhoto(i)+'<div class="order-line-info">':''}${esc(i.name)}${i.color||i.size?`<br><span class="muted">${esc([i.color,i.size].filter(Boolean).join(' · '))}</span>`:''} × ${esc(i.quantity)}${i.cancelledQuantity?`<br><span class="muted">${esc(i.cancelledQuantity)} cancelled</span>`:""}${i.returnedQuantity?`<br><span class="muted">${esc(i.returnedQuantity)} returned</span>`:""}${linked?'</div></div>':''}`).join(linked?'':'<br>');let action=`<select class="field statusSelect" data-id="${esc(o.id)}" aria-label="Update order status">${['received','confirmed','processing','shipped','delivered','cancelled','awaiting_payment'].map(s=>`<option value="${s}" ${o.orderStatus===s?'selected':''}>${esc(pretty(s))}</option>`).join('')}</select><button class="btn small saveStatus" data-id="${esc(o.id)}">Save status</button>`;if(!has('orders.update'))action='<span class="muted">View only</span>';const archiveAction=currentUser?.isOwner?`<button class="btn small ${o.archivedAt?'restoreOrder':'danger archiveOrder'}" data-id="${esc(o.id)}">${o.archivedAt?'Restore':'Archive / Delete'}</button>`:'';const canReceive=has('orders.payment.receive')&&String(o.paymentMethod||'').toUpperCase()==='COD'&&o.paymentStatus!=='paid';const paymentAction=canReceive?`<button class="btn small gold markPayment" data-id="${esc(o.id)}">Mark received</button>`:'';const receivedInfo=o.paymentStatus==='paid'&&o.paymentReceivedBy?`<br><span class="muted">Received by ${esc(o.paymentReceivedBy)} · ${esc(date(o.paymentReceivedAt))}</span>`:'';return `<tr><td><strong>${esc(o.id)}</strong><br><span class="muted">${esc(date(o.createdAt))}</span>${o.cancellationReason?`<br><span class="muted">Reason: ${esc(o.cancellationReason)}</span>`:''}</td><td><strong>${esc(o.customer?.name)}</strong>${o.customer?.pinNeedsReview||o.customer?.cityNeedsReview?'<br><span class="pill warn">'+(o.customer.pinNeedsReview?'Verify PIN before dispatch':'Verify city before dispatch')+'</span>':''}${currentUser?.role==='owner'?`<br>${esc(o.customer?.email)}<br><span class="muted">${esc(o.customer?.phone)}</span>`:''}</td><td class="muted">${itemText||'—'}</td><td><strong>${esc(money(o.total))}</strong></td><td>${badge(o.paymentStatus)}${o.paymentStatus==="refund_required"?'<br><span class="pill warn">Payment reconciliation required</span>':""}<br><span class="muted">${esc(o.paymentMethod||'—')}</span>${receivedInfo}<div class="table-actions">${paymentAction}</div></td><td>${badge(o.orderStatus)}</td><td><div class="table-actions">${action}${has('orders.cancel')&&o.stockReservations?.length?`<button class="btn small restoreStock" data-id="${esc(o.id)}">Restore stock</button>`:''}${archiveAction}</div></td></tr>`}).join('')||'<tr><td colspan="7" class="empty">No matching orders found.</td></tr>';if(exact&&rows.length===1){for(const td of $('#ordersBody').querySelectorAll('td')){const inner=document.createElement('div');inner.className='order-photo-cell';while(td.firstChild)inner.append(td.firstChild);td.append(inner);}}}
$('#toggleArchivedOrders').addEventListener('click',async()=>{showArchivedOrders=!showArchivedOrders;$('#toggleArchivedOrders').textContent=showArchivedOrders?'Back to active orders':'View trash / archived';await loadOrders()});$('#ordersBody').addEventListener('click',async e=>{const archiveButton=e.target.closest('.archiveOrder,.restoreOrder');if(archiveButton){const order=allOrders.find(o=>String(o.id)===archiveButton.dataset.id);if(!order)return;const restore=archiveButton.classList.contains('restoreOrder');if(!confirm(restore?`Restore order ${order.id}?`:`Move order ${order.id} to trash? You can restore it later.`))return;try{await api('/api/admin/orders/'+encodeURIComponent(order.id)+'/archive',{method:'PATCH',body:JSON.stringify({restore})});toast(restore?'Order restored.':'Order moved to trash.');await loadOrders()}catch(err){toast(err.message,true)}return}const paymentButton=e.target.closest('.markPayment');if(paymentButton){const order=allOrders.find(o=>String(o.id)===paymentButton.dataset.id);if(!order)return;if(!confirm(`Confirm that COD payment of ${money(order.total)} for order ${order.id} has actually been received?`))return;paymentButton.disabled=true;try{await api('/api/admin/orders/'+encodeURIComponent(order.id)+'/payment',{method:'PATCH',body:JSON.stringify({note:prompt('Optional note (cash received by, receipt reference, etc.):')||''})});toast('Payment receipt recorded.');await refreshAll()}catch(err){toast(err.message,true)}finally{paymentButton.disabled=false}return}const b=e.target.closest('.saveStatus');if(!b)return;const id=b.dataset.id,select=$(`.statusSelect[data-id="${CSS.escape(id)}"]`);const orderStatus=select.value;let cancellationReason='';if(orderStatus==='cancelled'){if(!has('orders.cancel'))return toast('Your role cannot cancel orders.',true);cancellationReason=prompt('Enter the reason for cancelling this order:')||'';if(!cancellationReason.trim())return toast('Cancellation reason is required.',true);if(!confirm('Cancel order '+id+'?'))return}b.disabled=true;try{await api('/api/admin/orders/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify({orderStatus,cancellationReason})});toast('Order updated successfully.');await refreshAll()}catch(err){toast(err.message,true)}finally{b.disabled=false}});
let customerSearchTimer,customerListVersion=0,customerNext=null,customerVisible=0;

async function showCustomerHistory(container,id,after) {
  if(container.dataset.loading==='true')return;
  container.dataset.loading='true';
  const more=container.querySelector('button');
  more.disabled=true;
  more.textContent='Loading orders…';
  try {
    const suffix=after?'?after='+encodeURIComponent(after):'';
    const result=await api('/api/admin/customers/'+encodeURIComponent(id)+'/orders'+suffix);
    if(!container.isConnected)return;
    const fragment=document.createDocumentFragment();
    for(const order of result.orders){
      const row=document.createElement('div');
      row.style.cssText='border-top:1px solid var(--line);padding:12px 0;overflow-wrap:anywhere';
      const items=Array.isArray(order.items)?order.items.map(i=>esc(i.name)+' × '+esc(i.quantity)).join(', '):'';
      row.innerHTML='<strong>'+esc(order.id)+'</strong> · '+esc(date(order.createdAt))+'<br>'+
        esc(money(order.total))+' · '+badge(order.paymentStatus)+' · '+badge(order.orderStatus)+
        '<br><span class="muted">'+esc(order.paymentMethod)+' · '+esc([order.address,order.city,order.postalCode].filter(Boolean).join(' '))+
        '</span><br><span class="muted">'+(items||'No item details')+'</span>';
      fragment.append(row);
    }
    container.insertBefore(fragment,more);
    if(!result.orders.length&&!after)more.before('No orders linked to this account.');
    more.hidden=!result.next;
    more.textContent='Load older orders';
    more.onclick=()=>showCustomerHistory(container,id,result.next);
  } catch {
    more.textContent='Retry history';
    more.onclick=()=>showCustomerHistory(container,id,after);
  } finally {more.disabled=false;container.dataset.loading='false';}
}

async function loadCustomers(append=false){
  if(!has('customers.view'))return;
  clearTimeout(customerSearchTimer);
  const version=++customerListVersion;
  const list=$('#customersList'),count=$('#customerCount'),more=$('#moreCustomers');
  const search=$('#customerSearch').value.trim();
  const after=append?customerNext:null;
  more.disabled=true;
  if(!append){
    list.replaceChildren();more.hidden=true;count.textContent='Loading…';customerVisible=0;
  }
  try{
    const result=search||after ? await api('/api/admin/customers/search',{method:'POST',body:JSON.stringify({search,after})})
      :await api('/api/admin/customers');
    if(version!==customerListVersion)return;
    const fragment=document.createDocumentFragment();
    for(const c of result.customers){
      const card=document.createElement('article');
      card.className='card';
      card.style.cssText='min-width:0;overflow-wrap:anywhere';
      card.innerHTML='<div class="cardtitle"><div><h3>'+esc(c.name)+'</h3><p>'+esc(c.email)+' · '+esc(c.phone)+
        '</p><small class="muted">Joined '+esc(date(c.createdAt))+' · '+Number(c.orderCount||0)+' order(s)</small></div><strong>'+
        esc(money(c.totalSpent||0))+'</strong></div><details><summary>View order history and delivery details</summary>'+
        '<button type="button" class="btn small">Load history</button></details>';
      const details=card.querySelector('details');
      details.ontoggle=()=>{
        if(!details.open||details.dataset.loaded)return;
        details.dataset.loaded='true';
        showCustomerHistory(details,c.id);
      };
      fragment.append(card);
    }
    list.append(fragment);
    customerVisible+=result.customers.length;
    customerNext=result.next;
    more.hidden=!customerNext;
    count.textContent=customerVisible+' customer'+(customerVisible===1?'':'s')+(customerNext?' shown':'');
    if(!customerVisible)list.textContent='No customers found.';
  }catch(e){
    if(version===customerListVersion){count.textContent='Unable to load customers. Retry with Refresh.';toast(e.message,true);}
  }finally{if(version===customerListVersion)more.disabled=false;}
}
function queueCustomerSearch(){
  customerListVersion++;
  clearTimeout(customerSearchTimer);
  $('#moreCustomers').hidden=true;
  customerSearchTimer=setTimeout(()=>loadCustomers(),250);
}
$('#moreCustomers').addEventListener('click',()=>loadCustomers(true));

let productCategories=null;
async function loadProducts() {
  if (!has('products.view')) return;
  const load = ++productsLoad;
  productsFailed = false;
  updateLoadNotice();
  if (!productsReady) $('#productsGrid').innerHTML = '<div class="empty">Loading products…</div>';
  try {
    const d = await api('/api/admin/products');
    if (load !== productsLoad || !currentUser) return;
    if (!Array.isArray(d.products) || d.products.some(product => !product)) throw Error('Invalid products response.');
    products = d.products;
    productCategories = Array.isArray(d.categories) ? d.categories : null;
    productsReady = true;
    $('#statProducts').textContent = products.filter(p => p.active !== false && p.isActive !== false).length;
    if ($('#section-products').classList.contains('active')) renderProducts();
  } catch (error) {
    if (load !== productsLoad || !currentUser) return;
    productsReady = false;
    productsFailed = true;
    $('#statProducts').textContent = '—';
    $('#productsGrid').innerHTML = '<div class="empty">Product data unavailable.</div>';
    updateLoadNotice();
  }
}
function renderProducts(){$('#productsGrid').innerHTML=products.map(p=>{const sale=Number(p.salePrice),hasSale=p.salePrice!==null&&p.salePrice!==undefined&&p.salePrice!==''&&Number.isFinite(sale)&&sale>0&&sale<Number(p.price);const discount=hasSale?Math.round((1-sale/Number(p.price))*100):0;const priceHtml=hasSale?`<span style="color:var(--accent2)">${esc(money(sale))}</span> <del class="muted" style="font-size:11px;font-weight:500">${esc(money(p.price))}</del> <small style="color:var(--good)">${discount}% OFF</small>`:esc(money(p.price));return `<article class="productcard" data-product-id="${esc(p.id)}" draggable="false"><div class="productimg">${p.image?`<img src="${esc(p.image)}" alt="${esc(p.name)}" loading="lazy" onerror="this.style.display='none'">`:'<span class="muted">No image</span>'}</div><div class="productbody">${has('products.manage')?'<button type="button" draggable="true" class="drag-handle dragProductHandle" aria-label="Drag to reorder product" title="Drag to change storefront sequence">↕ Reorder</button> ':''}<h3>${esc(p.name)}</h3><p>${esc(p.category)} · Stock: ${Number(p.stock||0)} · Photos: ${Array.isArray(p.images)&&p.images.length?p.images.length:(p.image?1:0)}</p><div class="productmeta"><strong>${priceHtml}</strong>${badge(p.active===false?'out of stock':'active')}</div><div class="productbuttons">${has('products.manage')?`<button class="btn small moveProductUp" data-id="${esc(p.id)}" title="Move up" aria-label="Move ${esc(p.name)} up">↑</button><button class="btn small moveProductDown" data-id="${esc(p.id)}" title="Move down" aria-label="Move ${esc(p.name)} down">↓</button><button class="btn small editProduct" data-id="${esc(p.id)}">Edit</button><button class="btn small toggleProduct" data-id="${esc(p.id)}">${p.active===false?'Enable':'Disable'}</button><button class="btn small danger deleteProduct" data-id="${esc(p.id)}">Delete</button>`:'<span class="muted">View only</span>'}</div></div></article>`}).join('')||'<div class="card empty">No products found. Add your first product.</div>'}
const productsGrid=$('#productsGrid');let draggedProductCard=null;let productReorderSaving=false;
productsGrid.addEventListener('dragstart',e=>{
  const handle=e.target.closest('.dragProductHandle');
  const card=handle?.closest('.productcard[data-product-id]');
  if(!handle||!card||!has('products.manage')||productReorderSaving){e.preventDefault();return}
  draggedProductCard=card;
  card.classList.add('dragging');
  if(e.dataTransfer){
    e.dataTransfer.effectAllowed='move';
    e.dataTransfer.setData('text/plain',card.dataset.productId);
    try{e.dataTransfer.setDragImage(card,Math.min(40,card.offsetWidth/2),24)}catch{}
  }
});
productsGrid.addEventListener('dragover',e=>{
  if(!draggedProductCard||productReorderSaving)return;
  e.preventDefault();
  if(e.dataTransfer)e.dataTransfer.dropEffect='move';
  const cards=[...productsGrid.querySelectorAll('.productcard[data-product-id]:not(.dragging)')];
  let target=null,bestDistance=Infinity;
  for(const card of cards){
    const rect=card.getBoundingClientRect();
    const dx=e.clientX-(rect.left+rect.width/2);
    const dy=e.clientY-(rect.top+rect.height/2);
    const distance=(dx*dx)/(rect.width*rect.width)+(dy*dy)/(rect.height*rect.height);
    if(distance<bestDistance){bestDistance=distance;target=card}
  }
  productsGrid.querySelectorAll('.drop-target').forEach(card=>card.classList.remove('drop-target'));
  if(!target)return;
  target.classList.add('drop-target');
  const rect=target.getBoundingClientRect();
  const after=e.clientY>rect.top+rect.height/2 ||
    (Math.abs(e.clientY-(rect.top+rect.height/2))<rect.height/2 && e.clientX>rect.left+rect.width/2);
  const reference=after?target.nextElementSibling:target;
  if(reference!==draggedProductCard)productsGrid.insertBefore(draggedProductCard,reference);
});
productsGrid.addEventListener('dragleave',e=>{
  const card=e.target.closest('.productcard');
  if(card&&!card.contains(e.relatedTarget))card.classList.remove('drop-target');
});
productsGrid.addEventListener('drop',async e=>{
  if(!draggedProductCard)return;
  e.preventDefault();
  productsGrid.querySelectorAll('.drop-target').forEach(card=>card.classList.remove('drop-target'));
  const ids=[...productsGrid.querySelectorAll('.productcard[data-product-id]')].map(card=>card.dataset.productId);
  const unchanged=ids.length===products.length&&ids.every((id,index)=>String(id)===String(products[index]?.id));
  if(unchanged){draggedProductCard=null;return}
  const previous=[...products];
  const byId=new Map(products.map(product=>[String(product.id),product]));
  const reordered=ids.map(id=>byId.get(String(id))).filter(Boolean);
  if(reordered.length!==products.length){draggedProductCard=null;renderProducts();return}
  products=reordered;
  productReorderSaving=true;
  productsGrid.querySelectorAll('button').forEach(button=>button.disabled=true);
  try{
    const result=await api('/api/admin/products/reorder',{method:'POST',body:JSON.stringify({ids})});
    products=Array.isArray(result.products)?result.products:reordered;
    toast('New storefront product sequence saved.');
    renderProducts();
  }catch(err){
    products=previous;
    renderProducts();
    toast('Could not save product order: '+err.message,true);
  }finally{
    productReorderSaving=false;
    draggedProductCard=null;
    productsGrid.querySelectorAll('.dragging,.drop-target').forEach(card=>card.classList.remove('dragging','drop-target'));
  }
});
productsGrid.addEventListener('dragend',()=>{
  draggedProductCard=null;
  productsGrid.querySelectorAll('.dragging,.drop-target').forEach(card=>card.classList.remove('dragging','drop-target'));
});
productsGrid.addEventListener('click',async e=>{const moveUp=e.target.closest('.moveProductUp'),moveDown=e.target.closest('.moveProductDown');if(moveUp||moveDown){const id=(moveUp||moveDown).dataset.id,idx=products.findIndex(x=>String(x.id)===id),to=idx+(moveUp?-1:1);if(idx<0||to<0||to>=products.length)return;const ordered=[...products];[ordered[idx],ordered[to]]=[ordered[to],ordered[idx]];try{await api('/api/admin/products/reorder',{method:'POST',body:JSON.stringify({ids:ordered.map(x=>x.id)})});toast('Storefront product order saved.');await loadProducts()}catch(err){toast(err.message,true)}return}const edit=e.target.closest('.editProduct'),toggle=e.target.closest('.toggleProduct'),del=e.target.closest('.deleteProduct');if(edit){const p=products.find(x=>String(x.id)===String(edit.dataset.id));productModal(p);return}if(toggle){const p=products.find(x=>String(x.id)===String(toggle.dataset.id));try{await api('/api/admin/products/'+encodeURIComponent(p.id),{method:'PATCH',body:JSON.stringify({active:p.active===false})});toast('Product availability updated.');await loadProducts()}catch(err){toast(err.message,true)}}if(del){const p=products.find(x=>String(x.id)===String(del.dataset.id));if(!confirm(`Delete ${p.name}? Existing order records will remain unchanged.`))return;try{await api('/api/admin/products/'+encodeURIComponent(p.id),{method:'DELETE'});toast('Product deleted.');await loadProducts()}catch(err){toast(err.message,true)}}});
function productModal(p=null){if(!has('products.manage'))return;const categoryOptions=Array.isArray(productCategories)?productCategories:[...new Set(products.map(item=>item.category).filter(Boolean))];const sizeList=['XS','S','M','L','XL','XXL','XXXL','Free Size','One Size'];const savedColors=Array.isArray(p?.colors)?p.colors:[];const savedSizes=Object.assign(Object.create(null),p?.sizesByColor||{});const savedColorVariants=Object.assign(Object.create(null),p?.colorVariants||{});$('#modalHost').innerHTML=`<div class="modalback"><section class="modal"><div class="modalhead"><h2>${p?'Edit product':'Add product'}</h2><button class="btn" data-close>✕</button></div><form id="productForm" class="formgrid"><div class="formfield full"><label for="product-name">Product name</label><input name="name" required maxlength="120" value="${esc(p?.name||'')}" id="product-name"></div><div class="formfield"><label for="productCategory">Product type</label><select name="category" id="productCategory" required>${categoryOptions.map(category=>`<option value="${esc(category)}" ${(String(p?.category||categoryOptions[0]||'').toLowerCase()===category.toLowerCase())?'selected':''}>${esc(category)}</option>`).join('')}${p?.category&&! categoryOptions.some(category=>category.toLowerCase()===String(p.category).toLowerCase())?`<option selected value="${esc(p.category)}">${esc(p.category)} (existing)</option>`:''}</select><small class="muted">Choose what the item is (not who it is for).</small></div><div class="formfield"><label for="product-audience">Audience</label><select name="audience" id="product-audience"><option value="Unisex" ${!p?.audience||p?.audience==='Unisex'?'selected':''}>Unisex</option><option value="Men" ${p?.audience==='Men'||(!p?.audience&&/men/i.test(p?.category||''))?'selected':''}>Men</option><option value="Women" ${p?.audience==='Women'||(!p?.audience&&/women/i.test(p?.category||''))?'selected':''}>Women</option></select></div><div class="formfield"><label for="productOriginalPrice">Original price / MRP (₹)</label><input name="price" id="productOriginalPrice" type="number" min="1" step="1" required value="${esc(p?.price??'')}"></div><div class="formfield"><label for="productSalePrice">Sale price (₹, optional)</label><input name="salePrice" id="productSalePrice" type="number" min="1" step="1" placeholder="Leave blank for no discount" value="${esc(p?.salePrice??'')}"><small id="productDiscountPreview" class="muted">Leave blank to show the original price.</small></div><div class="formfield"><label for="product-stock">Total units · calculated</label><input name="stock" type="number" min="0" step="1" required readonly value="${esc(p?.stock??0)}" id="product-stock"><small class="muted">Sum of quantities selected below.</small></div><div class="formfield"><label for="product-active">Availability</label><select name="active" id="product-active"><option value="true" ${p?.active===false?'':'selected'}>Available</option><option value="false" ${p?.active===false?'selected':''}>Unavailable</option></select></div><div class="formfield full"><label>Available colours</label><div id="productColorChoices" class="color-choice-grid" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr))"></div><button class="btn small" type="button" id="productAddColor">+ Add colour</button><small class="muted">Enter a shade name and a 3- or 6-digit HEX code. Existing products stay unchanged until you edit their shades.</small></div><div class="formfield full"><label>Sizes & available stock in each colour</label><div id="colorSizeGroups" class="color-size-groups"></div><small class="muted">Choose XS, S, M, L, etc., and enter available units right beside each selected size.</small></div><div class="formfield full"><label>Link a separate product for each colour (optional)</label><div id="colorProductLinks" class="color-size-groups"></div><small class="muted">If Black is a separately uploaded product of the SAME product type, select it here. Hoodies can link only to hoodies; shirts only to shirts. The storefront will use that linked product's images, sizes, price and stock when the customer selects Black. Leave blank to use this product's own photos and stock.</small></div><div class="formfield full"><label for="product-image">Primary image URL (optional)</label><input name="image" type="url" value="${esc(p?.image||'')}" id="product-image"></div><div class="formfield full"><label for="product-imagesText">Additional image URLs (one per line, up to 12 total)</label><textarea name="imagesText" rows="4" placeholder="https://example.com/product-side.jpg&#10;https://example.com/product-back.jpg" id="product-imagesText">${esc((Array.isArray(p?.images)?p.images:(p?.image?[p.image]:[])).join('\n'))}</textarea><small class="muted">Use public HTTPS image links. Direct file upload needs image-storage setup.</small></div><div class="formfield full"><label for="product-description">Description</label><textarea name="description" rows="3" id="product-description">${esc(p?.description||'')}</textarea></div><div class="formfield full" style="display:flex;flex-direction:row;justify-content:end;gap:8px"><button type="button" class="btn" data-close>Cancel</button><button class="btn gold" type="submit">${p?'Save changes':'Create product'}</button></div></form></section></div>`;$('#modalHost').querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$('#modalHost').innerHTML='');const colorsEl=$('#productColorChoices'),groups=$('#colorSizeGroups'),linkGroups=$('#colorProductLinks');const legacyPalette=[['Black','#171717'],['White','#ffffff'],['Grey','#858585'],['Charcoal','#454545'],['Navy Blue','#172c50'],['Blue','#355c91'],['Sky Blue','#83b9df'],['Red','#c63737'],['Maroon','#711d32'],['Pink','#e6a4b4'],['Purple','#7751a8'],['Lavender','#c5b2e2'],['Green','#35734a'],['Olive','#777744'],['Mint Green','#a8d5bd'],['Yellow','#f0d34f'],['Mustard','#c69b25'],['Orange','#e57b36'],['Beige','#d8c2a4'],['Cream','#f1e6ce'],['Brown','#795548'],['Tan','#bd9168'],['Khaki','#b8aa79'],['Teal','#208c8c'],['Turquoise','#43c6c6'],['Coral','#f08080'],['Wine','#722f37'],['Multicolour','#a58b69'],['Other','#b8b0a5']];function fallbackHex(name){return legacyPalette.find(row=>row[0].toLowerCase()===String(name).toLowerCase())?.[1]||'#b8b0a5'}function currentHex(name){const hex=Object.hasOwn(p?.colorHexes||{},name)?p.colorHexes[name]:null;return /^#[0-9a-f]{6}$/i.test(hex||'')?hex:fallbackHex(name)}function addColorRow(name='',hex='#b8b0a5'){const row=document.createElement('div');row.className='color-size-card';row.style.cssText='display:grid;gap:8px;min-width:0';const text=document.createElement('input');text.type='text';text.maxLength=40;text.required=true;text.placeholder='Colour name';text.setAttribute('aria-label','Colour name');text.value=name;const picker=document.createElement('input');picker.type='text';picker.className='product-hex-input';picker.inputMode='text';picker.maxLength=7;picker.pattern='#[a-fA-F0-9]{3}([a-fA-F0-9]{3})?';picker.placeholder='#AABBCC';picker.value=hex;picker.dataset.initial=hex.toUpperCase();picker.setAttribute('aria-label','Colour HEX code');const hidden=document.createElement('input');hidden.type='checkbox';hidden.name='productColor';hidden.hidden=true;hidden.style.display='none';hidden.checked=!!name;hidden.value=name;hidden.dataset.hex=picker.value;const remove=document.createElement('button');remove.type='button';remove.className='btn small';remove.textContent='Remove';function sync(){const next=text.value.trim();const other=[...colorsEl.querySelectorAll('input[aria-label="Colour name"]')].some(x=>x!==text&&x.value.trim().toLowerCase()===next.toLowerCase());const value=picker.value.trim();const validHex=/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value);picker.setCustomValidity(validHex?'':'Enter a valid 3- or 6-digit HEX code.');text.setCustomValidity(!next?'Enter a colour name.':other?'Colour names must be unique.':'');if(!next||other||!validHex)return;rememberColorSelections();const digits=value.slice(1);picker.value=('#'+(digits.length===3?[...digits].map(ch=>ch+ch).join(''):digits)).toUpperCase();hidden.value=next;hidden.checked=true;hidden.dataset.hex=picker.value;drawColorSizes();drawColorProductLinks()}text.addEventListener('change',sync);picker.addEventListener('change',sync);remove.onclick=()=>{rememberColorSelections();row.remove();for(const field of colorsEl.querySelectorAll('input[type="text"]'))field.setCustomValidity('');drawColorSizes();drawColorProductLinks()};row.append(text,picker,hidden,remove);colorsEl.append(row)}function rememberColorSelections(){for(const input of colorsEl.querySelectorAll('input[name="productColor"]:checked')){const name=input.value;savedSizes[name]=[...groups.querySelectorAll('input[type="checkbox"]')].filter(x=>x.name==='size_'+name&&x.checked).map(x=>x.value);const link=[...linkGroups.querySelectorAll('select')].find(x=>x.name==='colorProduct_'+name);if(link)savedColorVariants[name]=link.value}}savedColors.forEach(value=>{const name=typeof value==='string'?value:value?.name;if(name)addColorRow(name,currentHex(name))});$('#productAddColor').onclick=()=>{if(colorsEl.children.length>=30)return toast('Choose up to 30 colours.',true);addColorRow();colorsEl.lastElementChild.querySelector('input').focus()};function drawColorProductLinks(){const chosen=[...colorsEl.querySelectorAll('input[name="productColor"]:checked')];const selectedCategory=String($('#productCategory')?.value||p?.category||'').trim().toLowerCase();const selectedType=selectedCategory;const options=products.filter(item=>String(item.id)!==String(p?.id||'')&&item.active!==false&&String(item.category||'').trim().toLowerCase()===selectedCategory&&String(item.productType||item.category||'').trim().toLowerCase()===selectedType&&!Object.keys(item.colorVariants||{}).length&&!products.some(parent=>String(parent.id)!==String(p?.id||'')&&Object.values(parent.colorVariants||{}).some(id=>String(id)===String(item.id))));linkGroups.innerHTML=chosen.map(input=>{const current=String(savedColorVariants[input.value]||'');return `<div class="color-size-card"><div class="color-size-title"><span class="color-dot" style="background:${input.dataset.hex}"></span>${esc(input.value)} product link</div><select name="colorProduct_${esc(input.value)}"><option value="">Use this product's own images</option>${options.map(item=>`<option value="${esc(item.id)}" ${current===String(item.id)?'selected':''}>${esc(item.name)} · ${esc(item.id)}</option>`).join('')}</select></div>`}).join('')||'<p class="muted">Select colours to configure product links.</p>'}function drawColorSizes(){const chosen=[...colorsEl.querySelectorAll('input[name="productColor"]:checked')];groups.innerHTML=chosen.map(input=>{const name=input.value,checked=Array.isArray(savedSizes[name])?savedSizes[name]:[];return `<div class="color-size-card"><div class="color-size-title"><span class="color-dot" style="background:${input.dataset.hex}"></span>${esc(name)}</div><div class="size-choice-list">${sizeList.map(size=>`<label class="size-choice"><input type="checkbox" name="size_${esc(name)}" value="${size}" ${checked.includes(size)?'checked':''}>${size}<span class="size-stock-entry"><small>Units</small><input data-stock-units data-color="${esc(name)}" data-size="${esc(size)}" type="number" min="0" max="1000000" step="1" inputmode="numeric" aria-label="${esc(name)} ${esc(size)} units" value="0" disabled></span></label>`).join('')}</div></div>`}).join('')||'<p class="muted">Select at least one colour to choose its sizes.</p>'}$('#productCategory').addEventListener('change',()=>{rememberColorSelections();drawColorProductLinks()});drawColorSizes();drawColorProductLinks();window.AerlonStockGrid?.mount(p);const originalPriceInput=$('#productOriginalPrice'),salePriceInput=$('#productSalePrice'),discountPreview=$('#productDiscountPreview');function updateDiscountPreview(){const original=Number(originalPriceInput.value),sale=Number(salePriceInput.value);if(!salePriceInput.value.trim()){discountPreview.textContent='No sale price set — storefront will show the original price.';return}if(original>0&&sale>0&&sale<original){discountPreview.textContent=`Customer pays ${money(sale)} · ${Math.round((1-sale/original)*100)}% off · ${money(original)} will appear crossed out.`;return}discountPreview.textContent='Sale price must be greater than zero and lower than the original price.'}originalPriceInput.addEventListener('input',updateDiscountPreview);salePriceInput.addEventListener('input',updateDiscountPreview);updateDiscountPreview();$('#productForm').onsubmit=async e=>{e.preventDefault();const f=new FormData(e.target),body=Object.fromEntries(f.entries());const colorRows=[...colorsEl.children];const names=colorRows.map(row=>row.querySelector('input[aria-label="Colour name"]').value.trim());if(names.some(name=>!name||['__proto__','constructor','prototype'].includes(name))||new Set(names.map(name=>name.toLowerCase())).size!==names.length)return toast('Enter unique, valid colour names.',true);body.colors=[...colorsEl.querySelectorAll('input[name="productColor"]:checked')].map(x=>x.value);if(body.colors.length!==names.length||body.colors.some((name,i)=>name!==names[i]))return toast('Complete each colour name before saving.',true);const originalNames=new Set(savedColors.map(value=>typeof value==='string'?value:value?.name).filter(Boolean));const hexChanges=[];for(const row of colorRows){const name=row.querySelector('input[aria-label="Colour name"]').value.trim(),field=row.querySelector('.product-hex-input'),value=field.value.trim();if(!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value))return toast('Enter valid 3- or 6-digit HEX codes.',true);const digits=value.slice(1),normalized=('#'+(digits.length===3?[...digits].map(ch=>ch+ch).join(''):digits)).toUpperCase();if(!p||!originalNames.has(name)||normalized!==field.dataset.initial)hexChanges.push([name,normalized]);}body.colorHexes=Object.fromEntries(hexChanges);body.sizesByColor=Object.create(null);body.colorVariants=Object.create(null);for(const color of body.colors){body.sizesByColor[color]=[...groups.querySelectorAll(`input[name="size_${CSS.escape(color)}"]:checked`)].map(x=>x.value);const link=linkGroups.querySelector(`[name="colorProduct_${CSS.escape(color)}"]`)?.value;if(link)body.colorVariants[color]=link;}if(body.colors.some(color=>!body.colorVariants[color]&&!body.sizesByColor[color]?.length))return toast('Choose at least one size for every unlinked colour. Linked colours use the selected product’s own sizes.',true);try{body.stockGrid=window.AerlonStockGrid.read(body.colorVariants)}catch(error){return toast(error.message,true)}body.images=String(body.imagesText||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean).slice(0,12);delete body.imagesText;delete body.productColor;body.price=Number(body.price);body.salePrice=String(body.salePrice||'').trim()===''?null:Number(body.salePrice);body.stock=Number(body.stock);body.active=body.active==='true';if(body.salePrice!==null&&(!Number.isFinite(body.salePrice)||body.salePrice<=0||body.salePrice>=body.price))return toast('Sale price must be lower than the original price.',true);try{await api(p?'/api/admin/products/'+encodeURIComponent(p.id):'/api/admin/products',{method:p?'PATCH':'POST',body:JSON.stringify(body)});$('#modalHost').innerHTML='';toast(p?'Product updated.':'Product created.');await loadProducts()}catch(err){toast(err.message,true)}}}

let inventoryRows=[],inventoryThreshold=3;
async function loadInventory(){try{const d=await api('/api/admin/inventory');inventoryRows=d.inventory||[];inventoryThreshold=Number.isInteger(d.threshold)?d.threshold:3;renderInventory();const card=$('#restockRequestsCard');if(card){card.classList.toggle('hidden',!currentUser?.isOwner);const filter=$('#restockProductFilter'),old=filter.value;filter.replaceChildren(new Option('All products',''),...products.map(p=>new Option(p.name,p.id)));filter.value=old;}}catch(e){if($('#section-inventory').classList.contains('active'))toast(e.message,true)}}
function renderInventory(){const q=($('#inventorySearch')?.value||'').toLowerCase().trim(),filter=$('#inventoryStockFilter')?.value||'all';const rows=inventoryRows.filter(v=>(!q||[v.productName,v.color,v.size,v.sku].some(x=>String(x||'').toLowerCase().includes(q)))&&(filter==='all'||(filter==='low'&&Number(v.quantity)>0&&Number(v.quantity)<=inventoryThreshold)||(filter==='out'&&Number(v.quantity)===0)||(filter==='in'&&Number(v.quantity)>inventoryThreshold)));$('#inventoryCount').textContent=`${rows.length} variant${rows.length===1?'':'s'}`;$('#invVariants').textContent=inventoryRows.length;$('#invUnits').textContent=inventoryRows.reduce((s,v)=>s+Number(v.quantity||0),0);$('#invLow').textContent=inventoryRows.filter(v=>Number(v.quantity)<=inventoryThreshold).length;$('#inventoryBody').innerHTML=rows.map(v=>`<tr><td><strong>${esc(v.productName)}</strong><br><small class="muted">${esc(v.productId)}</small></td><td>${esc(v.color)}</td><td>${esc(v.size)}</td><td><code>${esc(v.sku||'—')}</code></td><td><strong>${Number(v.quantity)}</strong></td><td>${Number(v.quantity)===0?'<span class="pill bad">Out of stock</span>':Number(v.quantity)>0&&Number(v.quantity)<=inventoryThreshold?'<span class="pill warn">Low stock</span>':'<span class="pill good">In stock</span>'}</td><td>${esc(date(v.updatedAt))}</td><td><div class="table-actions">${has('products.manage')?`<button class="btn small adjustInventory" data-id="${esc(v.id)}">Adjust units</button><button class="btn small editInventory" data-id="${esc(v.id)}">Edit</button><button class="btn small danger deleteInventory" data-id="${esc(v.id)}">Delete</button>`:'<span class="muted">View only</span>'}</div></td></tr>`).join('')||'<tr><td colspan="8" class="empty">No stock variants yet. Add a product, colour and size combination.</td></tr>'}
function inventoryModal(existing=null){if(!has('products.manage'))return;const opts=products.map(p=>`<option value="${esc(p.id)}" ${existing?.productId===p.id?'selected':''}>${esc(p.name)}</option>`).join('');const selected=products.find(p=>String(p.id)===String(existing?.productId||products[0]?.id));const colors=selected?(selected.colors||[]).map(c=>typeof c==='string'?c:(c.name||c.color||c.colour||'')).filter(Boolean):[];const colorOpts=colors.map(c=>`<option value="${esc(c)}" ${existing?.color===c?'selected':''}>${esc(c)}</option>`).join('');$('#modalHost').innerHTML=`<div class="modalback"><section class="modal"><div class="modalhead"><h2>${existing?'Edit stock variant':'Add stock variant'}</h2><button class="btn" data-close>✕</button></div><form id="inventoryForm" class="formgrid"><div class="formfield full"><label>Product</label><select name="productId" required>${opts}</select></div><div class="formfield"><label>Colour</label><select name="color" required>${colorOpts||'<option value="">Select a product with configured colours first</option>'}</select></div><div class="formfield"><label>Size</label><select name="size" required>${['XS','S','M','L','XL','XXL','XXXL','Free Size','Other'].map(s=>`<option ${existing?.size===s?'selected':''} value="${esc(s)}">${esc(s)}</option>`).join('')}</select></div><div class="formfield"><label>SKU (optional)</label><input name="sku" maxlength="80" placeholder="MC-TEE-BLK-M" value="${esc(existing?.sku||'')}"></div><div class="formfield"><label>Quantity</label><input name="quantity" type="number" min="0" max="1000000" step="1" required value="${esc(existing?.quantity??0)}"></div><div class="formfield full" style="display:flex;justify-content:end;gap:8px"><button type="button" class="btn" data-close>Cancel</button><button class="btn gold" type="submit">${existing?'Save changes':'Save stock'}</button></div></form></section></div>`;$('#modalHost').querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$('#modalHost').innerHTML='');function updateSingleInventorySizes(){const prod=products.find(x=>String(x.id)===String($('#inventoryForm').elements.productId.value));const color=$('#inventoryForm').elements.color.value;const sizeMap=prod?.sizesByColor||{};const key=Object.keys(sizeMap).find(k=>k.toLowerCase()===String(color).toLowerCase());const sizes=Array.isArray(sizeMap[key])?sizeMap[key]:[];const sizeSelect=$('#inventoryForm').elements.size;sizeSelect.innerHTML=sizes.map(v=>`<option value="${esc(v)}">${esc(v)}</option>`).join('')||'<option value="">No sizes configured</option>'}$('#inventoryForm').elements.productId.addEventListener('change',()=>{const prod=products.find(x=>String(x.id)===String($('#inventoryForm').elements.productId.value));const cs=(prod?.colors||[]).map(c=>typeof c==='string'?c:(c.name||c.color||c.colour||'')).filter(Boolean);$('#inventoryForm').elements.color.innerHTML=cs.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('')||'<option value="">No colours configured</option>';updateSingleInventorySizes()});$('#inventoryForm').elements.color.addEventListener('change',updateSingleInventorySizes);updateSingleInventorySizes();if(existing){$('#inventoryForm').elements.size.value=existing.size;}$('#inventoryForm').onsubmit=async e=>{e.preventDefault();const body=Object.fromEntries(new FormData(e.target).entries());body.quantity=Number(body.quantity);if(existing)body.expectedQuantity=Number(existing.quantity);try{await api(existing?'/api/admin/inventory/'+encodeURIComponent(existing.id):'/api/admin/inventory',{method:existing?'PATCH':'POST',body:JSON.stringify(body)});$('#modalHost').innerHTML='';toast(existing?'Stock variant updated.':'Stock variant saved.');await loadInventory()}catch(err){toast(err.message,true)}}}
$('#inventoryBody').addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;const row=inventoryRows.find(v=>v.id===b.dataset.id);if(!row)return;if(b.classList.contains('editInventory')){inventoryModal(row);return}if(b.classList.contains('deleteInventory')){if(!confirm(`Delete ${row.productName} · ${row.color} · ${row.size}?`))return;try{await api('/api/admin/inventory/'+encodeURIComponent(row.id),{method:'DELETE'});toast('Stock variant deleted.');await loadInventory()}catch(err){toast(err.message,true)}}});
const stockSizes=['XS','S','M','L','XL','XXL','XXXL','Free Size','One Size','Other'];
async function bulkInventoryModal(){if(!has('products.manage'))return;await loadInventory();const productOptions=products.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');$('#modalHost').innerHTML=`<div class="modalback"><section class="modal" style="width:min(760px,100%)"><div class="modalhead"><h2>Bulk stock update · one colour</h2><button class="btn" data-close>✕</button></div><p class="muted">Select a product and colour once, then update quantities for several sizes together. Existing combinations are updated; new ones are created.</p><form id="bulkInventoryForm" class="formgrid"><div class="formfield full"><label>Product</label><select name="productId" required>${productOptions}</select></div><div class="formfield full"><label>Colour</label><select name="color" required><option value="">Select a product first</option></select></div><div class="formfield full"><label>Size quantities</label><div class="tablewrap"><table style="min-width:520px"><thead><tr><th>Size</th><th>SKU (optional)</th><th>Quantity</th></tr></thead><tbody>${stockSizes.map(size=>`<tr><td><label style="display:flex;align-items:center;gap:8px"><input type="checkbox" name="sizeEnabled" value="${esc(size)}" style="min-width:auto">${esc(size)}</label></td><td><input name="sku_${esc(size)}" maxlength="80" placeholder="Optional"></td><td><input name="qty_${esc(size)}" type="number" min="0" max="1000000" step="1" value="0"></td></tr>`).join('')}</tbody></table></div></div><div class="formfield full" style="display:flex;justify-content:end;gap:8px"><button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn gold">Save all selected sizes</button></div></form></section></div>`;$('#modalHost').querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$('#modalHost').innerHTML='');const form=$('#bulkInventoryForm');function prefillBulkRows(){const productId=form.elements.productId.value,color=form.elements.color.value.trim().toLowerCase();for(const size of stockSizes){const row=inventoryRows.find(v=>String(v.productId)===String(productId)&&String(v.color).trim().toLowerCase()===color&&String(v.size).trim().toLowerCase()===size.toLowerCase());const checkbox=form.querySelector(`input[name=\"sizeEnabled\"][value=\"${CSS.escape(size)}\"]`);if(checkbox)checkbox.checked=!!row;const qtyInput=form.elements['qty_'+size],skuInput=form.elements['sku_'+size];if(qtyInput)qtyInput.value=row?Number(row.quantity):0;if(skuInput)skuInput.value=row?.sku||''}}function renderBulkSizes(){const prod=products.find(x=>String(x.id)===String(form.elements.productId.value));const configured=prod?.sizesByColor||{};const color=form.elements.color.value;const key=Object.keys(configured).find(k=>k.toLowerCase()===String(color).toLowerCase());const sizeSet=Array.isArray(configured[key])?configured[key]:[];const rows=form.querySelector('tbody');rows.innerHTML=sizeSet.map(size=>`<tr><td><label style="display:flex;align-items:center;gap:8px"><input type="checkbox" name="sizeEnabled" value="${esc(size)}" style="min-width:auto">${esc(size)}</label></td><td><input name="sku_${esc(size)}" maxlength="80" placeholder="Optional"></td><td><input name="qty_${esc(size)}" type="number" min="0" max="1000000" step="1" value="0"></td></tr>`).join('')||'<tr><td colspan="3" class="muted">No sizes configured for this colour.</td></tr>';prefillBulkRows()}function updateBulkChoices(){const prod=products.find(x=>String(x.id)===String(form.elements.productId.value));const colors=(prod?.colors||[]).map(c=>typeof c==='string'?c:(c.name||c.color||c.colour||'')).filter(Boolean);form.elements.color.innerHTML=colors.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('')||'<option value="">No colours configured</option>';renderBulkSizes()}form.elements.productId.addEventListener('change',updateBulkChoices);form.elements.color.addEventListener('change',renderBulkSizes);updateBulkChoices();form.onsubmit=async e=>{e.preventDefault();const f=e.currentTarget,fd=new FormData(f),enabled=fd.getAll('sizeEnabled');if(!enabled.length)return toast('Select at least one size.',true);const variants=enabled.map(size=>({size,sku:String(fd.get('sku_'+size)||''),quantity:Number(fd.get('qty_'+size)),expectedQuantity:inventoryRows.find(v=>String(v.productId)===String(fd.get('productId'))&&String(v.color).toLowerCase()===String(fd.get('color')).trim().toLowerCase()&&String(v.size).toLowerCase()===String(size).toLowerCase())?.quantity??null}));if(variants.some(v=>!Number.isInteger(v.quantity)||v.quantity<0||v.quantity>1000000))return toast('Enter whole-number quantities between 0 and 1,000,000.',true);try{const result=await api('/api/admin/inventory/bulk',{method:'POST',body:JSON.stringify({productId:fd.get('productId'),color:String(fd.get('color')).trim(),variants})});$('#modalHost').innerHTML='';toast(`${result.saved} size quantities saved successfully.`);await loadInventory();await loadProducts()}catch(err){toast(err.message,true)}}}

let banners=[];
async function loadBanners(){if(!currentUser?.isOwner)return;try{const d=await api('/api/admin/banners');banners=d.banners||[];renderBanners()}catch(e){toast(e.message,true)}}
function renderBanners(){const root=$('#bannerList');if(!root)return;root.innerHTML=banners.map(b=>`<article class="card" style="padding:0;overflow:hidden"><div style="height:125px;background:var(--surface2);overflow:hidden">${b.imageUrl?`<img src="${esc(b.imageUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" style="width:100%;height:100%;object-fit:cover">`:''}</div><div style="padding:15px"><div class="cardtitle"><div><h2>${esc(b.title)}</h2><p>${esc(b.subtitle||'No subtitle')}</p></div><span class="pill ${b.active?'good':'bad'}">${b.active?'Active':'Inactive'}</span></div><small class="muted">Order: ${Number(b.sortOrder)||0}</small><div class="table-actions" style="margin-top:12px"><button class="btn small editBanner" data-id="${esc(b.id)}">Edit</button><button class="btn small toggleBanner" data-id="${esc(b.id)}">${b.active?'Deactivate':'Activate'}</button><button class="btn small danger deleteBanner" data-id="${esc(b.id)}">Delete</button></div></div></article>`).join('')||'<p class="empty">No sales banners yet. Add your first promotion.</p>'}
function bannerModal(existing=null){if(!currentUser?.isOwner)return;$('#modalHost').innerHTML=`<div class="modalback"><section class="modal"><div class="modalhead"><h2>${existing?'Edit sales banner':'Create sales banner'}</h2><button class="btn" data-close>✕</button></div><form id="bannerForm" class="formgrid"><div class="formfield full"><label>Heading</label><input name="title" required maxlength="100" value="${esc(existing?.title||'')}"></div><div class="formfield full"><label>Supporting text</label><textarea name="subtitle" rows="2" maxlength="220">${esc(existing?.subtitle||'')}</textarea></div><div class="formfield full"><label>Background image URL (HTTPS, optional)</label><input name="imageUrl" type="url" placeholder="https://..." value="${esc(existing?.imageUrl||'')}"></div><div class="formfield"><label>Button text</label><input name="buttonText" maxlength="40" placeholder="SHOP NOW" value="${esc(existing?.buttonText||'')}"></div><div class="formfield"><label>Button link</label><input name="buttonUrl" maxlength="500" placeholder="#shop or https://..." value="${esc(existing?.buttonUrl||'')}"></div><div class="formfield"><label>Display order (lower first)</label><input name="sortOrder" type="number" min="0" max="10000" step="1" value="${Number(existing?.sortOrder)||0}"></div><div class="formfield"><label><input name="active" type="checkbox" style="min-width:auto" ${existing?.active!==false?'checked':''}> Show on storefront</label></div><div class="formfield full" style="display:flex;justify-content:end;gap:8px"><button type="button" class="btn" data-close>Cancel</button><button class="btn gold" type="submit">${existing?'Save changes':'Create banner'}</button></div></form></section></div>`;$('#modalHost').querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$('#modalHost').innerHTML='');$('#bannerForm').onsubmit=async e=>{e.preventDefault();const f=e.currentTarget,fd=new FormData(f),body={title:fd.get('title'),subtitle:fd.get('subtitle'),imageUrl:fd.get('imageUrl'),buttonText:fd.get('buttonText'),buttonUrl:fd.get('buttonUrl'),sortOrder:Number(fd.get('sortOrder')),active:f.elements.active.checked};try{await api(existing?'/api/admin/banners/'+encodeURIComponent(existing.id):'/api/admin/banners',{method:existing?'PATCH':'POST',body:JSON.stringify(body)});$('#modalHost').innerHTML='';toast(existing?'Banner updated.':'Banner created.');await loadBanners()}catch(err){toast(err.message,true)}}}
$('#bannerList').addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;const banner=banners.find(x=>x.id===b.dataset.id);if(!banner)return;if(b.classList.contains('editBanner'))return bannerModal(banner);try{if(b.classList.contains('toggleBanner'))await api('/api/admin/banners/'+encodeURIComponent(banner.id),{method:'PATCH',body:JSON.stringify({active:!banner.active})});else if(b.classList.contains('deleteBanner')){if(!confirm(`Delete banner “${banner.title}”?`))return;await api('/api/admin/banners/'+encodeURIComponent(banner.id),{method:'DELETE'})}toast('Banner updated.');await loadBanners()}catch(err){toast(err.message,true)}});

async function loadStaff(){
  try{
    const d=await api('/api/admin/staff');staff=d.staff||[];
    const owner=!!currentUser?.isOwner;
    $('#staffBody').innerHTML=staff.map(u=>`<tr>
      <td><strong>${esc(u.displayName)}</strong><br><span class="muted">@${esc(u.username)}</span></td>
      <td>${owner?`<select class="field staffRole" data-id="${esc(u.id)}"><option value="staff" ${u.role==='staff'?'selected':''}>Staff</option><option value="manager" ${u.role==='manager'?'selected':''}>Manager</option></select>`:esc(u.role)}</td>
      <td>${u.active?'<span class="pill good">Active</span>':'<span class="pill bad">Disabled</span>'}</td>
      <td>${esc(date(u.createdAt))}</td><td><div class="table-actions">
      ${owner?`<button class="btn small saveStaff" data-id="${esc(u.id)}">Save role</button><button class="btn small editPermissions" data-id="${esc(u.id)}">Permissions</button>`:''}
      <button class="btn small" data-password="${esc(u.id)}">Reset password</button>
      ${owner?`<button class="btn small ${u.active?'danger':''} toggleStaff" data-id="${esc(u.id)}">${u.active?'Disable':'Enable'}</button>`:''}
      </div></td></tr>`).join('')||'<tr><td colspan="5" class="empty">No team accounts available.</td></tr>';
  }catch(e){toast(e.message,true)}
}
$('#staffBody').addEventListener('click',async e=>{
  const b=e.target.closest('button');if(!b)return;
  const u=staff.find(x=>x.id===(b.dataset.id||b.dataset.password));if(!u)return;
  try{
    if(b.dataset.password){resetStaffPasswordModal(u);return}
    if(!currentUser?.isOwner)return;
    if(b.classList.contains('editPermissions')){permissionModal(u);return}
    if(b.classList.contains('saveStaff')){const role=$(`.staffRole[data-id="${CSS.escape(u.id)}"]`).value;await api('/api/admin/staff/'+encodeURIComponent(u.id),{method:'PATCH',body:JSON.stringify({role})});toast('Role updated.')}
    else if(b.classList.contains('toggleStaff')){await api('/api/admin/staff/'+encodeURIComponent(u.id),{method:'PATCH',body:JSON.stringify({active:!u.active})});toast('Account status updated.')}
    await loadStaff();
  }catch(err){toast(err.message,true)}
});
function resetStaffPasswordModal(user){
  $('#modalHost').innerHTML=`<div class="modalback"><section class="modal"><div class="modalhead"><h2>Reset password · ${esc(user.displayName)}</h2><button type="button" class="btn" data-close>✕</button></div>
  <form id="resetStaffPasswordForm" class="formgrid" autocomplete="off">
  <div class="formfield full"><label for="newStaffPassword">New password</label><input id="newStaffPassword" name="password" type="password" minlength="10" maxlength="128" required autocomplete="new-password"></div>
  <div class="formfield full"><label for="confirmStaffPassword">Confirm new password</label><input id="confirmStaffPassword" name="confirmPassword" type="password" minlength="10" maxlength="128" required autocomplete="new-password"></div>
  <p class="muted formfield full">The team member will be signed out of existing sessions after reset. Share the new password securely.</p>
  <div class="formfield full" style="display:flex;justify-content:end;gap:8px"><button type="button" class="btn" data-close>Cancel</button><button class="btn gold" type="submit">Update password</button></div>
  </form></section></div>`;
  $('#modalHost').querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$('#modalHost').innerHTML='');
  $('#newStaffPassword').focus();
  $('#resetStaffPasswordForm').onsubmit=async e=>{
    e.preventDefault();const form=e.currentTarget,password=form.elements.password.value,confirmPassword=form.elements.confirmPassword.value;
    if(password!==confirmPassword)return toast('New password and confirmation must match.',true);
    const submit=form.querySelector('[type=submit]');submit.disabled=true;
    try{await api('/api/admin/staff/'+encodeURIComponent(user.id)+'/reset-password',{method:'POST',body:JSON.stringify({password,confirmPassword})});form.reset();$('#modalHost').innerHTML='';toast('Password reset; previous sessions revoked.');await loadStaff();}
    catch(err){toast(err.message,true);}
    finally{submit.disabled=false}
  };
}
function staffModal(){if(!has('staff.manage'))return;$('#modalHost').innerHTML=`<div class="modalback"><section class="modal"><div class="modalhead"><h2>Add team member</h2><button class="btn" data-close>✕</button></div><form id="staffForm" class="formgrid"><div class="formfield"><label>Display name</label><input name="displayName" required minlength="2" maxlength="100"></div><div class="formfield"><label>Username</label><input name="username" required minlength="3" maxlength="60" pattern="[A-Za-z0-9._-]+"></div><div class="formfield"><label>Role</label><select name="role"><option value="staff">Staff</option><option value="manager">Manager</option></select></div><div class="formfield"><label>Temporary password (10+ characters)</label><input name="password" type="password" minlength="10" required autocomplete="new-password"></div><div class="formfield full"><p class="muted" style="font-size:12px;margin:0">Share the temporary password securely and ask the teammate to change it through an approved process. Do not reuse your owner password.</p></div><div class="formfield full" style="display:flex;flex-direction:row;justify-content:end;gap:8px"><button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn gold">Create account</button></div></form></section></div>`;$('#modalHost').querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$('#modalHost').innerHTML='');$('#staffForm').onsubmit=async e=>{e.preventDefault();const body=Object.fromEntries(new FormData(e.target).entries());try{await api('/api/admin/staff',{method:'POST',body:JSON.stringify(body)});$('#modalHost').innerHTML='';toast('Team member created.');await loadStaff()}catch(err){toast(err.message,true)}}}
const permissionLabels=[['dashboard.view','View dashboard'],['orders.view','View orders'],['invoices.issue','Manually issue and download invoices'],['orders.update','Update order status'],['orders.cancel','Cancel orders'],['orders.payment.receive','Record COD payment received'],['products.view','View products'],['products.manage','Manage products'],['customers.view','View customer profiles and order history'],['analytics.view','View analytics'],['audit.view','View activity log']];
function permissionModal(user){if(!currentUser?.isOwner)return;const selected=new Set(user.permissions||[]);$('#modalHost').innerHTML=`<div class="modalback"><section class="modal"><div class="modalhead"><h2>Permissions · ${esc(user.displayName)}</h2><button class="btn" data-close>✕</button></div><p class="notice">Only the owner can change staff permissions. Offers, coupon codes and staff-account management remain owner-only and cannot be delegated.</p><form id="permissionsForm" class="formgrid">${permissionLabels.map(([id,label])=>`<label class="formfield full" style="display:flex;align-items:center;gap:10px"><input type="checkbox" name="permission" value="${id}" ${selected.has(id)?'checked':''} style="min-width:auto">${label}</label>`).join('')}<div class="formfield full" style="display:flex;justify-content:end;gap:8px"><button type="button" class="btn" data-close>Cancel</button><button class="btn gold" type="submit">Save permissions</button></div></form></section></div>`;$('#modalHost').querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$('#modalHost').innerHTML='');$('#permissionsForm').onsubmit=async e=>{e.preventDefault();const permissions=[...e.target.querySelectorAll('input[name="permission"]:checked')].map(x=>x.value);try{await api('/api/admin/staff/'+encodeURIComponent(user.id),{method:'PATCH',body:JSON.stringify({permissions})});$('#modalHost').innerHTML='';toast('Permissions saved.');await loadStaff()}catch(err){toast(err.message,true)}}}
let offers=[];
async function loadOffers(){if(!currentUser?.isOwner)return;try{const d=await api('/api/admin/offers');offers=d.offers||[];$('#offersBody').innerHTML=offers.map(o=>`<tr><td><strong>${esc(o.title)}</strong><br><span class="muted">${o.visible?'Listed':'Code only'} · ${o.productId?'Product':'Cart'}<br>Created ${esc(date(o.createdAt))}</span></td><td><code>${esc(o.code)}</code> <button class="btn small copyOffer" data-code="${esc(o.code)}">Copy</button></td><td>${o.discountType==='percent'?`${Number(o.discountValue)}% off`:`${esc(money(o.discountValue))} off`}</td><td>Minimum ${esc(money(o.minimumSubtotal||0))}<br><span class="muted">${o.expiresAt?'Expires '+esc(date(o.expiresAt)):'No expiry'}</span></td><td>${o.active?'<span class="pill good">Active</span>':'<span class="pill bad">Inactive</span>'}<br><span class="muted">Used ${Number(o.usageCount||0)} time(s)</span></td><td><div class="table-actions"><button class="btn small editOffer" data-id="${esc(o.id)}">Edit</button><button class="btn small toggleOffer" data-id="${esc(o.id)}">${o.active?'Deactivate':'Activate'}</button><button class="btn small danger deleteOffer" data-id="${esc(o.id)}">Delete</button></div></td></tr>`).join('')||'<tr><td colspan="6" class="empty">No offers yet. Create your first coupon code.</td></tr>'}catch(e){toast(e.message,true)}}
function localOfferDate(value){const d=new Date(value);return new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,16)}
function offerModal(existing=null){if(!currentUser?.isOwner)return;$('#modalHost').innerHTML=`<div class="modalback"><section class="modal"><div class="modalhead"><h2>${existing?'Edit offer':'Create offer & coupon code'}</h2><button class="btn" data-close>✕</button></div><form id="offerForm" class="formgrid"><div class="formfield full"><label>Offer title</label><input name="title" required minlength="2" maxlength="100" placeholder="Launch offer" value="${esc(existing?.title||'')}"></div><div class="formfield"><label>Coupon code</label><div style="display:flex;gap:6px"><input id="offerCode" name="code" required minlength="3" maxlength="32" pattern="[A-Za-z0-9_-]+" placeholder="AERLON10" value="${esc(existing?.code||'')}" ${existing?'readonly':''} style="flex:1">${existing?'':'<button type="button" class="btn" id="generateOfferCode">Generate</button>'}</div></div><div class="formfield"><label>Discount type</label><select name="discountType"><option value="percent" ${existing?.discountType==='percent'?'selected':''}>Percentage (%)</option><option value="fixed" ${existing?.discountType==='fixed'?'selected':''}>Fixed amount (₹)</option></select></div><div class="formfield"><label>Discount value</label><input name="discountValue" type="number" min="1" step="1" required value="${esc(existing?.discountValue??'')}"></div><div class="formfield"><label>Minimum cart subtotal (₹)</label><input name="minimumSubtotal" type="number" min="0" step="1" value="${esc(existing?.minimumSubtotal??0)}" required></div><div class="formfield full"><label for="offerScope">Discount applies to</label><select id="offerScope" name="productId"><option value="">Entire cart</option>${existing?.productId&&!products.some(p=>String(p.id)===existing.productId)?'<option selected value="'+esc(existing.productId)+'">Previously selected product</option>':''}${products.map(p=>`<option value="${esc(p.id)}" ${String(p.id)===existing?.productId?'selected':''}>${esc(p.name)} · ${esc(p.id)}</option>`).join('')}</select></div><div class="formfield full"><label><input type="checkbox" name="visible" style="width:auto" ${existing?.visible?'checked':''}> Show on product page and checkout</label><small>Only active offers within their dates are listed. Hidden codes still work at checkout.</small></div><div class="formfield"><label>Starts at (optional)</label><input name="startsAt" type="datetime-local" value="${existing?.startsAt?esc(localOfferDate(existing.startsAt)): ''}"></div><div class="formfield"><label>Expires at (optional)</label><input name="expiresAt" type="datetime-local" value="${existing?.expiresAt?esc(localOfferDate(existing.expiresAt)): ''}"></div><div class="formfield full" style="display:flex;justify-content:end;gap:8px"><button type="button" class="btn" data-close>Cancel</button><button class="btn gold" type="submit">${existing?'Save changes':'Create offer'}</button></div></form></section></div>`;$('#modalHost').querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$('#modalHost').innerHTML='');if(!existing)$('#generateOfferCode').onclick=()=>{const bytes=new Uint8Array(9);crypto.getRandomValues(bytes);$('#offerCode').value='AER'+[...bytes].map(v=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[v%32]).join('')};$('#offerForm').onsubmit=async e=>{e.preventDefault();const body=Object.fromEntries(new FormData(e.target).entries());body.code=body.code.toUpperCase().replace(/\s+/g,'');body.discountValue=Number(body.discountValue);body.minimumSubtotal=Number(body.minimumSubtotal);body.visible=body.visible==='on';for(const key of ['startsAt','expiresAt'])if(body[key])body[key]=new Date(body[key]).toISOString();else body[key]=null;try{await api(existing?('/api/admin/offers/'+encodeURIComponent(existing.id)):'/api/admin/offers',{method:existing?'PATCH':'POST',body:JSON.stringify(existing?{visible:body.visible,productId:body.productId,title:body.title,discountType:body.discountType,discountValue:body.discountValue,minimumSubtotal:body.minimumSubtotal,startsAt:body.startsAt,expiresAt:body.expiresAt}:body)});$('#modalHost').innerHTML='';toast(existing?'Offer updated.':'Offer and coupon created.');await loadOffers()}catch(err){toast(err.message,true)}}}
$('#offersBody').addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;try{if(b.classList.contains('copyOffer')){await navigator.clipboard.writeText(b.dataset.code);toast('Coupon code copied.');return}const offer=offers.find(o=>o.id===b.dataset.id);if(!offer)return;if(b.classList.contains('editOffer')){offerModal(offer);return}else if(b.classList.contains('toggleOffer'))await api('/api/admin/offers/'+encodeURIComponent(offer.id),{method:'PATCH',body:JSON.stringify({active:!offer.active})});else if(b.classList.contains('deleteOffer')){if(!confirm(`Delete coupon ${offer.code}?`))return;await api('/api/admin/offers/'+encodeURIComponent(offer.id),{method:'DELETE'})}toast('Offer updated.');await loadOffers()}catch(err){toast(err.message,true)}});
async function loadAudit(){try{const d=await api('/api/admin/audit');$('#auditList').innerHTML=(d.events||[]).map(a=>`<div class="audititem"><strong>${esc(a.action)} · ${esc(a.actor)} <span class="pill">${esc(a.role)}</span></strong><p>${esc(date(a.at))} · ${esc(JSON.stringify(a.details||{}))}</p></div>`).join('')||'<p class="muted">No activity recorded yet.</p>'}catch(e){toast(e.message,true)}}
function showLoginScreen() {
  $('#sessionRestore').classList.add('hidden');
  $('#loginScreen').classList.remove('hidden');
}
function sessionRestoreState(failed=false) {
  $('#loginScreen').classList.add('hidden');
  $('#sessionRestore').classList.remove('hidden');
  $('#sessionRestoreTitle').textContent=failed?'Unable to verify session.':'Restoring your session.';
  $('#sessionRestoreMessage').textContent=failed?'Check your connection and try again, or sign in.':'Checking your secure access…';
  $('#sessionRestoreProgress').classList.toggle('hidden',failed);
  $('#sessionRetry').classList.toggle('hidden',!failed);
}
async function checkLogin() {
  const attempt = ++loginAttempt;
  sessionRestoreState();
  try {
    const me = await api('/api/admin/me');
    await workspaceReady;
    if (attempt !== loginAttempt) return;
    if (me.authenticated) showApp(me);
    else if (me.authenticated === false) showLoginScreen();
    else sessionRestoreState(true);
  } catch (error) {
    if (attempt !== loginAttempt) return;
    if (error.status === 401) showLoginScreen();
    else sessionRestoreState(true);
  }
}
$('#sessionRetry').addEventListener('click',checkLogin);
$('#sessionSignIn').addEventListener('click',()=>{
  loginAttempt++;
  clearTimeout(sessionTimer);
  sessionDeadline=0;
  showLoginScreen();
});
checkLogin();
const announcementEditor=window.AerlonAnnouncement?.editor($('#headerSettingsForm'));
async function loadHeaderSettings(){if(!currentUser?.isOwner)return;try{const d=await api('/api/admin/storefront/header');const h=d.header||{};const f=$('#headerSettingsForm');if(!f)return;for(const key of ['announcement','brandText','tagline','logoUrl'])f.elements[key].value=h[key]||'';f.elements.showAnnouncement.checked=h.showAnnouncement!==false;announcementEditor?.load(h);f.elements.showTagline.checked=h.showTagline!==false}catch(e){toast(e.message,true)}}
$('#headerSettingsForm')?.addEventListener('submit',async e=>{e.preventDefault();const f=e.currentTarget;if(!announcementEditor)return toast('Refresh this page to load the announcement editor.',true);
const body={announcement:f.elements.announcement.value.trim(),announcementHighlights:announcementEditor.selection(),brandText:f.elements.brandText.value,tagline:f.elements.tagline.value,logoUrl:f.elements.logoUrl.value,showAnnouncement:f.elements.showAnnouncement.checked,showTagline:f.elements.showTagline.checked};try{await api('/api/admin/storefront/header',{method:'PUT',body:JSON.stringify(body)});announcementEditor.saved();toast('Storefront header settings saved. Refresh the storefront to see the changes.')}catch(err){toast(err.message,true)}});

let footerColumnsDraft=[];
function renderFooterColumns(){
  const host=$('#footerColumnsEditor');if(!host)return;
  host.innerHTML=footerColumnsDraft.map((column,index)=>`<section class="footer-column-card" data-footer-column="${index}"><div class="footer-column-head"><input data-footer-column-title="${index}" maxlength="50" aria-label="Column heading" value="${esc(column.title||'')}"><button type="button" class="btn danger small" data-footer-remove-column="${index}" aria-label="Remove column">Remove</button></div><div>${(column.links||[]).map((link,linkIndex)=>`<div class="footer-link-row"><input data-footer-link-label="${index}:${linkIndex}" maxlength="60" aria-label="Link label" placeholder="Link label" value="${esc(link.label||'')}"><input data-footer-link-url="${index}:${linkIndex}" maxlength="1200" aria-label="Link URL or TRACK" placeholder="https://... or #section or TRACK" value="${esc(link.action==='track'?'TRACK':(link.url||''))}"><button type="button" class="btn danger small" data-footer-remove-link="${index}:${linkIndex}" aria-label="Remove link">×</button></div>`).join('')}</div><div class="footer-column-actions"><button type="button" class="btn small" data-footer-add-link="${index}" ${column.links.length>=12?'disabled':''}>＋ Add link</button><span class="muted">${column.links.length}/12 links</span></div></section>`).join('')||'<p class="empty">No footer columns yet. Add a column to begin.</p>';
}
$('#footerColumnsEditor')?.addEventListener('input',event=>{
  const el=event.target;
  if(el.dataset.footerColumnTitle!==undefined){const i=Number(el.dataset.footerColumnTitle);if(footerColumnsDraft[i])footerColumnsDraft[i].title=el.value;return;}
  if(el.dataset.footerLinkLabel!==undefined||el.dataset.footerLinkUrl!==undefined){const key=(el.dataset.footerLinkLabel??el.dataset.footerLinkUrl).split(':').map(Number);const [i,j]=key;if(!footerColumnsDraft[i]?.links?.[j])return;if(el.dataset.footerLinkLabel!==undefined)footerColumnsDraft[i].links[j].label=el.value;else{const value=el.value.trim();footerColumnsDraft[i].links[j]=value.toUpperCase()==='TRACK'?{...footerColumnsDraft[i].links[j],action:'track',url:''}:{...footerColumnsDraft[i].links[j],action:'',url:el.value};}}
});
$('#footerColumnsEditor')?.addEventListener('click',event=>{
  const button=event.target.closest('button');if(!button)return;
  if(button.dataset.footerAddLink!==undefined){const i=Number(button.dataset.footerAddLink);if(footerColumnsDraft[i]&&footerColumnsDraft[i].links.length<12)footerColumnsDraft[i].links.push({label:'',url:''});renderFooterColumns();return;}
  if(button.dataset.footerRemoveLink!==undefined){const [i,j]=button.dataset.footerRemoveLink.split(':').map(Number);footerColumnsDraft[i]?.links.splice(j,1);renderFooterColumns();return;}
  if(button.dataset.footerRemoveColumn!==undefined){const i=Number(button.dataset.footerRemoveColumn);footerColumnsDraft.splice(i,1);renderFooterColumns();}
});
$('#addFooterColumn')?.addEventListener('click',()=>{if(footerColumnsDraft.length>=4)return toast('You can add up to 4 footer columns.',true);footerColumnsDraft.push({id:`column-${Date.now()}`,title:'NEW COLUMN',links:[]});renderFooterColumns();});
async function loadFooterSettings(){
  if(!currentUser?.isOwner)return;
  try{
    const data=await api('/api/admin/storefront/footer');const f=$('#footerSettingsForm');if(!f)return;const d=data.footer||{};
    for(const key of ['brandText','tagline','intro','logoUrl','newsletterKicker','newsletterTitle','newsletterDescription','newsletterButtonText','newsletterConsentText','copyrightText'])f.elements[key].value=d[key]||'';
    for(const key of ['enabled','showBrand','showTagline','showIntro','newsletterEnabled','trustEnabled','backToTopEnabled'])f.elements[key].checked=d[key]!==false;
    for(const key of ['instagram','facebook','youtube','pinterest','x','whatsapp'])f.elements[key].value=d.socials?.[key]||'';
    (d.trustItems||[]).forEach((value,index)=>{if(f.elements[`trustItem${index}`])f.elements[`trustItem${index}`].value=value||''});
    footerColumnsDraft=Array.isArray(d.columns)?d.columns.map(c=>({id:c.id,title:c.title,links:(c.links||[]).map(l=>({...l}))})):[];renderFooterColumns();
  }catch(error){toast(error.message,true)}
}
$('#footerSettingsForm')?.addEventListener('submit',async event=>{
  event.preventDefault();const f=event.currentTarget;const submit=$('#saveFooterSettings');submit.disabled=true;
  const body={enabled:f.elements.enabled.checked,showBrand:f.elements.showBrand.checked,brandText:f.elements.brandText.value,tagline:f.elements.tagline.value,intro:f.elements.intro.value,logoUrl:f.elements.logoUrl.value,showTagline:f.elements.showTagline.checked,showIntro:f.elements.showIntro.checked,socials:{instagram:f.elements.instagram.value,facebook:f.elements.facebook.value,youtube:f.elements.youtube.value,pinterest:f.elements.pinterest.value,x:f.elements.x.value,whatsapp:f.elements.whatsapp.value},columns:footerColumnsDraft,newsletterEnabled:f.elements.newsletterEnabled.checked,newsletterKicker:f.elements.newsletterKicker.value,newsletterTitle:f.elements.newsletterTitle.value,newsletterDescription:f.elements.newsletterDescription.value,newsletterButtonText:f.elements.newsletterButtonText.value,newsletterConsentText:f.elements.newsletterConsentText.value,trustEnabled:f.elements.trustEnabled.checked,trustItems:[f.elements.trustItem0.value,f.elements.trustItem1.value,f.elements.trustItem2.value],copyrightText:f.elements.copyrightText.value,backToTopEnabled:f.elements.backToTopEnabled.checked};
  try{const saved=await api('/api/admin/storefront/footer',{method:'PUT',body:JSON.stringify(body)});footerColumnsDraft=saved.footer.columns;renderFooterColumns();toast('Footer settings saved. Refresh the storefront to see the changes.');}catch(error){toast(error.message,true)}finally{submit.disabled=false;}
});


$('#newsletterCampaign')?.addEventListener('submit',async event=>{
  event.preventDefault();if(!currentUser?.isOwner)return;
  const form=event.currentTarget,button=form.querySelector('button[type=submit]'),status=$('#newsletterCampaignStatus');
  if(!confirm('Send this email to the next batch of opted-in subscribers?'))return;
  button.disabled=true;status.textContent='Sending…';
  try{const result=await api('/api/admin/newsletter/send',{method:'POST',body:JSON.stringify({subject:form.elements.subject.value,message:form.elements.message.value,confirmed:form.elements.confirmed.checked})});
    status.textContent=result.sent+' accepted by mail provider; '+result.failed+' failed or uncertain; '+result.remaining+' remaining. '+(result.remaining?'Send next batch to continue.':'No remaining recipients for this message.');await loadNewsletterDeliveries();
  }catch(error){status.textContent=error.message;}finally{button.disabled=false;form.elements.confirmed.checked=false;}
});
async function loadNewsletterDeliveries(refresh=false){
  if(!currentUser?.isOwner)return;
  const button=$('#refreshNewsletterDeliveries'),status=$('#newsletterDeliveryStatus'),body=$('#newsletterDeliveryBody');
  if(!body)return;
  if(refresh){button.disabled=true;status.textContent='Checking the mail provider…';}
  try{
    if(refresh){const r=await api('/api/admin/newsletter/deliveries/refresh',{method:'POST'});status.textContent=r.warning||r.checked+' delivery record(s) checked.';}
    const result=await api('/api/admin/newsletter/deliveries');
    const labels={accepted:'Accepted · awaiting confirmation',sent:'Sent · awaiting confirmation',smtp_accepted:'SMTP accepted · unverified',delivered:'Delivered to mail server',opened:'Opened',clicked:'Link clicked',delivery_delayed:'Delivery delayed',bounced:'Bounced',complained:'Spam complaint',suppressed:'Suppressed',queued:'Queued',scheduled:'Scheduled',failed:'Failed',canceled:'Cancelled',unknown:'Status unavailable'};
    const reasons={rate_limited:'Provider rate limit',provider_authorization:'Provider authorization failed',provider_unavailable:'Provider unavailable',provider_rejected:'Provider rejected request',recipient_rejected:'Recipient rejected',delivery_uncertain:'Delivery uncertain'};
    body.replaceChildren();
    for(const item of result.deliveries||[]){const tr=document.createElement('tr');const label=item.status==='failed'?(reasons[item.failure_reason]||'Failed or uncertain'):item.status==='sending'?'Sending or uncertain':(labels[item.provider_event]||'Accepted · delivery unverified');for(const value of [item.email,label,date(item.created_at)]){const td=document.createElement('td');td.textContent=value;tr.append(td);}body.append(tr);}
    if(!body.children.length)body.innerHTML='<tr><td colspan="3" class="empty">No newsletter deliveries yet.</td></tr>';
  }catch(error){status.textContent=error.message;}finally{button.disabled=false;}
}
$('#refreshNewsletterDeliveries')?.addEventListener('click',()=>loadNewsletterDeliveries(true));
let footerSubscribersCache=[];
async function loadFooterSubscribers(){
  if(!currentUser?.isOwner)return;
  const body=$('#footerSubscribersBody');if(body)body.innerHTML='<tr><td colspan="3" class="empty">Loading subscribers…</td></tr>';
  try{
    const data=await api('/api/admin/newsletter/subscribers');footerSubscribersCache=Array.isArray(data.subscribers)?data.subscribers:[];
    if(body)body.innerHTML=footerSubscribersCache.map(item=>`<tr><td>${esc(item.email)}</td><td><span class="pill ${item.status==='subscribed'?'good':'muted'}">${esc(item.status)}</span></td><td>${esc(date(item.consentAt))}</td></tr>`).join('')||'<tr><td colspan="3" class="empty">No newsletter subscribers yet.</td></tr>';
    $('#exportFooterSubscribers').disabled=!footerSubscribersCache.length;
  }catch(error){if(body)body.innerHTML=`<tr><td colspan="3" class="empty">${esc(error.message)}</td></tr>`;toast(error.message,true)}
}
$('#loadFooterSubscribers')?.addEventListener('click',loadFooterSubscribers);
$('#exportFooterSubscribers')?.addEventListener('click',()=>{
  if(!footerSubscribersCache.length)return;
  const quote=value=>'"'+String(value??'').replace(/"/g,'""')+'"';
  const rows=[['Email','Status','Consent date'],...footerSubscribersCache.map(item=>[item.email,item.status,item.consentAt])];
  const csv='\uFEFF'+rows.map(row=>row.map(quote).join(',')).join('\r\n');
  const blob=new Blob([csv],{type:'text/csv;charset=utf-8;'});const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download='AERLON-newsletter-subscribers.csv';document.body.appendChild(link);link.click();link.remove();URL.revokeObjectURL(url);
});

let movementCursor=null;
async function loadStockActivity(append=false){
  const host=$('#stockActivity'),more=$('#stockActivityMore');if(!host)return;
  try{
    const d=await api('/api/admin/inventory/movements'+(append&&movementCursor?'?before='+encodeURIComponent(movementCursor):''));
    if(!append)host.innerHTML='<table><thead><tr><th>When</th><th>Variant</th><th>Change</th><th>Reason</th><th>Actor</th><th>Order</th></tr></thead><tbody></tbody></table>';
    const body=host.querySelector('tbody');
    for(const row of d.movements||[]){const tr=document.createElement('tr');for(const value of [date(row.created_at),row.product_id+' · '+row.color+' · '+row.size,(row.delta>0?'+':'')+row.delta+' ('+row.before_quantity+' → '+row.after_quantity+')',row.reason,row.actor,row.order_id||'—']){const td=document.createElement('td');td.textContent=value;tr.append(td);}body.append(tr);}
    movementCursor=d.next;more.classList.toggle('hidden',!movementCursor);
  }catch(e){toast(e.message,true);}
}
$('#stockActivityRefresh')?.addEventListener('click',()=>loadStockActivity());
$('#stockActivityMore')?.addEventListener('click',()=>loadStockActivity(true));
function restockQuery(){return new URLSearchParams({productId:$('#restockProductFilter')?.value||''}).toString();}
$('#restockProductFilter')?.addEventListener('change',()=>{$('#restockCsv').href='/api/admin/inventory/restock-requests?format=csv&'+restockQuery();$('#restockRequests').replaceChildren();});
$('#restockRequestsLoad')?.addEventListener('click',async()=>{
 if(!currentUser?.isOwner)return;
 try{const d=await api('/api/admin/inventory/restock-requests?'+restockQuery()),host=$('#restockRequests');host.innerHTML='<table><thead><tr><th>Product</th><th>Colour</th><th>Size</th><th>Email</th><th>Requested</th></tr></thead><tbody></tbody></table>';const body=host.querySelector('tbody');for(const row of d.requests||[]){const tr=document.createElement('tr');for(const value of [row.product_name,row.color,row.size,row.email,date(row.created_at)]){const td=document.createElement('td');td.textContent=value;tr.append(td);}body.append(tr);}if(!d.requests?.length)host.textContent='No pending restock requests.';}catch(e){toast(e.message,true);}
});

$('#ordersBody').addEventListener('click',async e=>{
 const button=e.target.closest('.restoreStock');if(!button)return;
 const id=button.dataset.id;button.disabled=true;
 try{
   const data=await api('/api/admin/orders/'+encodeURIComponent(id)+'/stock-restoration');
   const rows=(data.reservations||[]).filter(v=>v.remaining>0);
   if(!rows.length)return toast('No remaining units to restore.');
   const operationId=crypto.randomUUID();
   $('#modalHost').innerHTML='<div class="modalback"><section class="modal"><div class="modalhead"><h2>Receive stock · '+esc(id)+'</h2><button class="btn" data-close>×</button></div><form id="returnStockForm" class="formgrid"><div class="formfield full"><label>Reason</label><select name="reason"><option value="partial_cancellation">Partial cancellation before dispatch</option><option value="return_received">Customer return received</option><option value="rto_received">RTO received</option></select></div>'+rows.map(row=>'<div class="formfield full"><label>'+esc(row.item?.name||'Reserved item')+' · '+esc(row.item?.color||'')+' · '+esc(row.item?.size||'')+' (remaining '+row.remaining+')</label><input type="number" name="line_'+row.lineIndex+'" min="0" max="'+row.remaining+'" step="1" value="0" required></div>').join('')+'<div class="formfield full"><label><input type="checkbox" name="confirmed" required> I confirm these units are physically available and sellable. Refunds are handled separately.</label></div><button class="btn gold" type="submit">Restore selected units</button></form></section></div>';
   $('#modalHost').querySelector('[data-close]').onclick=()=>$('#modalHost').innerHTML='';
   $('#returnStockForm').onsubmit=async event=>{
     event.preventDefault();const form=event.currentTarget,submit=form.querySelector('[type="submit"]'),items=rows.map(row=>({lineIndex:row.lineIndex,quantity:Number(form.elements['line_'+row.lineIndex].value)})).filter(row=>row.quantity>0);
     if(!items.length)return toast('Enter at least one quantity.',true);
     submit.disabled=true;
     try{const result=await api('/api/admin/orders/'+encodeURIComponent(id)+'/restore-stock',{method:'POST',body:JSON.stringify({operationId,reason:form.elements.reason.value,confirmed:form.elements.confirmed.checked,items})});toast(result.restored+' units restored.');$('#modalHost').innerHTML='';await refreshAll();}catch(error){toast(error.message,true);submit.disabled=false;}
   };
 }catch(error){toast(error.message,true);}finally{button.disabled=false;}
});

$('#inventoryBody').addEventListener('click',e=>{
 const button=e.target.closest('.adjustInventory');if(!button)return;
 const row=inventoryRows.find(v=>v.id===button.dataset.id);if(!row)return;
 const requestId=crypto.randomUUID();
 $('#modalHost').innerHTML='<div class="modalback"><section class="modal"><div class="modalhead"><h2>Adjust stock</h2><button type="button" class="btn" data-close>×</button></div><p>'+esc(row.productName)+' · '+esc(row.color)+' · '+esc(row.size)+' | Current: '+Number(row.quantity)+'</p><form id="adjustStockForm" class="formgrid"><div class="formfield"><label>Units to add or subtract</label><input type="number" name="delta" min="-1000000" max="1000000" step="1" required></div><div class="formfield"><label>Reason</label><input name="reason" maxlength="160" required></div><button type="submit" class="btn gold">Save adjustment</button></form></section></div>';
 $('#modalHost').querySelector('[data-close]').onclick=()=>$('#modalHost').innerHTML='';
 $('#adjustStockForm').onsubmit=async event=>{
   event.preventDefault();const form=event.currentTarget,submit=form.querySelector('[type="submit"]'),delta=Number(form.elements.delta.value),reason=form.elements.reason.value.trim();
   if(!Number.isSafeInteger(delta)||!delta||!reason)return toast('Enter units and a reason.',true);
   submit.disabled=true;
   try{const result=await api('/api/admin/inventory/'+encodeURIComponent(row.id)+'/adjust',{method:'POST',body:JSON.stringify({requestId,delta,reason})});toast('Current stock: '+result.quantity);$('#modalHost').innerHTML='';await loadInventory();}catch(error){toast(error.message,true);submit.disabled=false;}
 };
});
