export function Logo() {
  return (
    <img
      src="/images/coala-bio-logo-final.svg"
      alt="Coala Shakes"
      width={112}
      height={51}
      style={{ display: "block", objectFit: "contain" }}
    />
  );
}

export const FALLBACK_PUBLIC_UNITS = [
  "Mix Mateus do João Paulo",
  "Quiosque Shopping do Automóvel",
  "Mix Mateus do Tirirical",
  "Centro de Distribuição – Matriz",
];

export function formatUnitName(value: string) {
  const name = value.trim().replace(/\s+/g, " ");
  const label = name.replace(/^(?:Coala\s+)?(?:Quiosque\s+)?/i, "");
  if (/^(?:Tirimai|Shopping do Automóvel)$/i.test(label)) return FALLBACK_PUBLIC_UNITS[1];
  if (/^João Paulo$/i.test(label)) return FALLBACK_PUBLIC_UNITS[0];
  if (/^(?:Tirircal|Tirirical)$/i.test(label)) return FALLBACK_PUBLIC_UNITS[2];
  if (/^Centro de distribuição\s*[-–]\s*Matriz$/i.test(label)) return FALLBACK_PUBLIC_UNITS[3];
  return name;
}

export function getLocationLabel(value?: string) {
  return value?.trim() ? formatUnitName(value).replace(/São Luís(?:\s*[/·-]\s*MA)?$/i, "São Luís/MA") : "São Luís/MA";
}
