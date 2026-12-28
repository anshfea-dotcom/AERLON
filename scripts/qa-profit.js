"use strict";
const assert=require("node:assert/strict");
const profit=require("../services/store/profit");
const {calculate,labels}=require("../public/assets/js/admin-profit");
const base={sales:[{total:"1899.90",discount:100,items:[
  {id:"shirt",quantity:4,cancelledQuantity:1,returnedQuantity:1,name:"Shirt"},
  {id:"shirt",quantity:1,name:"Shirt"}]}],rtos:1,undated:0};
const expenses=Object.fromEntries(Object.keys(labels).map(k=>[k,"0"]));
Object.assign(expenses,{refunds:"200",tax:"100",packing:"10",shipping:"35.50",rto:"50",marketing:"20",overhead:"100"});
const month="2026-12",report=profit.prepare(base,month);
assert.equal(report.products[0].units,3);
assert.equal(report.discount,10000);
const data={month,expenses,units:[{id:"shirt",cost:"300"}],revision:0,basis:report.basis};
const saved=profit.normalize(data,report);
const results=calculate(report,saved.expenses,[30000]);
assert.equal(results.net,159990);
assert.equal(results.goods,90000);
assert.equal(results.spending,21550);
assert.equal(results.profit,48440);
assert.equal(calculate(report,saved.expenses,[null]).profit,null);
assert.equal(calculate(report,{...saved.expenses,other:null},[30000]).profit,null);
assert.equal(calculate({...report,changed:true},saved.expenses,[30000]).profit,null);
assert.equal(calculate(report,saved.expenses,[500000]).profit,-1361560);
assert.equal(calculate({gross:0,products:[]},saved.expenses,[]).margin,null);
for(const value of [-1,"","1.001","1e5",Infinity,{},true])assert.equal(profit.paise(value),null);
assert.equal(profit.normalize({...data,units:[{id:"other",cost:"10"}]},report),null);
for(const invalid of ["2026-13","19-01","2026-0","",null])assert.equal(profit.validMonth(invalid),false);
(async()=>{
  const routes={},auth=()=>{},owner=()=>{};
  const pool={query:async(sql,args)=>{
    if(sql===profit.monthlySQL)return {rows:[base]};
    assert.equal(args[0],"owner-pnl:2026-12");
    base.saved=JSON.parse(args[1]);return {rowCount:1};
  }};
  profit({get:(path,...args)=>routes.get=args,put:(path,...args)=>routes.put=args},
    {pool,requireAdmin:auth,requireOwner:owner,audit:async()=>{}});
  for(const route of Object.values(routes))assert.deepEqual(route.slice(0,2),[auth,owner]);
  const res={set(){return this},status(s){this.code=s;return this},json(d){this.body=d}};
  const next=e=>{throw e};
  await routes.put.at(-1)({body:data},res,next);
  assert.equal(res.body.revision,1);
  await routes.get.at(-1)({query:{month}},res,next);
  assert.equal(res.body.products[0].cost,30000);
  assert.equal(res.body.changed,false);
  await routes.put.at(-1)({body:data},res,next);
  assert.equal(res.code,409);
  base.sales[0].total=1500;
  await routes.get.at(-1)({query:{month}},res,next);
  assert.equal(res.body.changed,true);
  console.log("PASS monthly profit, missing inputs, cost retention, stale writes and owner guards");
})();
