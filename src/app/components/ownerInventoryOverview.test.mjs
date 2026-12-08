import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyMaterial,buildInventoryOverview,formatVerifiedQuantity
} from "./ownerInventoryOverview.mjs";

const item={
  id:"1",name:"Material",
  categoryId:"1",category:"filter_media",
  qtyInStock:"20.0000",quantityStatus:"verified",
  threshold:"10.0000",thresholdStatus:"verified"
};

test('verified quantity display preserves exact stock decimals, zeros and unavailable values',()=>{
  assert.equal(formatVerifiedQuantity('999999999999999.9999','verified'),'999,999,999,999,999.9999');
  assert.equal(formatVerifiedQuantity('001234.3400','verified'),'1,234.34');
  assert.equal(formatVerifiedQuantity('0.0000','verified'),'0');
  for(const [value,status] of [[null,'verified'],['0','unknown'],['bad','verified'],['-1','verified']])
    assert.equal(formatVerifiedQuantity(value,status),null);
});

test("Verified stock above threshold is healthy",()=>{
  assert.equal(classifyMaterial(item).status,"healthy");
});

test("Stock equal to threshold is low",()=>{
  assert.equal(classifyMaterial({
    ...item,qtyInStock:"10"
  }).status,"low");
});

test("Verified zero is out of stock even without threshold",()=>{
  assert.equal(classifyMaterial({
    ...item,qtyInStock:"0",thresholdStatus:"unknown"
  }).status,"out");
});

test("Unknown and provisional stock are not verified zero",()=>{
  for(const quantityStatus of ["unknown","provisional_sample"]){
    assert.equal(classifyMaterial({
      ...item,qtyInStock:"0",quantityStatus
    }).status,"unknown");
  }
});

test("Missing quantities and unverified thresholds remain unknown",()=>{
  for(const patch of [
    {qtyInStock:null},
    {qtyInStock:""},
    {qtyInStock:-1},
    {threshold:null},
    {thresholdStatus:"provisional_sample"}
  ]){
    assert.equal(classifyMaterial({
      ...item,...patch
    }).status,"unknown");
  }
});

test("Categories and mutually exclusive counts reconcile",()=>{
  const report=buildInventoryOverview({materials:[
    item,
    {...item,id:"2",qtyInStock:"5"},
    {...item,id:"3",qtyInStock:"0"},
    {...item,id:"4",categoryId:null,category:null,
      quantityStatus:"unknown"}
  ]});

  assert.equal(report.total,4);
  assert.deepEqual(report.counts,{
    healthy:1,low:1,out:1,unknown:1
  });
  assert.equal(report.categories[0].total,3);
  assert.equal(report.categories[1].label,"Uncategorized");
});

test("Empty inventory is valid; malformed inventory is not",()=>{
  assert.equal(buildInventoryOverview({materials:[]}).total,0);
  assert.throws(()=>buildInventoryOverview({}));
  assert.throws(()=>buildInventoryOverview({materials:[item,item]}));
});


test("Exact four-decimal stock classification",()=>{
  const large={
    ...item,
    qtyInStock:"10000000000000.0001",
    threshold:"10000000000000.0000"
  };

  assert.equal(classifyMaterial(large).status,"healthy");

  assert.equal(classifyMaterial({
    ...large,qtyInStock:"10000000000000.0000"
  }).status,"low");

  assert.equal(classifyMaterial({
    ...large,qtyInStock:"9999999999999.9999"
  }).status,"low");

  assert.equal(classifyMaterial({
    ...item,qtyInStock:"0.0001",threshold:"0.0000"
  }).status,"healthy");

  assert.equal(classifyMaterial({
    ...item,qtyInStock:"0.00001"
  }).status,"unknown");
});
