"use client";

import { fieldCorrectionInputValue, type CorrectionField, type CorrectionInput } from "@/lib/hr/onboarding-field-corrections";

export type RequestedField = CorrectionField & { reason: string; values: Record<string, unknown> };
export type CorrectionValues = Record<string, Record<string, unknown>>;

/** Os campos que o RH pediu, já com o que a pessoa enviou antes. */
export function CorrectionFields({ fields, values, onChange, disabled }: {
  fields: RequestedField[];
  values: CorrectionValues;
  onChange: (fieldId: string, key: string, value: unknown) => void;
  disabled?: boolean;
}) {
  return (
    <>
      {fields.map(field => (
        <fieldset key={field.id} className="rounded-[18px] border border-[#2A1F2A]/10 p-4">
          <legend className="px-1 text-sm font-bold">{field.label}</legend>
          <p className="text-xs font-semibold text-amber-800">{field.reason}</p>
          <div className={`mt-3 grid gap-3 ${field.inputs.length > 1 ? "md:grid-cols-2" : ""}`}>
            {field.inputs.map(input => (
              <CorrectionControl
                key={input.key}
                input={input}
                value={values[field.id]?.[input.key]}
                onChange={value => onChange(field.id, input.key, value)}
                disabled={disabled}
              />
            ))}
          </div>
        </fieldset>
      ))}
    </>
  );
}

function CorrectionControl({ input, value, onChange, disabled }: {
  input: CorrectionInput;
  value: unknown;
  onChange: (value: unknown) => void;
  disabled?: boolean;
}) {
  const text = fieldCorrectionInputValue(value);
  const required = !input.optional;
  if (input.type === "checkbox") {
    return (
      <label className="flex items-center gap-2 text-xs font-bold">
        <input type="checkbox" checked={value === true} disabled={disabled} onChange={event => onChange(event.target.checked)} className="h-4 w-4" />
        {input.label}
      </label>
    );
  }
  if (input.type === "multi") {
    const selected = Array.isArray(value) ? value.map(String) : [];
    return (
      <div className="text-xs font-bold md:col-span-2">
        {input.label}
        <div className="mt-1.5 grid gap-1.5">
          {input.options?.map(option => (
            <label key={option.value} className="flex items-center gap-2 font-semibold">
              <input
                type="checkbox"
                className="h-4 w-4"
                disabled={disabled}
                checked={selected.includes(option.value)}
                onChange={event => onChange(event.target.checked ? [...selected, option.value] : selected.filter(item => item !== option.value))}
              />
              {option.label}
            </label>
          ))}
        </div>
      </div>
    );
  }
  return (
    <label className="block text-xs font-bold">
      {input.label}{input.optional ? " (opcional)" : ""}
      {input.type === "select" ? (
        <select value={text} required={required} disabled={disabled} onChange={event => onChange(event.target.value)} className="fld mt-1.5">
          <option value="">Selecione</option>
          {input.options?.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      ) : input.type === "textarea" ? (
        <textarea value={text} rows={3} maxLength={input.maxLength} required={required} disabled={disabled} onChange={event => onChange(event.target.value)} className="fld mt-1.5" />
      ) : (
        <input
          type={input.type === "date" ? "date" : input.type === "tel" ? "tel" : "text"}
          inputMode={input.type === "cpf" ? "numeric" : undefined}
          value={input.type === "date" ? text.slice(0, 10) : text}
          maxLength={input.maxLength}
          required={required}
          disabled={disabled}
          autoComplete="off"
          onChange={event => onChange(event.target.value)}
          className="fld mt-1.5"
        />
      )}
    </label>
  );
}
