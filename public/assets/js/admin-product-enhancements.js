"use strict";
/* Focused admin product editor enhancements: accessible SEO fields and touch reorder. */
(() => {
  const escapeAttr = value => String(value == null ? "" : value).replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[ch]));
  const toSlug = text => String(text || "").normalize("NFKD").toLowerCase()
    .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 110);

  const oldModal = window.productModal;
  if (typeof oldModal !== "function") return;
  window.productModal = function enhancedProductModal(product = null) {
    oldModal(product);
    const form = document.getElementById("productForm");
    const desc = form?.querySelector('[name="description"]');
    if (!form || !desc) return;
    const field = desc.closest(".formfield");
    if (!field) return;
    field.insertAdjacentHTML("afterend", `
      <div class="formfield full admin-product-seo-heading"><strong>Product SEO &amp; Search Appearance</strong>
        <small class="muted">Optional. Blank SEO fields use the product name and description.</small></div>
      <div class="formfield full"><label for="productSeoTitle">SEO title</label>
        <input id="productSeoTitle" name="seoTitle" maxlength="70" autocomplete="off"
          placeholder="Search result title (up to 70 characters)" value="${escapeAttr(product?.seoTitle)}">
      </div>
      <div class="formfield full"><label for="productSeoDescription">SEO meta description</label>
        <textarea id="productSeoDescription" name="seoDescription" rows="3" maxlength="160"
          placeholder="Short search result summary (up to 160 characters)">${escapeAttr(product?.seoDescription)}</textarea>
      </div>
      <div class="formfield full"><label for="productSeoSlug">SEO URL slug</label>
        <input id="productSeoSlug" name="slug" maxlength="110" inputmode="url" spellcheck="false"
          pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="mocha-essence-printed-shirt"
          value="${escapeAttr(product?.slug)}">
        <small class="muted">Lowercase letters, numbers and hyphens only. A saved slug creates a shareable /product/slug URL.</small>
      </div>`);
    field.insertAdjacentHTML("afterend", `
      <fieldset class="formfield full garment-editor">
        <legend>Fabric &amp; garment details</legend>
        <small class="muted">Use the label or supplier specifications. Leave unknown details blank. The store may also show details explicitly listed in the product description.</small>
        <div class="garment-inputs">
          ${[
            ["fabric","Fabric / composition",160,"e.g. 95% cotton, 5% elastane"],
            ["fabricGsm","Fabric weight (GSM)",4,"e.g. 320"],
            ["weave","Weave / texture",80,"e.g. Twill"],
            ["fit","Fit",80,"e.g. Relaxed fit"],
            ["neckline","Collar / neckline",80,"e.g. Spread collar"],
            ["sleeve","Sleeves",80,"e.g. Full sleeves"],
            ["closure","Closure",80,"e.g. Metal zip"],
            ["construction","Construction details",200,"Pockets, cuffs, lining or trims"],
            ["washCare","Care instructions",240,"As printed on the care label"],
            ["sizeNotes","Fit and sizing notes",240,"How this style fits"]
          ].map(([key,title,limit,hint])=>{
            const id=({fabric:"styleFabric",fit:"styleFit",washCare:"styleCare",sizeNotes:"styleNotes"})[key]||"style-"+key;
            const weight=key==="fabricGsm"?'inputmode="numeric" pattern="[1-9][0-9]{0,3}" title="Enter a positive whole number without units"':"";
            return `<div class="formfield"><label for="${id}">${title}</label>
              <input id="${id}" name="${key}" maxlength="${limit}" placeholder="${hint}" ${weight} value="${escapeAttr(product?.[key])}"></div>`;
          }).join("")}
        </div>
        <small id="garmentStatus" role="status"></small>
      </fieldset>
      <div class="formfield full"><strong>Garment measurements · inches</strong>
        <small class="muted">Lay the garment flat. Measure chest width from underarm to underarm, and length from shoulder to hem. Use the same size names as inventory. These measurements apply to all colours of this product.</small>
        <div id="styleRows"></div>
        <button id="styleAdd" type="button" class="btn small">+ Add size measurements</button></div>`);
    const editor=form.querySelector(".garment-editor");
    const fields=Array.from(editor.querySelectorAll("input"));
    function garmentStatus(){
      const count=fields.filter(input=>input.value.trim()).length;
      editor.querySelector("#garmentStatus").textContent=count
        ? count+" of "+fields.length+" details entered · Save the product to publish changes."
        : "All fields are optional.";
    }
    editor.addEventListener("input",garmentStatus);
    garmentStatus();
    const rows=form.querySelector("#styleRows"),add=form.querySelector("#styleAdd");
    function appendSize(item={}){
      if(rows.children.length>=30)return;
      const row=document.createElement("div");
      row.style.cssText="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;align-items:end;margin:10px 0";
      for(const [key,title] of [["size","Size"],["width","Chest width"],["length","Length"]]){
        const label=document.createElement("label"),input=document.createElement("input");
        label.textContent=title;
        input.required=true;input.dataset.measure=key;input.style.minWidth="0";input.style.width="100%";
        if(key==="size")input.maxLength=30;
        else Object.assign(input,{type:"number",step:"0.01",min:"0.01",max:"120",inputMode:"decimal"});
        input.value=item[key]??"";
        label.append(input);row.append(label);
      }
      const remove=document.createElement("button");
      remove.type="button";remove.className="btn small";remove.textContent="Remove size";
      remove.style.gridColumn="1 / -1";
      remove.onclick=()=>{row.remove();add.disabled=false};
      row.append(remove);rows.append(row);add.disabled=rows.children.length>=30;
    }
    if(Array.isArray(product?.garmentMeasurements))product.garmentMeasurements.forEach(appendSize);
    add.onclick=()=>{appendSize();rows.lastElementChild?.querySelector("input")?.focus()};
    form.addEventListener("formdata",event=>{
      const chart=Array.from(rows.children,row=>({
        size:row.querySelector('[data-measure="size"]').value,
        width:row.querySelector('[data-measure="width"]').valueAsNumber,
        length:row.querySelector('[data-measure="length"]').valueAsNumber
      }));
      event.formData.set("garmentMeasurements",JSON.stringify(chart));
    });
    // Link each description to the exact photo so reordering never swaps labels.
    const urls=form.elements.imagesText, cover=form.elements.image;
    if(urls&&cover){
      const names=new Map((product?.photoDescriptions||[]).map(row=>[row.url,row.text]));
      const details=document.createElement('details');
      details.className='formfield full';
      const summary=document.createElement('summary');
      summary.textContent='Photo descriptions for screen readers';
      const list=document.createElement('div');
      details.append(summary,list);
      urls.closest('.formfield').after(details);
      function refresh(){
        list.replaceChildren();
        const values=[...new Set([cover.value,...urls.value.split(/\r?\n/)].map(s=>s.trim()).filter(Boolean))].slice(0,12);
        details.hidden=!values.length;
        values.forEach((url,i)=>{
          const label=document.createElement('label');
          label.textContent='Photo '+(i+1)+' · '+url.split('/').pop().slice(-42);
          label.style.display='grid';label.style.overflowWrap='anywhere';
          const field=document.createElement('input');
          field.type='text';field.maxLength=160;field.value=names.get(url)||'';
          field.placeholder='Describe this view, cut or detail';
          field.dataset.photoSource=url;
          field.addEventListener('input',()=>names.set(url,field.value));
          label.append(field);list.append(label);
        });
      }
      for(const field of [cover,urls])field.addEventListener('input',refresh);
      refresh();
      form.addEventListener('formdata',event=>{
        const entries=[...list.querySelectorAll('input')].filter(f=>f.value.trim()).map(f=>({url:f.dataset.photoSource,text:f.value}));
        event.formData.set('photoDescriptions',JSON.stringify(entries));
      });
    }
    const slugInput = form.querySelector('[name="slug"]');
    const nameInput = form.querySelector('[name="name"]');
    slugInput.addEventListener("input", () => { slugInput.dataset.edited = "true"; });
    if (!product) {
      nameInput.addEventListener("input", () => {
        if (!slugInput.dataset.edited) slugInput.value = toSlug(nameInput.value);
      });
    }
  };

  // Native HTML5 drag stays on desktop. Long-press works on phone and tablet.
  const grid = document.getElementById("productsGrid");
  if (!grid) return;
  let press = null;
  const reset = () => {
    if (!press) return;
    clearTimeout(press.timer);
    press.handle.classList.remove("pressing");
    press.card.classList.remove("touch-reordering");
    grid.querySelectorAll(".drop-target").forEach(el => el.classList.remove("drop-target"));
    press = null;
  };
  grid.addEventListener("pointerdown", event => {
    if (event.pointerType !== "touch" && event.pointerType !== "pen") return;
    const handle = event.target.closest(".dragProductHandle");
    const card = handle?.closest(".productcard[data-product-id]");
    if (!card || !window.has?.("products.manage") || window.productReorderSaving) return;
    reset();
    const state = { handle, card, x: event.clientX, y: event.clientY, pointerId: event.pointerId, active: false, timer: null };
    press = state;
    handle.classList.add("pressing");
    state.timer = setTimeout(() => {
      if (press !== state) return;
      state.active = true;
      card.classList.add("touch-reordering");
      if (navigator.vibrate) navigator.vibrate(12);
      try { handle.setPointerCapture(event.pointerId); } catch {}
    }, 350);
  });
  grid.addEventListener("pointermove", event => {
    const state = press;
    if (!state || event.pointerId !== state.pointerId) return;
    if (!state.active) {
      if (Math.hypot(event.clientX - state.x, event.clientY - state.y) > 9) reset();
      return;
    }
    event.preventDefault();
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest(".productcard[data-product-id]");
    if (!target || target === state.card || !grid.contains(target)) return;
    const rect = target.getBoundingClientRect();
    const after = event.clientY > rect.top + rect.height / 2;
    grid.querySelectorAll(".drop-target").forEach(el => el.classList.remove("drop-target"));
    target.classList.add("drop-target");
    const reference = after ? target.nextElementSibling : target;
    if (reference !== state.card) grid.insertBefore(state.card, reference);
  }, { passive: false });
  grid.addEventListener("pointerup", async event => {
    const state = press;
    if (!state || state.pointerId !== event.pointerId) return;
    const active = state.active;
    reset();
    if (!active) return;
    const ids = [...grid.querySelectorAll(".productcard[data-product-id]")].map(card => card.dataset.productId);
    if (ids.length !== products.length || ids.every((id, index) => id === String(products[index]?.id))) return;
    const before = [...products];
    const byId = new Map(before.map(product => [String(product.id), product]));
    const sorted = ids.map(id => byId.get(id));
    if (sorted.some(item => !item)) { renderProducts(); return; }
    try {
      grid.querySelectorAll("button").forEach(button => { button.disabled = true; });
      const saved = await api("/api/admin/products/reorder", { method: "POST", body: JSON.stringify({ ids }) });
      products = Array.isArray(saved.products) ? saved.products : sorted;
      toast("Product order saved.");
    } catch {
      products = before;
      toast("Could not save product order. Previous order restored.", true);
    } finally {
      renderProducts();
    }
  });
  grid.addEventListener("pointercancel", () => { if (press) { reset(); renderProducts(); } });
  window.addEventListener("blur", () => { if (press) { reset(); renderProducts(); } });
})();
