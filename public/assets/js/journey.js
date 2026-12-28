(() => {
  "use strict";
  if(navigator.globalPrivacyControl || navigator.doNotTrack==="1") return;
  const key="aerlon_journey_v1", pending=new Set();
  let timer;
  function flush(){
    clearTimeout(timer);
    if(!pending.size) return;
    const events=[...pending];
    pending.clear();
    try {
      fetch("/api/storefront/insights",{method:"POST",credentials:"omit",referrerPolicy:"no-referrer",
        keepalive:true,headers:{"Content-Type":"application/json"},body:JSON.stringify({events})}).catch(()=>{});
    } catch {}
  }
  function mark(kind){
    try {
      const now=Date.now(), day=Math.floor((now+19800000)/86400000);
      let state=JSON.parse(sessionStorage.getItem(key)||"null");
      if(!state || state.day!==day || now-state.time>=1800000) state={day,seen:[]};
      for(const event of ["visit",kind]){
        if(state.seen.includes(event)) continue;
        state.seen.push(event);
        pending.add(event);
      }
      state.time=now;
      sessionStorage.setItem(key,JSON.stringify(state));
      if(pending.size && !timer) timer=setTimeout(()=>{timer=null;flush()},1500);
    } catch { pending.clear(); }
  }
  window.aerlonStep=mark;
  mark("visit");
  document.addEventListener("click",e=>{
    if(e.target.closest?.('a[href^="mailto:"],a[href^="tel:"],a[href*="wa.me/"],a[href*="api.whatsapp.com/"]')) mark("support");
  },true);
  document.addEventListener("visibilitychange",()=>{
    if(document.hidden){flush();timer=null}
  });
  window.addEventListener("pagehide",()=>{
    if(document.querySelector("#products .rack-clear") && !document.querySelector(".modal.show,#checkout.show")) mark("emptyExit");
    flush();timer=null;
  });
})();
