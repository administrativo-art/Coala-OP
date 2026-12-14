"use client";

export function BreakReleaseChoice({ value, onChange }: { value: number | undefined; onChange: (minutes: number | undefined) => void }) {
  return <fieldset className="space-y-2">
    <legend className="text-sm font-bold">Pagamento do intervalo</legend>
    <select aria-label="Pagamento do intervalo" className="rounded border p-2" value={value === undefined ? "" : value === 0 ? "skip" : "pay"}
      onChange={(event) => onChange(event.target.value === "pay" ? -1 : event.target.value === "skip" ? 0 : undefined)}>
      <option value="">Selecione</option><option value="skip">Não pagar</option><option value="pay">Pagar este tempo</option>
    </select>
    {value !== undefined && value !== 0 ? <label className="block text-sm">Minutos a pagar
      <input type="number" min={1} max={120} step={1} value={value > 0 ? value : ""} className="ml-2 w-20 rounded border p-2"
        onChange={(event) => onChange(Number(event.target.value) || -1)} /></label> : null}
  </fieldset>;
}
