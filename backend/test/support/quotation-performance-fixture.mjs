// Pure offline read double. Never creates a pool or imports application config.
export function quotationPerformanceFixture({revisions=3,clientId=null,delayMs=0,missingAddons=false,denied=false,foreignChild=false,failLines=false}={}){
 const calls=[],state={text:'Exact recorded fixture line'};
 const quotes=Array.from({length:revisions},(_,i)=>({id:String(9007199254740993n+BigInt(i)),reference:'FIXTURE-'+i,revisionNumber:i+1,isCurrent:i===revisions-1?1:0,status:i===revisions-1?'accepted':i===0?'draft':'sent',totalAmount:'100.00',subtotal:'100.00',addonsTotal:'0.00',downpaymentPercent:i===revisions-1?'20.00':'50.00',downpaymentAmount:i===revisions-1?'20.00':'50.00',paymentTermCode:'NET30',sentAt:i===0?null:'2026-11-01T00:00:00Z'}));
 const line=q=>({id:q.id,quotationId:q.id,orderItemId:'18446744073709551615',lineNumber:1,description:state.text,subDescription:null,quantity:'10.0000',unitPrice:'9007199254740993.0001',lineTotal:'100.00',uomId:'1',unitLabel:'pc',internalExtra:'must be projected away'});
 const addon=q=>({id:q.id,quotationId:q.id,kind:'packaging',materialId:null,label:'Fixture only',quantity:'1.0000',unitPrice:'0.0000',lineTotal:'0.00',includeInUnitPrice:'0'});
 const connection={async execute(sql,params=[]){calls.push({sql,params:[...params]});if(delayMs)await new Promise(r=>setTimeout(r,delayMs));
  let values=[];
  if(sql.includes('FROM inquiry i JOIN client')&&sql.includes('WHERE i.inquiry_id=?'))values=denied?[]:[{id:'19',clientId:clientId??'1',reference:'INQ-fixture',status:'delivered',updatedAt:'2026-11-01',paymentTermCode:'NET30'}];
  else if(sql.includes('FROM quotation WHERE inquiry_id=?'))values=quotes.filter(q=>!clientId||!['draft','approved'].includes(q.status));
  else if(sql.includes('FROM quotation_item qi JOIN unit_of_measure')){if(failLines)throw Error('offline line read unavailable');values=quotes.filter(q=>params.includes(q.id)).map(line);if(foreignChild&&sql.includes(' IN ('))values.push({...line(quotes[0]),quotationId:'18446744073709551615'});}
  else if(sql.includes('FROM quotation_addon WHERE quotation_id')){if(missingAddons)throw Object.assign(Error('offline optional table absent'),{code:'ER_NO_SUCH_TABLE'});values=quotes.filter(q=>params.includes(q.id)).map(addon);}
  else if(sql.includes('FROM cost_estimate ce JOIN quotation_item'))values=quotes.filter(q=>params.includes(q.id)).map(q=>({id:q.id,quotationItemId:q.id,orderItemId:'18446744073709551615',laborCost:'1.0000',includeLabor:1,markupPercent:'10.00'}));
  // Other named protected reads are empty fixture sections, not a successful DB.
  return [structuredClone(values)];
 },release(){}};
 return{db:{getConnection:async()=>connection},calls,state,quotes};
}
