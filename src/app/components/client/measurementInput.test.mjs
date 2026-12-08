import test from 'node:test';
import assert from 'node:assert/strict';
import {MEASUREMENT_FIELDS,isMeasurementEditingValue,isCompleteMeasurement,normalizeMeasurement,normalizeProductMeasurements,invalidMeasurementField} from './measurementValidation.mjs';
import {validateClientInquiryDraft} from './inquiryValidation.mjs';

test('whole and decimal editing preserves every digit and normalizes only leading/trailing decimal notation',()=>{
 for(const value of ['1','10','100','100.5','100.25','0.5','0.125','0','000.125','123.12345678901234567890']){assert.ok(isMeasurementEditingValue(value));assert.ok(isCompleteMeasurement(value));assert.equal(normalizeMeasurement(value),value);}
 assert.equal(normalizeMeasurement('.5'),'0.5');assert.equal(normalizeMeasurement('100.'),'100');assert.equal(normalizeMeasurement('0.'),'0');
 for(const value of ['', '.']){assert.ok(isMeasurementEditingValue(value));assert.equal(isCompleteMeasurement(value),false);assert.equal(normalizeMeasurement(value),value);}
});
test('malformed values are rejected whole without stripping characters or changing their meaning',()=>{
 for(const value of ['.e-2222','abc','1e5','1E5','-100','+100','12.5.6','1,000',' 10','10 ','1 0','1+2','2*3','10mm','10cm','%','Infinity','NaN','1/2','1\n','??','??']){assert.equal(isMeasurementEditingValue(value),false,value);assert.equal(isCompleteMeasurement(value),false,value);assert.equal(normalizeMeasurement(value),value);}
 assert.equal(isCompleteMeasurement('9'.repeat(400)),false);assert.equal(isCompleteMeasurement(10),false);
});
test('all configured dimension keys guard restored and hidden invalid values; optional blanks never become zero',()=>{
 assert.equal(MEASUREMENT_FIELDS.length,19);
 for(const key of MEASUREMENT_FIELDS){assert.equal(invalidMeasurementField({[key]:'1E5'}),key);assert.equal(invalidMeasurementField({[key]:'.'}),key);assert.equal(invalidMeasurementField({[key]:''}),undefined);assert.equal(invalidMeasurementField({[key]:null}),undefined);assert.equal(invalidMeasurementField({[key]:'0'}),undefined);}
 const original={od1:'.125',od2:'',height:'100.',media:'Microglass - 1e5 + mm'};const normalized=normalizeProductMeasurements(original);assert.deepEqual(normalized,{...original,od1:'0.125',height:'100'});assert.equal(original.od1,'.125');assert.equal(invalidMeasurementField({height:'1'.repeat(101)},100),'height');
});
test('submission boundary rejects every malformed measurement but retains optional/text/string and precision contracts',()=>{
 const input=specifications=>({contactPerson:'Synthetic Contact',paymentTermCode:'NET30',products:[{type:'HYDFIL',filterName:'Synthetic filter',quantity:10,specifications}]});
 for(const key of MEASUREMENT_FIELDS){for(const value of ['1e5','-100','12.5.6','.',' '])assert.match(validateClientInquiryDraft(input({[key]:value})),/complete decimal/);}
 assert.equal(validateClientInquiryDraft(input({od1:'0.12345678901234567890',od2:'',height:'0',media:'Text + symbols - mm'})),null);
});
