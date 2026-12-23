const wishKey = 'aerlon_wishlist_v1';
const byId = id => document.getElementById(id);
const grid = byId('grid');
const statusLine = byId('status');
let catalogue = [];
let account = false;
let remoteIds = new Set();
let removing = false;
let loadVersion = 0;
let syncPending = false;

function deviceIds() {
  const raw = localStorage.getItem(wishKey) ?? localStorage.getItem('modecraft_wishlist_v1');
  try {
    const ids = JSON.parse(raw);
    return Array.isArray(ids) ? ids.map(String) : [];
  } catch { return []; }
}

async function request(path, method = 'GET') {
  const response = await fetch(path, {method, cache:'no-store', signal:AbortSignal.timeout(25000)});
  if (!response.ok) throw new Error('Request failed');
  return response.json();
}

async function removeIds(ids) {
  if (removing || syncPending) return;
  removing = true;
  grid.inert = true;
  byId('clear').disabled = true;
  try {
    for (const id of ids) {
      if (account) await request('/api/wishlist/' + encodeURIComponent(id), 'DELETE');
      localStorage.setItem(wishKey, JSON.stringify(deviceIds().filter(saved => saved !== id)));
      remoteIds.delete(id);
    }
    statusLine.textContent = '';
  } catch {
    statusLine.textContent = 'Some styles could not be removed. Please try again.';
  } finally {
    removing = false;
    grid.inert = false;
    byId('clear').disabled = false;
    render();
    (grid.querySelector('.remove') || document.querySelector('#empty a')).focus();
  }
}

function variantOptions(product) {
  const inventory = product.inventoryVariants || [];
  const configured = product.colors?.length ? product.colors : product.colours;
  const colors = configured?.length ? configured.map(c => typeof c === 'string' ? c : c.name || c.color || c.colour)
    : inventory.length ? [...new Set(inventory.map(v => v.color))] : ['Black','White','Grey','Charcoal','Navy Blue'];
  const options = [];
  for (const color of colors.filter(Boolean)) {
    const linked = product.colorVariants?.[color];
    const source = linked ? catalogue.find(p => p.id === String(linked)) : product;
    if (!source || source.active===false) continue;
    const stock = source.inventoryVariants || [];
    const sizeMap = source.sizesByColor || {};
    const key = Object.keys(sizeMap).find(k => k.toLowerCase() === color.toLowerCase());
    const sizes = stock.length ? stock.filter(v => String(v.color).toLowerCase() === color.toLowerCase() && Number(v.quantity) > 0).map(v => v.size)
      : sizeMap[key] || ['XS','S','M','L','XL','XXL','XXXL','Free Size','One Size'];
    if(!stock.length && source.stock!=null && Number(source.stock)<=0)continue;
    for (const size of orderProductSizes(new Set(sizes))) options.push({color,size:String(size),source});
  }
  return options;
}

function createCard(product) {
  const card = byId('item').content.firstElementChild.cloneNode(true);
  const url = '/?product=' + encodeURIComponent(product.id);
  const photo = card.querySelector('.photo');
  const image = photo.querySelector('img');
  photo.href = url;
  photo.setAttribute('aria-label', 'View ' + product.name);
  const title = card.querySelector('h2 a');
  title.href = url;
  title.textContent = product.name;
  const select = card.querySelector('select');
  select.setAttribute('aria-label', 'Colour and size for ' + product.name);
  const options = variantOptions(product);
  const multipleColors = new Set(options.map(v => v.color)).size > 1;
  select.add(new Option(multipleColors?'Choose colour & size':'Choose size','',true,true));
  select.options[0].disabled=true;
  select.required=true;
  const buy = card.querySelector('.buy');
  options.forEach(({color,size}, index) => select.add(new Option(multipleColors ? color + ' · ' + size : size, String(index))));
  const update = () => {
    buy.disabled=!options[select.value];
    const source = options[select.value]?.source || product;
    image.alt=source.name||product.name;
    catalogueThumbnail(image,source);
    card.querySelector('.pricing').replaceChildren(makePriceElement(source));
  };
  select.onchange = update;
  update();
  if (!options.length) {
    select.closest('label').hidden = true;
    buy.textContent = product.inventoryState === 'unavailable' ? 'Checking stock' : 'Sold out';
    buy.disabled = true;
  }
  buy.onclick = () => {
    if(!options[select.value])return;
    const {color,size} = options[select.value];
    try {
      sessionStorage.setItem('aerlon_wishlist_selection', JSON.stringify({id:product.id,color,size}));
      location.assign(url + '&panel=wishlist-bag');
    } catch { location.assign(url); }
  };
  card.querySelector('.remove').onclick = () => removeIds([product.id]);
  return card;
}

function render() {
  const ids = [...new Set([...deviceIds(), ...remoteIds])];
  const items = ids.map(id => catalogue.find(p => p.id === id)).filter(Boolean);
  grid.replaceChildren(...items.map(createCard));
  grid.querySelectorAll('.remove').forEach(button => {button.disabled=syncPending;});
  byId('clear').disabled=syncPending;
  const count = items.length;
  const noun = count === 1 ? 'Item' : 'Items';
  byId('savedItemsCount').textContent = count + ' Saved ' + noun;
  byId('summaryCount').textContent = count + ' ' + noun + ' in Wishlist';
  document.querySelector('.summary').hidden = !count;
  byId('empty').hidden = !!count;
  byId('clear').hidden = !count;
  byId('clear').onclick = () => {
    if (window.confirm('Remove all saved items from your wishlist?')) removeIds(ids);
  };
}

async function loadWishlist() {
  const version = ++loadVersion;
  byId('retry').hidden = true;
  account = false;
  remoteIds = new Set();
  syncPending = true;
  grid.replaceChildren();
  byId('clear').disabled=true;
  const cloud = request('/api/auth/me').then(async session => ({
    account:Boolean(session.authenticated),
    items:session.authenticated ? (await request('/api/wishlist')).wishlist : []
  })).catch(()=>null);
  try {
    const data = await request('/api/products');
    if (version !== loadVersion) return;
    catalogue = catalogueProducts(data.products);
    statusLine.textContent = 'Checking saved items…';
    render();
    const session = await cloud;
    if (version !== loadVersion) return;
    if (session && Array.isArray(session.items)) {
      account = session.account;
      remoteIds = new Set(session.items.map(p => String(p.id)));
      syncPending = false;
    }
    const retryStock=catalogue.some(p=>p.inventoryState==="unavailable");
    statusLine.textContent = syncPending ? 'Showing items saved on this device. Retry to sync your account or remove items.'
      : retryStock ? 'Availability is temporarily unknown. Retry to check stock.' : '';
    byId('retry').hidden = !syncPending && !retryStock;
    render();
  } catch {
    if (version !== loadVersion) return;
    statusLine.textContent = 'Your wishlist could not be loaded.';
    byId('retry').hidden = false;
  }
}
byId('retry').onclick = loadWishlist;
window.addEventListener('storage', event => { if (event.key === wishKey) loadWishlist(); });
window.addEventListener('pageshow', loadWishlist);
