(() => {
  "use strict";
  const labels={refunds:"Refunds & cancellation credits",tax:"Tax included in sales, net of credits",packing:"Packaging",shipping:"Outbound shipping",rto:"Return & RTO costs",fees:"Payment & COD fees",marketing:"Marketing",overhead:"Rent, salaries & overhead",other:"Other expenses"};
  const money=n=>n==null?"—":(n/100).toLocaleString("en-IN",{style:"currency",currency:"INR"});
  const endpoint="/api/admin/monthly-profit";
  function calculate(report,expenses,costs){
    const missing=[...Object.values(expenses),...costs].filter(n=>n==null).length;
    const net=expenses.refunds==null||expenses.tax==null?null:report.gross-expenses.refunds-expenses.tax;
    const goods=costs.includes(null)?null:costs.reduce((s,c,i)=>s+c*report.products[i].units,0);
    const operating=Object.keys(labels).slice(2).map(k=>expenses[k]);
    const spending=operating.includes(null)?null:operating.reduce((s,v)=>s+v,0);
    const unsafe=[net,goods,spending,report.gross].some(n=>n!=null&&!Number.isSafeInteger(n));
    const grossProfit=goods==null||net==null||report.issues||unsafe?null:net-goods;
    const profit=missing||grossProfit==null||report.changed||report.undated?null:grossProfit-spending;
    return {missing,net,goods,spending,grossProfit,profit,unsafe,margin:profit==null||net<=0?null:100*profit/net};
  }
  if(typeof module!=="undefined"&&module.exports){module.exports={calculate,labels};return}
  const el=(tag,text,cls)=>{
    const n=document.createElement(tag);
    if(text!=null)n.textContent=text;
    if(cls)n.className=cls;
    return n;
  };
  let session;
  window.loadMonthlyProfit=async(api,owner)=>{
    const root=document.getElementById("monthlyProfit");
    if(!root)return;
    if(!owner){root.hidden=true;root.replaceChildren();session=null;return}
    if(session?.dirty||session?.saving)return;
    const state=session={dirty:false,month:session?.month||new Date(Date.now()+19800000).toISOString().slice(0,7)};
    root.hidden=false;
    root.innerHTML=`<div class="cardtitle"><div><h2>Monthly profit &amp; loss</h2>
      <p>Owner only · Delivery month in India · INR</p></div>
      <input type="month" aria-label="Profit month" min="2000-01" max="2099-12"></div>
      <div class="profit-body"></div>`;
    const picker=root.querySelector("input"),body=root.querySelector(".profit-body");
    picker.value=state.month;
    function button(text,handler){
      const b=el("button",text,"btn small");b.type="button";b.onclick=handler;return b;
    }
    function discard(){
      return !state.dirty||window.confirm("Discard your unsaved cost changes?");
    }
    picker.onchange=()=>{
      if(!picker.value||!picker.validity.valid||!discard()){picker.value=state.month;return}
      state.month=picker.value;load();
    };
    async function load(){
      state.dirty=false;picker.disabled=true;
      body.textContent="Loading orders and costs…";
      try{
        const report=await api(endpoint+"?month="+state.month);
        if(session===state)render(report);
      }catch{
        body.replaceChildren(el("p","Unable to load the monthly report."),button("Retry",load));
      }finally{picker.disabled=false}
    }
    function render(report){
      state.dirty=false;
      body.innerHTML=`<p class="profit-count"></p><div class="v3-reportgrid profit-stats"></div>
        <p class="profit-coverage" role="status"></p>
        <p class="muted">Paid orders by delivery date. Order totals already include discounts. Enter only credits still included in those totals. Use refunds and net tax for these sales, including later adjustments. Record operating costs in the month incurred.</p>
        <fieldset><legend>Product cost per unit (₹)</legend>
        <p class="muted">Use the average unit cost for each style this month. Quantities exclude cancelled units and returned stock received back. Include unrecovered losses under return costs.</p>
        <div class="profit-inputs product-costs"></div>
        <h3>Monthly deductions &amp; expenses (₹)</h3>
        <p class="muted">Use 0 for no expense. Leave unknown amounts blank. Enter each cost once.</p>
        <div class="profit-inputs expense-costs"></div></fieldset>
        <div class="profit-actions"></div><p class="profit-message" role="status"></p>`;
      const find=s=>body.querySelector(s);
      find(".profit-count").textContent=report.count+" paid & delivered orders · "+report.returns+" returned units · "+report.rtos+" RTO orders received this month · "+money(report.discount)+" recorded discounts";
      const fieldset=find("fieldset"),message=find(".profit-message"),coverage=find(".profit-coverage");
      const inputs=[];
      function field(parent,title,value,hint){
        const label=el("label"),input=el("input");
        label.append(el("span",title));
        if(hint)label.append(el("small",hint,"muted"));
        Object.assign(input,{type:"number",inputMode:"decimal",min:"0",max:"9999999999.99",step:"0.01",placeholder:"Unknown",value:value==null?"":(value/100).toFixed(2)});
        label.append(input);parent.append(label);inputs.push(input);
        input.oninput=()=>{state.dirty=true;message.textContent="Unsaved changes";preview()};
        return input;
      }
      const products=report.products.map(p=>field(find(".product-costs"),p.name+" × "+p.units,p.cost,p.id));
      if(!products.length)find(".product-costs").textContent="No retained units this month.";
      const fees=Object.entries(labels).map(([key,title])=>[key,field(find(".expense-costs"),title,report.expenses[key])]);
      const read=input=>input.value===""||!input.validity.valid?null:Math.round(input.valueAsNumber*100);
      function preview(){
        const expenses=Object.fromEntries(fees.map(([k,input])=>[k,read(input)]));
        const result=calculate(report,expenses,products.map(read));
        const stats={"Order total":report.gross,"Net sales":result.net,"Product cost":result.goods,"Gross profit":result.grossProfit,"Operating expenses":result.spending,"Operating profit":result.profit};
        const cards=Object.entries(stats).map(([title,v])=>{
          const card=el("article");card.append(el("small",title),el("strong",money(v)));return card;
        });
        cards.at(-1).append(el("small",result.margin==null?"Margin unavailable":result.margin.toFixed(1)+"% margin"));
        find(".profit-stats").replaceChildren(...cards);
        const notes=[];
        if(result.missing)notes.push(result.missing+" missing cost entries");
        if(report.changed)notes.push("Order data changed. Check and save these costs again.");
        if(report.issues||report.undated)notes.push("Check incomplete order records or missing delivery dates.");
        if(result.unsafe)notes.push("Totals exceed the supported range.");
        coverage.textContent=notes.join(" · ")||(state.dirty?"Preview with unsaved costs":report.revision?"Calculated from saved costs":"No costs saved yet");
        return {stats,expenses,result};
      }
      const save=button("Save monthly costs",async()=>{
        const invalid=inputs.find(i=>!i.validity.valid||i.value!==""&&!/^\d{1,10}(?:\.\d{1,2})?$/.test(i.value));
        if(invalid){invalid.focus();message.textContent="Use positive amounts or zero with up to two decimal places.";return}
        const amount=i=>i.value===""?null:i.value;
        const payload={month:report.month,basis:report.basis,revision:report.revision,
          expenses:Object.fromEntries(fees.map(([k,i])=>[k,amount(i)])),
          units:products.map((i,n)=>({id:report.products[n].id,cost:amount(i)}))};
        state.saving=fieldset.disabled=picker.disabled=save.disabled=reload.disabled=true;
        message.textContent="Saving…";
        try{
          const fresh=await api(endpoint,{method:"PUT",body:JSON.stringify(payload)});
          if(session!==state)return;
          render(fresh);find(".profit-message").textContent="Monthly costs saved.";
        }catch(e){message.textContent=e.message||"Save failed. Your entries are still here."}
        finally{state.saving=fieldset.disabled=picker.disabled=save.disabled=reload.disabled=false}
      });
      const reload=button("Reload month",()=>{if(discard())load()});
      const download=button("Download CSV",()=>{
        const {stats,expenses,result}=preview();
        const rows=[["Delivery month",report.month],["Status",state.dirty?"Unsaved preview":result.profit==null?"Incomplete":"Saved"],["Metric","INR"]];
        for(const [key,value] of [...Object.entries(stats),...Object.entries(expenses).map(([k,v])=>[labels[k],v])])
          rows.push([key,value==null?"":(value/100).toFixed(2)]);
        const csv=rows.map(row=>row.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(",")).join("\r\n");
        const a=el("a");a.download="AERLON-profit-"+report.month+".csv";
        a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
        a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
      });
      save.classList.add("gold");
      find(".profit-actions").append(save,reload,download);
      preview();
    }
    await load();
  };
  window.addEventListener("beforeunload",e=>{if(session?.dirty){e.preventDefault();e.returnValue=""}});
})();
