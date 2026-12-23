'use strict';
const assert=require('node:assert/strict');
const {registerCollections,validateCards,readCollectionCards,publicCollectionCards}=require('../services/store/collections');
const id='a'.repeat(64),card={id:'collection-hoodies',label:'Hoodies',kind:'category',value:'Hoodies',photo:'/product-media/'+id+'.webp',enabled:true};
const hidden={...card,id:'collection-men',kind:'legacy',value:'men',label:'Men',enabled:false,photo:''};
let rec=null,found=true,writes=0,audits=0;
const pool={query:async(sql,args)=>{
  if(sql.startsWith('SELECT data'))return {rows:rec===null?[]:[{data:rec}]};
  if(sql.startsWith('SELECT id FROM product_catalogue_media'))return {rows:found?args[0].map(id=>({id})):[]};
  if(sql.startsWith('INSERT INTO store_settings')){writes++;rec=JSON.parse(args[1]);return {rows:[]};}
  throw Error(sql);
}};
const admin=()=>{},owner=()=>{},routes={};
registerCollections({get:(p,...h)=>routes['get '+p]=h,put:(p,...h)=>routes['put '+p]=h},{pool,requireAdmin:admin,requireOwner:owner,audit:async()=>audits++});
const url='/api/admin/storefront/collections';
assert.deepEqual(routes['get '+url].slice(0,2),[admin,owner]);assert.deepEqual(routes['put '+url].slice(0,2),[admin,owner]);
const response=()=>({code:200,set(){},status(n){this.code=n;return this},json(x){this.data=x;return this}});
(async()=>{
 assert.equal(await publicCollectionCards(pool),null);
 for(const bad of [[{...card,id:'shop'}],[{...card,photo:'https://unknown.invalid/cover'}],[{...card,kind:'legacy',value:'random'}],[card,card],[{...card,enabled:'yes'}],[{...card,label:''}],Array(13).fill(card)])assert.throws(()=>validateCards(bad));
 let res=response();found=false;
 await routes['put '+url].at(-1)({body:{cards:[card]},session:{}},res,e=>{throw e});
 assert.equal(res.code,400);assert.equal(writes,0);
 found=true;res=response();
 await routes['put '+url].at(-1)({body:{cards:[card,hidden]},session:{}},res,e=>{throw e});
 assert.equal(res.code,200);assert.deepEqual(res.data.cards,[card,hidden]);assert.equal(writes,1);assert.equal(audits,1);
 assert.deepEqual(await readCollectionCards(pool),[card,hidden]);assert.deepEqual(await publicCollectionCards(pool),[card]);
 res=response();await routes['get '+url].at(-1)({},res,e=>{throw e});assert.deepEqual(res.data.cards,[card,hidden]);
 res=response();await routes['put '+url].at(-1)({body:{cards:[]},session:{}},res,e=>{throw e});assert.deepEqual(await publicCollectionCards(pool),[]);
 console.log('PASS collections owner gates, order, labels, target, cover validation, disabled cards and saved empty configuration');
})().catch(e=>{console.error(e);process.exitCode=1});
