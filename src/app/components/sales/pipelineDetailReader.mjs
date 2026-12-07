import {pipelineRowSignature,shouldRefreshPipelineDetail} from './pipelineRefreshPolicy.mjs';

// One queue for automatic and explicit reads keeps the four-request bound even
// when a row changes or a mutation completes during an existing batch.
export function createPipelineDetailReader({load,apply,onError=()=>{},now=()=>Date.now(),concurrency=4,automatic=true}){
  const cache=new Map(),errors=new Map(),pending=new Map();
  const watched=new Map();
  let rows=new Map(),queue=[],active=0,disposed=false;
  function cancel(task){task.controller.abort();task.resolve(false);if(pending.get(task.id)===task)pending.delete(task.id);}
  function drain(){
    while(!disposed&&active<concurrency&&queue.length){
      const task=queue.shift();if(task.controller.signal.aborted)continue;
      active++;
      Promise.resolve().then(()=>!disposed&&!task.controller.signal.aborted?load(task.id,task.controller.signal):undefined).then(detail=>{
        if(disposed||task.controller.signal.aborted||pending.get(task.id)!==task)return false;
        if(detail.id!==task.id||!Array.isArray(detail.items))throw Error('Invalid order details');
        cache.set(task.id,{signature:task.signature,fetchedAt:now(),detail});errors.delete(task.id);apply(task.id,detail);return true;
      }).catch(cause=>{
        if(!disposed&&!task.controller.signal.aborted&&pending.get(task.id)===task){errors.set(task.id,true);onError(task.id,cause);}
        return false;
      }).then(result=>{active--;if(pending.get(task.id)===task)pending.delete(task.id);task.resolve(result);drain();});
    }
  }
  function read(row,force=false){
    const id=String(row.id),signature=pipelineRowSignature(row),prior=pending.get(id);
    if(prior&&!force&&prior.signature===signature)return prior.promise;
    if(prior)cancel(prior);
    if(!shouldRefreshPipelineDetail(row,cache.get(id),{now:now(),force,failed:errors.has(id)}))return Promise.resolve(true);
    let resolve;const promise=new Promise(done=>{resolve=done;});
    const task={id,signature,controller:new AbortController(),promise,resolve};pending.set(id,task);queue.push(task);drain();return promise;
  }
  return {
    updateRows(next,{forceWatched=false}={}){
      if(disposed)return Promise.resolve([]);
      rows=new Map(next.map(row=>[String(row.id),row]));
      for(const task of pending.values()){const row=rows.get(task.id);if(!row||pipelineRowSignature(row)!==task.signature)cancel(task);}
      for(const id of cache.keys())if(!rows.has(id)){cache.delete(id);errors.delete(id);}
      return Promise.all(next.filter(row=>automatic||watched.has(String(row.id))).map(row=>read(row,forceWatched&&watched.has(String(row.id))&&!pending.has(String(row.id)))));
    },
    watchOrder(id){id=String(id);if(disposed)return()=>{};watched.set(id,(watched.get(id)??0)+1);const row=rows.get(id);if(row)void read(row);return()=>{const count=watched.get(id)??0;if(count<=1)watched.delete(id);else watched.set(id,count-1);};},
    refreshOrder(id){const row=rows.get(String(id));return !disposed&&row?read(row,true):Promise.resolve(false);},
    dispose(){disposed=true;for(const task of pending.values())cancel(task);queue=[];cache.clear();errors.clear();watched.clear();},
    cache,
  };
}
