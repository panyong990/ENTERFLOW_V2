import test from 'node:test';
import assert from 'node:assert/strict';
import {isCompleteMaterialQuantity,isMaterialQuantityEditingValue,normalizeMaterialQuantity,materialQuantityText,validMaterialConsumption} from './materialQuantity.mjs';
import {quotationDecimal,rounded,quotationLineCents} from '../../../../shared/quotationPricing.mjs';

test('material quantities support non-negative decimals, editing states and existing numeric representation',()=>{
 for(const text of ['0','1','10','0.008','0.125','2.5','10.75','0.1234567890123456']){assert.ok(isCompleteMaterialQuantity(text));assert.ok(validMaterialConsumption(Number(text)));}
 for(const text of ['','.']){assert.ok(isMaterialQuantityEditingValue(text));assert.equal(isCompleteMaterialQuantity(text),false);}
 assert.equal(normalizeMaterialQuantity('.008'),'0.008');assert.equal(normalizeMaterialQuantity('1.'),'1');
 for(const value of [0,0.008,0.0000001,1e21]){assert.equal(Number(materialQuantityText(value)),value);assert.doesNotMatch(materialQuantityText(value),/[eE+]/);}
 for(const value of [-1,NaN,Infinity,'1',null])assert.equal(validMaterialConsumption(value),false);
});
test('invalid text is rejected whole, never stripped or made positive',()=>{
 for(const text of ['-1','-0.008','+1','1e5','1E5','1.2.3','abc','10kg','1,000',' 1','1 ','1\n','1+2','2*3','1/2','%','１２']){assert.equal(isMaterialQuantityEditingValue(text),false,text);assert.equal(isCompleteMaterialQuantity(text),false,text);assert.equal(normalizeMaterialQuantity(text),text);}
 assert.equal(isCompleteMaterialQuantity('9'.repeat(400)),false);
});
test('PHP10500 per roll at 0.008 roll/filter for ten filters gives PHP84, 0.08 roll and PHP840 using existing pricing arithmetic',()=>{
 const price=quotationDecimal('10500'),qty=quotationDecimal('0.008');
 const unit=rounded(price*qty,10000n);assert.equal(unit,840000n);assert.equal(qty*10n,800n);assert.equal(quotationLineCents(unit,10n),84000n);
});
