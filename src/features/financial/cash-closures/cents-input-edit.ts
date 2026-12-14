const WHOLE_FORMAT = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });

export type CentsInputSelection = { start: number; end: number; data: string | null };

export function displayCentsInput(cents: number | null) {
  if (cents === null) return "";
  return `${WHOLE_FORMAT.format(Math.floor(cents / 100))},${String(cents % 100).padStart(2, "0")}`;
}

/** BRL text uses whole reais until an explicit comma; the model remains integer cents. */
export function editCentsInput(raw: string, caret = raw.length, previous = "", inputType = "", selection?: CentsInputSelection) {
  const oldComma = previous.indexOf(",");
  if (inputType.startsWith("insert") && selection && oldComma >= 0
    && selection.start <= oldComma && selection.end > oldComma
    && !(selection.start === 0 && selection.end === previous.length)) {
    const { start, end } = selection;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > previous.length || start >= end) return { accepted: false as const };
    const before = previous.slice(0, start), after = previous.slice(end);
    if (!raw.startsWith(before) || !raw.endsWith(after) || raw.length < before.length + after.length) return { accepted: false as const };
    const inserted = raw.slice(before.length, raw.length - after.length);
    if (selection.data !== null && inserted !== selection.data) return { accepted: false as const };
    if (!inserted.includes(",")) {
      // A partial replacement keeps the unselected fractional text in its currency unit.
      const whole = before + inserted;
      raw = `${whole},${previous.slice(Math.max(end, oldComma + 1))}`;
      caret = whole.length;
    }
  }
  if (raw && inputType.startsWith("delete") && oldComma >= 0 && !raw.includes(",")) {
    const end = caret + previous.length - raw.length;
    if (caret <= oldComma && end > oldComma && previous.slice(0, caret) + previous.slice(end) === raw) {
      // Removing the visible separator must not multiply the amount by one hundred.
      const keep = (part: string, offset: number) => part.slice(0, Math.max(0, caret - offset)) + part.slice(Math.max(0, end - offset));
      const whole = keep(previous.slice(0, oldComma), 0);
      raw = `${whole},${keep(previous.slice(oldComma + 1), oldComma + 1)}`;
      caret = Math.min(caret, whole.length);
    }
  }
  const clean = raw.replace(/R\$/gi, "").replace(/\s/g, "");
  if (clean === "") return { accepted: true as const, cents: null, text: "", caret: 0 };
  if (!/^[\d.]*,?\d*$/.test(clean)) return { accepted: false as const };
  const [wholeText, fractionText = ""] = clean.split(",");
  const whole = wholeText.replace(/\./g, "") || "0";
  if (whole.length > 14 || fractionText.length > 2) return { accepted: false as const };
  const exact = BigInt(whole) * BigInt(100) + BigInt(fractionText.padEnd(2, "0"));
  if (exact > BigInt(Number.MAX_SAFE_INTEGER)) return { accepted: false as const };
  const cents = Number(exact);
  const text = displayCentsInput(cents);
  const comma = raw.indexOf(",");
  if (comma >= 0 && caret > comma) {
    const digits = raw.slice(comma + 1, caret).replace(/\D/g, "").length;
    return { accepted: true as const, cents, text, caret: text.indexOf(",") + 1 + Math.min(2, digits) };
  }
  const digits = raw.slice(0, caret).replace(/\D/g, "").length;
  let seen = 0, position = 0;
  while (position < text.indexOf(",") && seen < digits) {
    if (/\d/.test(text[position])) seen++;
    position++;
  }
  return { accepted: true as const, cents, text, caret: position };
}
