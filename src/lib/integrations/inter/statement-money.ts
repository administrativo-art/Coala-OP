function decimalParts(value: unknown) {
  const source = typeof value === "number" && Number.isFinite(value) ? String(value)
    : typeof value === "string" ? value.trim() : "";
  if (source.length > 40 || (!/^-?\d+(?:[.,]\d+)?$/.test(source) && !/^-?\d{1,3}(?:\.\d{3})+,\d+$/.test(source))) return null;
  const normalized = source.includes(",") ? source.replaceAll(".", "").replace(",", ".") : source;
  const [whole, fraction = ""] = normalized.replace(/^-/, "").split(".");
  const cents = Number(whole) * 100 + Number(fraction.slice(0, 2).padEnd(2, "0"));
  return Number.isSafeInteger(cents)
    ? { cents, sign: source.startsWith("-") ? -1 : 1, fraction: /[1-9]/.test(fraction.slice(2)) } : null;
}

export function exactStatementCents(value: unknown): number | null {
  const parts = decimalParts(value);
  return parts && !parts.fraction ? parts.cents * parts.sign : null;
}

/** Historical decimal uncertainty is a quarantine signal, never a booked amount. */
export function adjacentCreditCents(value: unknown) {
  // Firestore can return sub-cent values in exponent notation. Preserve the
  // adjacent cent for quarantine only, never for settlement.
  if (typeof value === "number" && value > 0 && value < 0.01) return [1];
  if (typeof value === "string" && value.length <= 40) {
    const match = /^(\d+)(?:\.(\d+))?[eE]([+-]?\d{1,3})$/.exec(value.trim());
    if (match) {
      const digits = match[1] + (match[2] ?? "");
      if (!/[1-9]/.test(digits)) return [];
      const point = match[1].length + Number(match[3]);
      if (point <= -2) return [1];
      if (point >= digits.length) return [];
      const decimal = point <= 0 ? "0." + "0".repeat(-point) + digits
        : digits.slice(0, point) + "." + digits.slice(point);
      return adjacentCreditCents(decimal);
    }
  }
  const parts = decimalParts(value);
  return parts?.sign === 1 && parts.fraction && Number.isSafeInteger(parts.cents + 1)
    ? [parts.cents, parts.cents + 1].filter((cents) => cents > 0) : [];
}
