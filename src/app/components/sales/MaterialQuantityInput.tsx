import { useId, useRef, useState } from 'react';
import { isCompleteMaterialQuantity, isMaterialQuantityEditingValue, normalizeMaterialQuantity } from './materialQuantity.mjs';

export function MaterialQuantityInput({ value, label, onChange }: { value: string; label: string; onChange: (value: string) => void }) {
  const [error, setError] = useState('');
  const feedback = useId();
  const selection = useRef<[number, number]>([0, 0]);
  const invalidRestored = value !== '' && !isMaterialQuantityEditingValue(value);
  return <span className="inline-flex flex-col">
    <input type="text" inputMode="decimal" value={value} aria-label={label}
      aria-invalid={invalidRestored || Boolean(error)} aria-describedby={invalidRestored || error ? feedback : undefined}
      onSelect={event => { selection.current = [event.currentTarget.selectionStart ?? 0, event.currentTarget.selectionEnd ?? 0]; }}
      onBeforeInput={event => { selection.current = [event.currentTarget.selectionStart ?? 0, event.currentTarget.selectionEnd ?? 0]; }}
      onFocus={event => { if (value !== '' && Number(value) === 0) event.currentTarget.select(); }}
      onChange={event => {
        const next = event.currentTarget.value;
        if (isMaterialQuantityEditingValue(next) && (!next || next === '.' || isCompleteMaterialQuantity(next))) { setError(''); onChange(next); }
        else { event.currentTarget.value = value; event.currentTarget.setSelectionRange(...selection.current); setError('Use a finite, non-negative decimal quantity.'); }
      }}
      onPaste={event => {
        const input = event.currentTarget;
        const next = value.slice(0, input.selectionStart ?? 0) + event.clipboardData.getData('text') + value.slice(input.selectionEnd ?? value.length);
        if (!isMaterialQuantityEditingValue(next) || next && next !== '.' && !isCompleteMaterialQuantity(next)) { event.preventDefault(); setError('Use a finite, non-negative decimal quantity.'); }
      }}
      onBlur={() => {
        if (!isCompleteMaterialQuantity(value)) setError('Complete the quantity before applying.');
        else { setError(''); onChange(normalizeMaterialQuantity(value)); }
      }}
      className="font-mono-jb px-2 py-1 rounded border border-slate-200 outline-none focus:border-slate-400 bg-white w-20"
      style={{ fontSize: 12 }} />
    {(invalidRestored || error) && <span id={feedback} role="alert" className="font-dm text-red-700 mt-1 max-w-40" style={{ fontSize: 11 }}>{error || 'Correct the recorded material quantity.'}</span>}
  </span>;
}
