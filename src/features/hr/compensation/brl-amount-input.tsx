'use client';

import { Input } from '@/components/ui/input';
import { formatBrlCurrency, parseBrlCurrency } from './brl-currency';

/** Integer typing stays before the generated decimal comma; an explicit comma edits cents. */
export function BrlAmountInput({ id, value, onChange, required, disabled }: { id: string; value: number | null; onChange: (value: number | null) => void; required?: boolean; disabled?: boolean }) {
  const display = value == null ? '' : formatBrlCurrency(value);
  return <Input id={id} type="text" inputMode="decimal" value={display} required={required} disabled={disabled} placeholder="R$ 0,00"
    onFocus={event => {
      const input = event.currentTarget;
      requestAnimationFrame(() => { const comma = input.value.indexOf(','); if (comma >= 0) input.setSelectionRange(comma, comma); });
    }}
    onKeyDown={event => {
      if (event.key !== ',') return;
      const input = event.currentTarget;
      const comma = input.value.indexOf(',');
      if (comma >= 0) { event.preventDefault(); input.setSelectionRange(comma + 1, input.value.length); }
    }}
    onPaste={event => {
      event.preventDefault();
      const pasted = parseBrlCurrency(event.clipboardData.getData('text'));
      if (pasted == null || pasted < 0) return;
      const input = event.currentTarget;
      onChange(Math.round(pasted * 100) / 100);
      requestAnimationFrame(() => { const comma = input.value.indexOf(','); input.setSelectionRange(comma, comma); });
    }}
    onChange={event => {
      const input = event.currentTarget;
      const raw = input.value;
      if (!/\d/.test(raw)) { onChange(null); return; }
      const parsed = parseBrlCurrency(raw);
      if (parsed == null || parsed < 0) return;
      const digitsBeforeCaret = raw.slice(0, input.selectionStart ?? raw.length).replace(/\D/g, '').length;
      onChange(Math.round(parsed * 100) / 100);
      requestAnimationFrame(() => {
        let seen = 0;
        let caret = input.value.length;
        for (let i = 0; i < input.value.length; i++) {
          if (/\d/.test(input.value[i])) seen++;
          if (seen === digitsBeforeCaret && digitsBeforeCaret > 0) { caret = i + 1; break; }
        }
        input.setSelectionRange(caret, caret);
      });
    }} />;
}
