"use strict";
const assert=require("node:assert/strict");
const register=require("../services/store/admin-catalogue");
(async()=>{
 const routes={};let cats=[{name:"Shirts",count:2},{name:"Hoodies",count:0}],queries=[];
 const db={async query(sql,p=[]){
   queries.push(sql);
   if(sql.includes("SELECT c.name"))return{rows:cats.map(x=>({...x}))};
   if(sql.startsWith("DELETE FROM product_categories")){cats=cats.filter(x=>x.name!==p[0]);return{rowCount:1};}
   if(sql.startsWith("UPDATE product_categories")){cats.find(x=>x.name===p[0]).name=p[1];return{rowCount:1};}
   if(sql.startsWith("UPDATE products"))return{rowCount:2};
   if(sql.startsWith("INSERT INTO product_categories")){
     if(cats.some(x=>x.name.toLowerCase()===p[0].toLowerCase()))return{rowCount:0};
     cats.push({name:p[0],count:0});return{rowCount:1};
   }
   return{rows:[],rowCount:0};
 },release(){}};
 const app={};for(const m of ["get","post","patch","delete"])app[m]=(path,...args)=>routes[m+" "+path]=args.at(-1);
 register(app,{pool:{connect:async()=>db},requireAdmin(){},requireOwner(){},requirePermission:()=>()=>{},cleanText:String,audit:async()=>{}});
 async function req(m,body){
   let out;const res={statusCode:200,status(n){this.statusCode=n;return this},json(data){out={status:this.statusCode,...data};return this}};
   await routes[m+" /api/admin/catalogue/categories"]({body,adminSession:{}},res,e=>{throw e});return out;
 }
 const cases=[
  ["occupied category cannot be deleted or moved by deletion","delete",{name:"Shirts",confirmed:true,expectedCount:2,reassignTo:"Hoodies"},409],
  ["unconfirmed deletion","delete",{name:"Hoodies",expectedCount:0},409],
  ["stale count","delete",{name:"Shirts",confirmed:true,expectedCount:0},409],
  ["duplicate rename","patch",{from:"Shirts",to:"hoodies"},409],
  ["rename occupied category","patch",{from:"Shirts",to:"Premium Shirts"},200],
  ["confirmed empty deletion","delete",{name:"Hoodies",confirmed:true,expectedCount:0},200],
  ["add","post",{name:"Kurtis"},201],
  ["case-insensitive duplicate","post",{name:"kurtis"},409],
  ["blank","post",{name:"  "},400]
 ];
 for(const [label,m,body,expected] of cases){const actual=await req(m,body);assert.equal(actual.status,expected,label);console.log("PASS categories: "+label);}
 assert.equal(queries.filter(q=>/^UPDATE products\b/i.test(q)).length,1,"Only rename updates product assignments");
 assert.ok(!queries.some(q=>/DELETE FROM products\b/i.test(q)),"No product deletion SQL");
 assert.deepEqual(cats,[{name:"Premium Shirts",count:2},{name:"Kurtis",count:0}]);
})().catch(e=>{console.error(e);process.exitCode=1;});
