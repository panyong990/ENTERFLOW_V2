import {performance} from 'node:perf_hooks';
import {currentRequestId} from '../config/request-context.js';

// A cache lives for one read response on one connection. It never crosses an
// authorization boundary or survives a mutation. Failed reads remain retryable.
export function createOrderReadContext(connection,{onComplete=()=>{},memoize=true}={}) {
  const results=new Map();const started=performance.now();let queries=0,reused=0,queryMs=0;
  return {
    async execute(sql,values=[]){
      const cacheable=memoize&&/^\s*(SELECT|WITH)\b/i.test(sql)&&!(/\b(INSERT|UPDATE|DELETE|REPLACE|CALL)\b/i.test(sql));
      const key=cacheable?JSON.stringify([sql,values]):null;
      if(key&&results.has(key)){reused++;return structuredClone(await results.get(key));}
      const start=performance.now();queries++;
      const pending=connection.execute(sql,values);
      if(key)results.set(key,pending);
      try{return structuredClone(await pending);}catch(error){if(key)results.delete(key);throw error;}
      finally{queryMs+=performance.now()-start;}
    },
    complete(){const metrics={requestId:currentRequestId(),queries,reused,queryMs:Math.round(queryMs),elapsedMs:Math.round(performance.now()-started)};onComplete(metrics);return metrics;},
  };
}
