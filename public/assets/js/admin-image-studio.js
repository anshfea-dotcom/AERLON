'use strict';
(function(root){
  const W=1600,H=2000;
  // Fit a whole photo or centre a detected subject without changing its colours.
  function layout(w,h,box,zoom=100,x=0,y=0){
    const target=box||{x:0,y:0,w,h};
    const scale=Math.min(W*(box?.w?0.9:1)/target.w,H*(box?.h?0.85:1)/target.h)*zoom/100;
    return {x:W/2-(target.x+target.w/2)*scale+x*W/100,y:H/2-(target.y+target.h/2)*scale+y*H/100,w:w*scale,h:h*scale};
  }
  function detect(image){
    const c=document.createElement('canvas');c.width=96;c.height=Math.max(1,Math.round(96*image.height/image.width));
    if(c.height>300)return null;
    const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0,c.width,c.height);
    const {data}=ctx.getImageData(0,0,c.width,c.height), w=c.width,h=c.height;
    const at=(x,y)=>Array.from(data.slice((y*w+x)*4,(y*w+x)*4+4));
    const corners=[at(0,0),at(w-1,0),at(0,h-1),at(w-1,h-1)];
    const avg=[0,1,2].map(i=>Math.round(corners.reduce((a,p)=>a+p[i],0)/4));
    const delta=p=>Math.hypot(p[0]-avg[0],p[1]-avg[1],p[2]-avg[2]);
    const transparent=corners.every(p=>p[3]<30);
    if(!transparent&&corners.some(p=>p[3]<245||delta(p)>32))return null;
    let x0=w,y0=h,x1=-1,y1=-1,count=0;
    for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
      const i=(y*w+x)*4;
      if(data[i+3]<35)continue;
      if(!transparent&&Math.hypot(data[i]-avg[0],data[i+1]-avg[1],data[i+2]-avg[2])<44)continue;
      count++;x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
    }
    if(count<w*h*.025||x1-x0<8||y1-y0<8||x0<=1||y0<=1||x1>=w-2||y1>=h-2)return null;
    const sx=image.width/w,sy=image.height/h;
    return {x:x0*sx,y:y0*sy,w:(x1-x0+1)*sx,h:(y1-y0+1)*sy,background:transparent?'#e8e7e3':'rgb('+avg.join(',')+')'};
  }
  if(typeof module==='object'&&module.exports){module.exports={layout};return;}
  function mount(host,form){
    if(!host)return;
    host.innerHTML='<div class="formgrid"><div class="formfield full"><label>Choose product photos (JPG, PNG or WebP, max 20 MB each)</label><input type="file" accept="image/jpeg,image/png,image/webp" multiple data-studio-files><small class="muted">Auto alignment estimates the garment on a plain background. Check each preview; models and detail photos can use full-frame fit. Originals stay unchanged.</small></div><div class="formfield full"><label>Selected photo</label><select data-studio-select aria-label="Selected photo" disabled></select></div><div class="formfield full"><canvas data-studio-preview width="320" height="400" aria-label="4:5 image preview" style="width:min(100%,260px);height:auto;display:block;background:#e8e7e3;border-radius:8px;margin:auto"></canvas></div><div class="formfield"><label><input type="checkbox" data-studio-auto checked> Auto align garment</label><small class="muted">Uncheck for model, fabric and infographic images.</small></div><div class="formfield"><label>Zoom</label><input data-studio-zoom type="range" min="50" max="150" value="100" aria-label="Zoom"></div><div class="formfield"><label>Horizontal position</label><input data-studio-x type="range" min="-25" max="25" value="0" aria-label="Horizontal position"></div><div class="formfield"><label>Vertical position</label><input data-studio-y type="range" min="-25" max="25" value="0" aria-label="Vertical position"></div><div class="formfield full"><div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn" data-studio-reset disabled>Reset alignment</button><button type="button" class="btn" data-studio-download disabled>Download PNG</button><button type="button" class="btn gold" data-studio-save disabled></button></div><small class="muted" role="status" data-studio-status></small><textarea data-studio-urls aria-label="Saved image URLs" readonly rows="3" hidden></textarea></div></div>';
    const q=n=>host.querySelector('[data-studio-'+n+']'),input=q('files'),select=q('select'),canvas=q('preview'),status=q('status'),save=q('save'),download=q('download'),reset=q('reset'),urls=q('urls');
    save.textContent=form?'Upload & use photos':'Upload & get image URLs';
    const controls=['auto','zoom','x','y'];
    let items=[],index=0,busy=false;
    const active=()=>items[index];
    function paint(c,item){
      const ctx=c.getContext('2d'), box=item.auto?item.box:null;
      const p=layout(item.bitmap.width,item.bitmap.height,box,item.zoom,item.x,item.y);
      const sx=c.width/W,sy=c.height/H;
      ctx.fillStyle=item.box?.background||'#e8e7e3';ctx.fillRect(0,0,c.width,c.height);
      ctx.drawImage(item.bitmap,p.x*sx,p.y*sy,p.w*sx,p.h*sy);
    }
    function sync(){
      const a=active();select.disabled=!a||busy;save.disabled=download.disabled=reset.disabled=!a||busy;
      for(const name of controls)q(name).disabled=!a||busy;
      if(!a){canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height);return;}
      q('auto').checked=a.auto;for(const name of ['zoom','x','y'])q(name).value=a[name];
      paint(canvas,a);
    }
    function clear(){for(const i of items)i.bitmap.close();items=[];index=0;select.replaceChildren();urls.hidden=true;urls.value='';}
    input.addEventListener('change',async()=>{
      if(busy)return;busy=true;input.disabled=true;clear();sync();
      try{
        const selected=[...input.files];
        if(selected.length>12)throw Error('Select up to 12 photos.');
        for(const file of selected){
          if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>20*1024*1024)throw Error('Use JPG, PNG or WebP photos under 20 MB.');
          const bitmap=await createImageBitmap(file);
          if(bitmap.width*bitmap.height>40000000){bitmap.close();throw Error('Photo exceeds 40 megapixels. Resize it first.');}
          let box=null;try{box=detect(bitmap);}catch{}
          items.push({bitmap,box,auto:!!box,zoom:100,x:0,y:0,name:file.name});
        }
        select.replaceChildren(...items.map((item,i)=>new Option((i+1)+'. '+item.name,String(i))));
        status.textContent=items.length?'Review the framing of each photo before saving.':'Choose product photos.';
      }catch(e){clear();status.textContent=e.message;}
      finally{busy=false;input.disabled=false;sync();}
    });
    select.onchange=()=>{index=Number(select.value);sync();};
    for(const name of controls)q(name).oninput=()=>{if(!active()||busy)return;active()[name]=name==='auto'?q(name).checked:Number(q(name).value);paint(canvas,active());};
    reset.onclick=()=>{Object.assign(active(),{auto:!!active().box,zoom:100,x:0,y:0});sync();};
    const encode=async(item,type)=>{
      const out=document.createElement('canvas');out.width=W;out.height=H;paint(out,item);
      for(const quality of [0.88,0.78,0.68,0.55,0.4]){
        const blob=await new Promise(resolve=>out.toBlob(resolve,type,quality));
        if(blob?.type===type&&(type==='image/png'||blob.size<=1048576))return blob;
      }
      throw Error('Could not encode photo within the upload limit.');
    };
    download.onclick=async()=>{
      busy=true;input.disabled=true;sync();
      try{const blob=await encode(active(),'image/png'),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='aerlon-'+(index+1)+'.png';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);status.textContent='PNG exported at 1600 × 2000.';}
      catch(e){status.textContent=e.message;}finally{busy=false;input.disabled=false;sync();}
    };
    save.onclick=async()=>{
      busy=true;input.disabled=true;sync();const result=[];
      const submit=form?.querySelector('button[type="submit"]')||form?.querySelector('button.btn.gold:not([data-studio-save])');
      if(submit)submit.disabled=true;
      try{
        for(const [i,item] of items.entries()){
          status.textContent='Uploading '+(i+1)+' of '+items.length+'…';
          const data=await root.api('/api/admin/product-media',{method:'POST',headers:{'Content-Type':'image/webp'},body:await encode(item,'image/webp')});
          if(!/^\/product-media\/(?:[a-f0-9]{64}|[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})\.webp$/.test(data.path))throw Error('Unexpected image response.');
          result.push(new URL(data.path,location.origin).href);
        }
        urls.value=result.join('\n');urls.hidden=false;
        if(form?.isConnected){form.elements.image.value=result[0];form.elements.imagesText.value=result.join('\n');status.textContent='Photos added to product form. Save the product to publish.';}
        else status.textContent='Photos uploaded. Copy these URLs into a product, in order.';
      }catch(e){status.textContent=e.message+' Product photos have not been replaced.';}
      finally{busy=false;input.disabled=false;if(submit)submit.disabled=false;sync();}
    };
    // Release decoded bitmaps when the product modal closes.
    if(form){const observer=new MutationObserver(()=>{if(!form.isConnected){observer.disconnect();if(!busy)clear();}});observer.observe(document.getElementById('modalHost'),{childList:true});}
    sync();
  }
  mount(document.getElementById('imageStudioRoot'),null);
  const prior=root.productModal;
  if(typeof prior==='function')root.productModal=function(product){
    prior(product);const form=document.getElementById('productForm');
    if(!form||!root.has?.('products.manage'))return;
    const field=form.elements.imagesText?.closest('.formfield');if(!field)return;
    const details=document.createElement('details');details.className='formfield full';
    const summary=document.createElement('summary');summary.textContent='Auto alignment & image upload';const host=document.createElement('div');details.append(summary,host);field.after(details);mount(host,form);
  };
})(typeof window==='undefined'?globalThis:window);
