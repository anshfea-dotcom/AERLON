(() => {
  const groups = [
    ['Homepage slideshow', [['slide-1','Slide 1'],['slide-2','Slide 2'],['slide-3','Slide 3']]]
  ];
  async function optimise(file) {
    if (!file || !['image/jpeg','image/png','image/webp'].includes(file.type)) throw Error('Choose a JPG, PNG or WebP photo.');
    if (file.size > 20 * 1024 * 1024) throw Error('Choose a photo smaller than 20 MB.');
    const image = await createImageBitmap(file);
    try {
      const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.8));
      if (!blob || blob.type !== 'image/webp' || blob.size > 1048576) throw Error('Try a smaller photo or another browser.');
      return blob;
    } finally { image.close(); }
  }
  for (const [group, slots] of groups) {
    const section = document.createElement('div');
    section.className = 'media-group';
    const title = document.createElement('h2');
    title.textContent = group;
    const grid = document.createElement('div');
    grid.className = 'media-grid';
    section.append(title, grid);
    document.querySelector('#imageEditor').append(section);
    for (const [slot,label] of slots) {
      const card = document.createElement('article');
      card.className = 'media-card';
      card.innerHTML = `<img alt="${label} preview" loading="lazy"><div><h3>${label}</h3>
        <label for="file-${slot}">Choose replacement photo</label>
        <input type="file" id="file-${slot}" accept="image/jpeg,image/png,image/webp">
        <div class="actions"><button type="button" class="btn gold" disabled>Save photo</button>
        <button type="button" class="btn">Restore original</button></div><small role="status"></small></div>`;
      grid.append(card);
      const preview = card.querySelector('img'), input = card.querySelector('input');
      const [save,restore] = card.querySelectorAll('button');
      const status = card.querySelector('small');
      const url = '/storefront-images/' + slot;
      let pending, objectURL;
      preview.src = url;
      function clearPreview() {
        if (objectURL) URL.revokeObjectURL(objectURL);
        objectURL = null;
        pending = null;
        save.disabled = true;
      }
      input.onchange = async () => {
        clearPreview();
        preview.src = url;
        if (!input.files.length) { status.textContent = ''; return; }
        input.disabled = restore.disabled = true;
        try {
          pending = await optimise(input.files[0]);
          objectURL = URL.createObjectURL(pending);
          preview.src = objectURL;
          save.disabled = false;
          status.textContent = 'Preview ready. Save to publish.';
        } catch (e) { status.textContent = e.message; }
        finally { input.disabled = restore.disabled = false; }
      };
      async function publish(reset) {
        if (reset && !confirm('Restore the original photo for '+label+'?')) return;
        input.disabled = save.disabled = restore.disabled = true;
        try {
          await api('/api/admin/storefront/images/'+slot, reset ? {method:'DELETE'} :
            {method:'PUT', headers:{'Content-Type':'image/webp'}, body:pending});
          clearPreview();
          input.value = '';
          preview.src = url+'?v='+Date.now();
          status.textContent = reset ? 'Original photo restored.' : 'Photo is live.';
        } catch (e) { status.textContent = e.message; }
        finally { input.disabled = restore.disabled = false; save.disabled = !pending; }
      }
      save.onclick = () => publish(false);
      restore.onclick = () => publish(true);
    }
  }

  // The existing homepage images page also manages the current storefront's
  // collection section. Keep old editorial files intact; only this new config
  // determines cards after the owner explicitly saves it.
  const manager=document.createElement('section');
  manager.className='card collection-editor';
  manager.id='collectionEditor';
  manager.innerHTML='<div class="cardtitle"><div><h2>Shop by Collection</h2><p>Manage the existing storefront collection cards. Keep automatic product photos or upload a custom cover.</p></div><button type="button" id="collectionAdd" class="btn small gold" disabled>＋ Add collection</button></div><div id="collectionEditorRows" class="collection-editor-rows"></div><div class="collection-editor-footer"><div id="collectionEditorStatus" role="status" aria-live="polite" class="muted">Loading collection settings…</div><button id="collectionEditorRetry" type="button" class="btn small hidden">Retry</button><button id="collectionEditorSave" type="button" class="btn gold" disabled>Save collections</button></div>';
  document.querySelector('#imageEditor').append(manager);
  const host=manager.querySelector('#collectionEditorRows'),add=manager.querySelector('#collectionAdd'),save=manager.querySelector('#collectionEditorSave'),retry=manager.querySelector('#collectionEditorRetry'),status=manager.querySelector('#collectionEditorStatus');
  let drafts=[],catalogue=[],categoryNames=[],loaded=false,busy=false,dirty=false;
  const legacyLabels=AerlonCollections.labels;
  function controls(){
    add.disabled=!loaded||busy||drafts.length>=12;
    save.disabled=!loaded||busy||!dirty;
    host.querySelectorAll('input,select,button').forEach(el=>el.disabled=busy||el.dataset.boundary==='true');
  }
  function markDirty(){
    dirty=true;status.textContent='Unsaved changes. Save collections to publish.';controls();
  }
  function action(label,fn,disabled=false){
    const b=document.createElement('button');b.type='button';b.className='btn small';
    b.textContent=label;b.dataset.boundary=String(disabled);b.disabled=disabled||busy;b.onclick=fn;return b;
  }
  function options(select,card){
    const built=document.createElement('optgroup');built.label='Featured collections';
    for(const [key,label] of Object.entries(legacyLabels))built.append(new Option(label,'legacy:'+key));
    const categories=document.createElement('optgroup');categories.label='Product categories';
    for(const name of categoryNames)categories.append(new Option(name,'category:'+name));
    if(card.kind==='category'&&!categoryNames.includes(card.value))categories.append(new Option(card.value+' (not in catalogue)','category:'+card.value));
    select.append(built,categories);select.value=card.kind+':'+card.value;
  }
  function render(){
    host.replaceChildren();
    if(!drafts.length&&loaded){const empty=document.createElement('p');empty.className='muted';empty.textContent='No collection cards. Add a collection to show it on the storefront.';host.append(empty);}
    drafts.forEach((card,index)=>{
      const row=document.createElement('article');row.className='collection-editor-row';row.dataset.collectionId=card.id;
      row.innerHTML='<div class="collection-editor-cover"><img alt="Collection cover preview" loading="lazy"><span class="muted">Automatic product cover</span><label class="collection-upload-label">Upload cover<input type="file" accept="image/jpeg,image/png,image/webp"></label><button type="button" class="btn small collection-auto">Use automatic photo</button></div><div class="collection-editor-fields"><div class="collection-editor-top"><span class="muted">Collection '+(index+1)+'</span><label class="collection-display"><input type="checkbox" class="collection-enabled"> Show</label></div><label>Card name<input class="field collection-name" maxlength="40" placeholder="e.g. Hoodies"></label><label>Open collection / category<select class="field collection-target"></select></label><p class="muted collection-match-count"></p><div class="collection-row-actions"></div></div>';
      const img=row.querySelector('img'),caption=row.querySelector('.collection-editor-cover span'),input=row.querySelector('input[type=file]'),automatic=row.querySelector('.collection-auto'),name=row.querySelector('.collection-name'),target=row.querySelector('.collection-target'),enabled=row.querySelector('.collection-enabled'),count=row.querySelector('.collection-match-count'),actions=row.querySelector('.collection-row-actions');
      name.value=card.label;options(target,card);enabled.checked=card.enabled;
      function syncCover(){
        const matches=catalogue.filter(p=>AerlonCollections.matches(p,card));
        const hero=matches.find(p=>Number(p.stock)>0&&!p.labelNote)||matches[0];
        const src=card.photo||hero?.image||hero?.images?.[0];
        img.hidden=!src;if(src)img.src=src;else img.removeAttribute('src');
        caption.textContent=card.photo?'Custom cover':'Automatic product cover';
        count.textContent=matches.length+' matching product'+(matches.length===1?'':'s')+(matches.length?'':' · hidden until available');
        automatic.dataset.boundary=String(!card.photo);automatic.disabled=busy||!card.photo;
      }
      name.oninput=()=>{card.label=name.value;markDirty();};
      enabled.onchange=()=>{card.enabled=enabled.checked;markDirty();};
      target.onchange=()=>{
        const colon=target.value.indexOf(':');card.kind=target.value.slice(0,colon);card.value=target.value.slice(colon+1);
        syncCover();markDirty();
      };
      automatic.onclick=()=>{card.photo='';syncCover();markDirty();};
      input.onchange=async()=>{
        const file=input.files?.[0];if(!file||busy)return;busy=true;status.textContent='Preparing cover photo…';controls();
        try{
          const blob=await collectionCover(file);
          const result=await api('/api/admin/product-media',{method:'POST',headers:{'Content-Type':'image/webp'},body:blob});
          if(!/^\/product-media\/[a-f0-9]{64}\.webp$/.test(result.path))throw Error('Unexpected cover response.');
          card.photo=result.path;dirty=true;syncCover();status.textContent='Cover ready. Save collections to publish.';
        }catch(e){status.textContent=e.message||'Could not upload cover.';}
        finally{busy=false;input.value='';controls();syncCover();}
      };
      actions.append(action('↑ Move up',()=>{[drafts[index-1],drafts[index]]=[drafts[index],drafts[index-1]];render();markDirty();},index===0),
        action('↓ Move down',()=>{[drafts[index],drafts[index+1]]=[drafts[index+1],drafts[index]];render();markDirty();},index===drafts.length-1),
        action('Remove',()=>{if(!confirm('Remove this collection card? Products will not be deleted.'))return;drafts.splice(index,1);render();markDirty();}));
      host.append(row);syncCover();
    });
    controls();
  }
  async function collectionCover(file){
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>20*1024*1024)throw Error('Choose a JPG, PNG or WebP under 20 MB.');
    const image=await createImageBitmap(file);
    try{
      if(image.width*image.height>40000000||!image.width||!image.height)throw Error('Please use a smaller image.');
      const canvas=document.createElement('canvas');canvas.width=1600;canvas.height=2000;
      const ctx=canvas.getContext('2d');ctx.fillStyle='#e7e2e0';ctx.fillRect(0,0,1600,2000);
      const scale=Math.max(1600/image.width,2000/image.height),w=image.width*scale,h=image.height*scale;
      ctx.drawImage(image,(1600-w)/2,(2000-h)/2,w,h);
      for(const quality of [.85,.74,.6,.45]){
        const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',quality));
        if(blob?.type==='image/webp'&&blob.size<=1048576)return blob;
      }
      throw Error('Choose a less complex cover photo.');
    }finally{image.close();}
  }
  async function loadManager(){
    if(loaded||busy)return;
    busy=true;retry.classList.add('hidden');status.textContent='Loading collection settings…';controls();
    try{
      const [settings,data]=await Promise.all([api('/api/admin/storefront/collections'),api('/api/products')]);
      if(!Array.isArray(data.products)||(settings.cards!==null&&!Array.isArray(settings.cards)))throw Error('Unexpected collection settings. Please retry.');
      catalogue=data.products.filter(p=>p.active!==false&&!p.isColorVariantChild&&!p.demo&&!p.previewOnly);
      categoryNames=[...new Set([...(data.categories||[]),...catalogue.map(p=>p.category)].filter(v=>typeof v==='string'&&v.trim()))].sort((a,b)=>a.localeCompare(b));
      drafts=settings.cards===null?AerlonCollections.defaultCards(catalogue):settings.cards.map(card=>({...card}));
      loaded=true;dirty=false;status.textContent='Ready. Changes go live when you save.';
    }catch(e){status.textContent=e.message||'Could not load collections.';retry.classList.remove('hidden');}
    finally{busy=false;render();}
  }
  retry.onclick=loadManager;
  add.onclick=()=>{
    if(!loaded||busy||drafts.length>=12)return;
    const category=categoryNames[0];
    drafts.push({id:'collection-'+crypto.randomUUID(),label:'New collection',kind:category?'category':'legacy',value:category||'men',photo:'',enabled:true});
    render();markDirty();host.lastElementChild.querySelector('.collection-name').focus();
  };
  save.onclick=async()=>{
    if(!loaded||busy||!dirty)return;
    if(drafts.some(c=>!c.label.trim())){status.textContent='Enter a name for every collection.';return;}
    busy=true;status.textContent='Publishing collections…';controls();
    try{
      const saved=await api('/api/admin/storefront/collections',{method:'PUT',body:JSON.stringify({cards:drafts})});
      if(!saved.ok||!Array.isArray(saved.cards))throw Error('Could not confirm saved collections.');
      drafts=saved.cards.map(c=>({...c}));dirty=false;status.textContent='Collections saved and live.';
    }catch(e){status.textContent=e.message||'Could not publish collections.';}
    finally{busy=false;render();}
  };
  window.loadAerlonCollectionsEditor=loadManager;
})();
