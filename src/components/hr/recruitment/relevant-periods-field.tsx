import type { RelevantPeriod } from '@/lib/kiosk-experience';

export function RelevantPeriodsField({ value, onChange }: {
  value: RelevantPeriod[] | undefined;
  onChange: (periods: RelevantPeriod[] | undefined) => void;
}) {
  const blank = () => ({ work: '', start: '', end: '' });
  const mode = value === undefined ? 'pending' : value.length ? 'periods' : 'none';
  const currentMonth = new Date().toISOString().slice(0, 7);
  function update(index: number, change: Partial<RelevantPeriod>) {
    onChange(value?.map((row, i) => i === index ? { ...row, ...change } : row));
  }
  return <fieldset className="space-y-3">
    <legend className="font-bold">Tempo nas atividades de Atendente</legend>
    <p>Informe os meses em que praticou atendimento, vendas ou operação de máquina de sorvete em cada trabalho. Para atividades atuais, use o mês atual.</p>
    <select aria-label="Experiência relevante" className="fld" value={mode}
      onChange={e => onChange(e.target.value === 'none' ? [] : e.target.value === 'periods' ? [blank()] : undefined)}>
      <option value="pending">Período a confirmar</option>
      <option value="none">Ainda não exerci essas atividades</option>
      <option value="periods">Informar períodos</option>
    </select>
    {value?.map((row, i) => <fieldset key={i} className="grid gap-2 rounded border p-3">
      <legend>Período {i + 1}</legend>
      <label>Trabalho e atividade<input className="fld" required maxLength={160} value={row.work} onChange={e => update(i, { work: e.target.value })} /></label>
      <label>Primeiro mês<input className="fld" type="month" required max={currentMonth} value={row.start} onChange={e => update(i, { start: e.target.value })} /></label>
      <label>Último mês<input className="fld" type="month" required min={row.start} max={currentMonth} value={row.end} onChange={e => update(i, { end: e.target.value })} /></label>
      <button type="button" onClick={() => onChange(value.length === 1 ? undefined : value.filter((_, j) => i !== j))}>Remover período</button>
    </fieldset>)}
    {mode === 'periods' && (value?.length ?? 0) < 100 && <button type="button" onClick={() => onChange([...(value ?? []), blank()])}>Adicionar outro período</button>}
  </fieldset>;
}
