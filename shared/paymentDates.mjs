import {manilaDate,quotationCivilDate,quotationDaysBetween} from './quotationValidity.mjs';

// API DATE values and the existing English display labels both retain their
// recorded calendar day. Never parse a display label in the browser timezone.
export function paymentCivilDate(value){
 const iso=quotationCivilDate(value);
 if(iso)return iso;
 if(typeof value!=='string')return undefined;
 const match=/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2}), (\d{4})$/.exec(value);
 if(!match)return undefined;
 const month=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].indexOf(match[1])+1;
 return quotationCivilDate(`${match[3]}-${String(month).padStart(2,'0')}-${match[2].padStart(2,'0')}`);
}
export function financialDaysRemaining(dueOn,now=new Date()){
 return quotationDaysBetween(manilaDate(now),paymentCivilDate(dueOn));
}
