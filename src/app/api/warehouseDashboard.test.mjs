import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {transformSync} from "esbuild";

const source=fs.readFileSync(
  new URL("./warehouseDashboard.ts",import.meta.url),"utf8"
);

const stubbed=source.replace(
  /import\s*\{\s*api\s*\}\s*from\s*["']\.\/client["'];?/,
  "const api=async()=>globalThis.__warehouseDashboardTestPayload;"
);

assert.notEqual(stubbed,source);

const js=transformSync(stubbed,{
  loader:"ts",format:"esm"
}).code;

const {getWarehouseDashboard}=await import(
  "data:text/javascript;base64,"+
  Buffer.from(js).toString("base64")
);

const valid={
  trackedRawMaterialItems:2,
  finishedGoods:{
    recordedItems:1,totalQuantity:"10.0000"
  },
  lowStock:{
    confirmedItems:1,unverifiedItems:0,complete:true
  },
  lowStockAlerts:[{
    id:"1",name:"Test Material",unit:"pcs",
    current:"5.0000",minimum:"10.0000",status:"low-stock"
  }],
  topClientsByOrders:{
    total:1,items:[{
      clientId:"1",client:"Test Client",totalOrders:1
    }]
  },
  readyForDispatch:{
    total:"1",items:[{
      id:"1",joNumber:"JO-TEST",client:"Test Client",
      product:"Test Filter",totalQuantity:"10.0000",
      completedAt:"2026-12-04T08:00:00Z",
      status:"ready_for_dispatch"
    }]
  },
  recentActivity:[{
    id:"movement-1",date:"2026-12-04T08:00:00Z",
    title:"Material consumed",subject:"Test Material",
    kind:"consumption",actorId:"1",
    oldQty:"10.0000",newQty:"8.0000",
    quantityChange:"-2.0000"
  }],
  recentActivityComplete:false
};

async function request(mutate=()=>{}){
  const payload=structuredClone(valid);
  mutate(payload);

  globalThis.__warehouseDashboardTestPayload=payload;

  try{
    return await getWarehouseDashboard();
  }finally{
    delete globalThis.__warehouseDashboardTestPayload;
  }
}

test("Valid warehouse dashboard is accepted",async()=>{
  assert.deepEqual(await request(),valid);
});

const invalidCases=[
  ["Impossible stock counts",d=>{
    d.lowStock.unverifiedItems=2;
    d.lowStock.complete=false;
  }],
  ["Low-stock quantity above threshold",d=>{
    d.lowStockAlerts[0].current="11.0000";
  }],
  ["Out-of-stock with positive quantity",d=>{
    d.lowStockAlerts[0].status="out-of-stock";
  }],
  ["Low-stock missing threshold",d=>{
    d.lowStockAlerts[0].minimum=null;
  }],
  ["Duplicate stock alert identity",d=>{
    d.lowStock.confirmedItems=2;
    d.lowStockAlerts.push({...d.lowStockAlerts[0]});
  }],
  ["Zero finished goods with positive units",d=>{
    d.finishedGoods.recordedItems=0;
  }],
  ["Positive finished goods count with zero units",d=>{
    d.finishedGoods.totalQuantity="0.0000";
  }],
  ["Incorrect movement arithmetic",d=>{
    d.recentActivity[0].quantityChange="-9.0000";
  }],
  ["Duplicate dispatch identity",d=>{
    d.readyForDispatch.total="2";
    d.readyForDispatch.items.push({...d.readyForDispatch.items[0]});
  }],
  ["Duplicate client identity",d=>{
    d.topClientsByOrders.total=2;
    d.topClientsByOrders.items.push({...d.topClientsByOrders.items[0]});
  }],
  ["Duplicate activity identity",d=>{
    d.recentActivity.push({...d.recentActivity[0]});
  }],
  ["Unsupported quantity precision",d=>{
    d.lowStockAlerts[0].current="5.00001";
  }]
];

for(const [name,mutate] of invalidCases){
  test(name+" is rejected",async()=>{
    await assert.rejects(request(mutate),
      /Invalid Warehouse Dashboard response/);
  });
}

test("Verified zero stock needs no verified threshold",async()=>{
  const result=await request(d=>{
    d.lowStockAlerts[0].current="0.0000";
    d.lowStockAlerts[0].minimum=null;
    d.lowStockAlerts[0].status="out-of-stock";
  });

  assert.equal(result.lowStockAlerts[0].status,"out-of-stock");
});

test("Unknown previous stock remains unknown",async()=>{
  const result=await request(d=>{
    d.recentActivity[0].kind="adjustment";
    d.recentActivity[0].oldQty=null;
    d.recentActivity[0].quantityChange=null;
  });

  assert.equal(result.recentActivity[0].oldQty,null);
});

test("Large decimal movement arithmetic is exact",async()=>{
  const result=await request(d=>{
    d.recentActivity[0].oldQty="10000000000000.0001";
    d.recentActivity[0].newQty="10000000000000.0000";
    d.recentActivity[0].quantityChange="-0.0001";
  });

  assert.equal(result.recentActivity[0].quantityChange,"-0.0001");
});

test("A genuine empty dashboard remains valid",async()=>{
  const result=await request(d=>{
    d.trackedRawMaterialItems=0;
    d.finishedGoods={recordedItems:0,totalQuantity:"0.0000"};
    d.lowStock={confirmedItems:0,unverifiedItems:0,complete:true};
    d.lowStockAlerts=[];
    d.topClientsByOrders={total:0,items:[]};
    d.readyForDispatch={total:"0",items:[]};
    d.recentActivity=[];
  });

  assert.equal(result.trackedRawMaterialItems,0);
});
