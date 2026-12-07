export const ORDER_RECONCILIATION_MS=300_000;
// Opaque graph versions are accepted only with the declared complete contract.
// Failure/missing metadata falls back to the existing authoritative detail read.
export function parseOrderVersions(result,ids){
 if(result?.contract!=='client-order-graph-v1'||!Array.isArray(result.items))return new Map();
 const wanted=new Set(ids),versions=new Map();
 for(const row of result.items){if(!wanted.has(row.id)||versions.has(row.id)||!/^[a-f0-9]{64}$/.test(row.version??''))return new Map();versions.set(row.id,row.version);}
 return versions.size===wanted.size?versions:new Map();
}
export function canReuseOrder(previous,version,row,now=Date.now()){
 return Boolean(previous&&version&&previous.version===version&&previous.row===JSON.stringify(row)&&Number.isFinite(previous.at)&&now>=previous.at&&now-previous.at<ORDER_RECONCILIATION_MS);
}
