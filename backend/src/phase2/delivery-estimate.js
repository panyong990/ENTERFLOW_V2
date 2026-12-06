import {date,requireThat} from "./core.js";
import {DELIVERY_METHOD_NAMES} from "./delivery-method.js";

export function resolveDispatchEstimate(
  method,stored,proposed,today
){
  requireThat(DELIVERY_METHOD_NAMES.includes(method));

  const previous=stored==null?null:date(stored);

  if(method==="Client Pick-up"){
    requireThat(proposed===undefined);
    return previous;
  }

  let estimate=previous;

  if(proposed!==undefined){
    requireThat(typeof proposed==="string");
    estimate=date(proposed);

    if(estimate!==previous)
      requireThat(estimate>=date(today));
  }

  if(method==="Company Vehicle")
    requireThat(estimate!==null);

  return estimate;
}
