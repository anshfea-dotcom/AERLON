(() => {
  "use strict";
  const steps={visit:"Visits",product:"Product opened",size:"Size chosen",bag:"Added to bag",
    checkout:"Checkout started",confirmation:"Confirmation shown",empty:"Empty results",
    emptyExit:"Left with empty results",support:"Contact link clicked",
    photoError:"Gallery photo failed",photoRetry:"Retried gallery photo"};
  const outcomes={placed:"Orders placed",cancelled:"Cancelled",delivered:"Delivered",
    settled:"Paid & delivered",gross:"Paid & delivered total",discounts:"Discounts on those orders",
    cod:"COD orders",rto:"COD orders returned to origin",returns:"Returned units received",
    buyers:"Delivered buyers",repeat:"Repeat buyers"};
  const money=n=>"₹"+Number(n).toLocaleString("en-IN",{maximumFractionDigits:2});
  const share=(n,d)=>n==null||!d?"—":(100*n/d).toFixed(1)+"%";
  const event=(p,k)=>p.events?.visit ? Number(p.events[k]||0):null;
  const rate=p=>share(event(p,"confirmation"),event(p,"visit"));
  const numeric=(p,k)=>Object.hasOwn(steps,k)?event(p,k):Number(p[k]);
  const display=(n,k)=>n==null?"—":(["gross","discounts"].includes(k)?money(n):n.toLocaleString("en-IN"));
  let days=30,version=0;
  window.loadJourneyReport=async api=>{
    const host=document.getElementById("journeyReport");
    if(!host)return;
    const stamp=++version;
    host.innerHTML=`<div class="cardtitle"><div><h2>Shopping journey</h2>
      <p>India time · Includes today</p></div>
      <select aria-label="Report period">${[1,7,30,90].map(n=>`<option value="${n}" ${days===n?"selected":""}>${n===1?"Today":"Last "+n+" days"}</option>`).join("")}</select></div>
      <div role="status">Loading journey…</div>`;
    host.querySelector("select").onchange=e=>{days=Number(e.target.value);window.loadJourneyReport(api)};
    const box=host.querySelector('[role="status"]');
    try {
      const {periods:[a,b]}=await api("/api/admin/insights?days="+days);
      if(stamp!==version)return;
      const range=p=>[p.start,p.finish].map(x=>new Date(x+"T00:00:00Z").toLocaleDateString("en-IN",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"})).join(" – ");
      function cards(fields){
        return '<div class="v3-reportgrid">'+Object.entries(fields).map(([k,label])=>{
          const value=numeric(a,k);
          return `<article><small>${label}</small><strong>${display(value,k)}</strong>
          ${Object.hasOwn(steps,k)&&k!=="visit"?'<small>'+share(value,event(a,"visit"))+' of visits</small><br>':""}
          <small>Previous · ${display(numeric(b,k),k)}</small></article>`;
        }).join("")+"</div>";
      }
      box.innerHTML=`<p>${range(a)}<br>Previous · ${range(b)}</p>
        <p><b>${rate(a)} reached confirmation</b> · Previous ${rate(b)}</p>
        <p class="muted">These counters cannot verify sales or a conversion rate. Estimated visits by tab. Each step counts once per visit, in any order. A new visit begins after 30 minutes without a tracked step or at midnight. Blocked or lost events can affect rates. ${a.baseline?"Tracking began "+new Date(a.baseline).toLocaleDateString("en-IN",{timeZone:"UTC"})+". Earlier periods may be incomplete.":"Waiting for the first visit."}</p>
        ${cards(steps)}
        <h3>Order outcomes</h3><p class="muted">Current status of orders placed in each period. Recent orders may still be in transit. Totals include recorded discounts and precede refunds and expenses. Returns count warehouse receipts. Buyers are estimated by phone, with repeats based on earlier delivered orders.</p>
        ${cards(outcomes)}
        <p>COD returned to origin · ${share(a.rto,a.cod)} of COD orders &nbsp; · &nbsp; Repeat share · ${share(a.repeat,a.buyers)}</p>
        <button class="btn small" type="button">Download CSV</button>
        <details><summary>Estimate contribution &amp; review fit returns</summary>
          <p>Use costs for these orders only. Enter 0 where applicable. Estimates stay in this view and reset on refresh.</p>
          <div class="v3-reportgrid">${["Refunds & taxes ₹","Product costs ₹","Shipping, packing & RTO ₹","Payment & other variable costs ₹","Fit-related units returned"].map((name,i)=>`<label>${name}<input type="number" min="0" step="${i===4?1:0.01}" ${i===4?'max="'+Number(a.returns)+'"':''} required></label>`).join("")}</div>
          <p><output></output></p></details>`;
      const inputs=[...box.querySelectorAll("input")];
      const calculate=()=>{
        const costs=inputs.slice(0,4);
        const net=costs.every(i=>i.validity.valid)?money(Number(a.gross)-costs.reduce((sum,i)=>sum+i.valueAsNumber,0)):"—";
        box.querySelector("output").textContent="Estimated contribution "+net+" · Fit share of received returns "+(inputs[4].validity.valid?share(inputs[4].valueAsNumber,a.returns):"—");
      };
      box.oninput=calculate;calculate();
      box.querySelector("button").onclick=()=>{
        const rows=[["Metric (IST)",a.start+" to "+a.finish,b.start+" to "+b.finish],
          ...Object.entries({...steps,...outcomes}).map(([k,label])=>[label,numeric(a,k),numeric(b,k)]),
          ["Confirmation share",rate(a),rate(b)],["Tracking began",a.baseline||"",""]];
        const link=document.createElement("a");
        link.href=URL.createObjectURL(new Blob([rows.map(row=>row.join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"}));
        link.download="AERLON-"+a.start+"-"+a.finish+".csv";
        link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      };
    }catch{box.textContent="Journey unavailable. Use Refresh to retry."}
  };
})();
