import test from'node:test';import assert from'node:assert/strict';import{createBrowserNetworkTimeline,clientAcquisitionBudgets}from'../../test/support/browser-network-timing.mjs';
const request=(t,id,path)=>t.request({requestId:id,timestamp:Number(id)/1000,request:{method:'GET',url:'http://fixture.test'+path}});
test('browser-native lifecycle distinguishes true three-slot overlap from late body observers',()=>{
 const t=createBrowserNetworkTimeline(url=>new URL(url).pathname.startsWith('/api/client/'));
 request(t,'0','/api/client/orders/versions');t.headers({requestId:'0',timestamp:0.05,response:{status:200}});t.finish({requestId:'0',timestamp:0.1,encodedDataLength:700});
 for(const id of ['101','102','103'])request(t,id,'/api/client/orders/'+id);
 t.finish({requestId:'101',timestamp:0.2,encodedDataLength:100});request(t,'201','/api/client/orders/201');
 t.finish({requestId:'201',timestamp:0.3,encodedDataLength:100});t.finish({requestId:'102',timestamp:0.4,encodedDataLength:100});t.finish({requestId:'103',timestamp:0.5,encodedDataLength:100});
 const r=t.report();assert.equal(r.detailNetworkPeak,3);assert.equal(r.versionNetworkCompletedBeforeDetails,true);assert.match(r.parsing,/Not observable/);
 assert.deepEqual(Object.keys(r.requests[0]).sort(),['encodedDataLength','finished','headersAt','id','path','query','started','status']);
});
test('observer exposes a genuine fourth overlap and does not force a missing/failed version PASS',()=>{
 const t=createBrowserNetworkTimeline(()=>true);for(const id of ['1','2','3','4'])request(t,id,'/api/client/orders/'+id);assert.equal(t.report().detailNetworkPeak,4);assert.equal(t.report().versionNetworkCompletedBeforeDetails,false);
 t.request({requestId:'secret',timestamp:0,request:{method:'POST',url:'http://fixture.test/api/auth/login',postData:'never recorded'}});assert(!t.report().requests.some(x=>x.id==='secret'));
});
test('five real initial acquisitions plus one natural maintenance each allow six profile/list/version/notification reads',()=>{
 const b=clientAcquisitionBudgets({samples:5,maintenance:1,orderIds:['18446744073709551615','19']});assert.deepEqual(b,{profile:6,orderList:6,versions:6,notifications:6,details:{'19':5,'18446744073709551615':5},newLogins:1,maintenanceDetailGets:0});assert.throws(()=>clientAcquisitionBudgets({orderIds:['19','19']}));
});
