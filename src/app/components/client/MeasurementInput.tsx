import { useId, useRef, useState } from 'react';
import { isCompleteMeasurement, isMeasurementEditingValue, normalizeMeasurement } from './measurementValidation.mjs';

export function MeasurementInput({ value, onChange, label, required }: { value: string; onChange: (value: string) => void; label: string; required: boolean }) {
  const [error, setError] = useState('');
  const feedback = useId();
  const selection = useRef<[number, number]>([0, 0]);
  const restoredInvalid = value !== '' && !isMeasurementEditingValue(value);
  return <>
    <input type="text" inputMode="decimal" aria-label={label} aria-required={required}
      value={value} aria-invalid={restoredInvalid || Boolean(error)} aria-describedby={restoredInvalid || error ? feedback : undefined}
      onSelect={event => { selection.current = [event.currentTarget.selectionStart ?? 0, event.currentTarget.selectionEnd ?? 0]; }}
      onBeforeInput={event => { selection.current = [event.currentTarget.selectionStart ?? 0, event.currentTarget.selectionEnd ?? 0]; }}
      onChange={event => {
        if (isMeasurementEditingValue(event.currentTarget.value)) { setError(''); onChange(event.currentTarget.value); }
        else {
          event.currentTarget.value = value;
          event.currentTarget.setSelectionRange(...selection.current);
          setError('Use digits and at most one decimal point.');
        }
      }}
      onPaste={event => {
        const input = event.currentTarget;
        const next = value.slice(0, input.selectionStart ?? 0) + event.clipboardData.getData('text') + value.slice(input.selectionEnd ?? value.length);
        if (!isMeasurementEditingValue(next)) { event.preventDefault(); setError('Use digits and at most one decimal point.'); }
      }}
      onBlur={() => {
        if (value && !isCompleteMeasurement(value)) setError('Enter a complete decimal measurement.');
        else { setError(''); onChange(normalizeMeasurement(value)); }
      }}
      className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white"
      style={{ fontSize: 13 }} />
    {(restoredInvalid || error) && <p id={feedback} role="alert" className="font-dm mt-1 text-red-700" style={{ fontSize: 11 }}>{error || 'Enter a complete decimal measurement.'}</p>}
  </>;
}
