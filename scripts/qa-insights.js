"use strict";
const assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
const code=name=>fs.readFileSync(__dirname+"/../public/assets/js/"+name+".js","utf8");
function tab(navigator={}) {
  const calls=[], listeners={}, storage=new Map();
  const document={addEventListener:(k,f)=>listeners[k]=f,querySelector:()=>null};
  const window={addEventListener:document.addEventListener};
  vm.runInNewContext(code("journey"),{navigator,window,document,sessionStorage:{
    getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)
  },fetch:async(url,o)=>{assert.equal(o.credentials,"omit");calls.push(JSON.parse(o.body).events)},
  setTimeout:()=>1,clearTimeout:()=>{}});
  return {window,calls,listeners};
}
(async()=>{
  const {window:w,calls,listeners}=tab();
  for(const step of ["product","product","size","bag","checkout","confirmation"])w.aerlonStep(step);
  listeners.pagehide();
  assert.deepEqual(calls,[["visit","product","size","bag","checkout","confirmation"]]);
  w.aerlonStep("checkout");listeners.pagehide();assert.equal(calls.length,1);
  for(const privacy of [{doNotTrack:"1"},{globalPrivacyControl:true}])assert.equal(tab(privacy).window.aerlonStep,undefined);
  const inputs=[1,2,3,4,1].map(valueAsNumber=>({valueAsNumber,validity:{valid:true}}));
  const output={},box={querySelectorAll:()=>inputs,querySelector:()=>output};
  const host={querySelector:()=>box};
  const window={};
  vm.runInNewContext(code("insights"),{window,document:{getElementById:()=>host}});
  const row={start:"2026-12-01",finish:"2026-12-07",placed:12,cancelled:2,delivered:7,settled:6,gross:5000,discounts:200,cod:8,rto:1,returns:4,buyers:5,repeat:1};
  await window.loadJourneyReport(async()=>({periods:[{...row,events:{visit:20,confirmation:3}},row]}));
  assert.match(box.innerHTML,/15.0% reached confirmation/);
  assert.match(box.innerHTML,/Previous —/);
  assert.match(output.textContent,/4,990.*25.0%/);
  inputs[0].validity.valid=false;box.oninput();assert.match(output.textContent,/contribution —/);
  await window.loadJourneyReport(async()=>{throw Error()});
  assert.match(box.textContent,/unavailable/);
  console.log("PASS journey, privacy, zero baseline, rates, contribution and recovery");
})();
