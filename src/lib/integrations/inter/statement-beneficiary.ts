import { createHash } from "node:crypto";

function normalizedText(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
}

export function documentHash(value: unknown) {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.length === 11 || digits.length === 14
    ? createHash("sha256").update(digits).digest("hex")
    : null;
}

export function bankReceiverDocumentHashes(value: unknown) {
  const hashes = new Set<string>();
  function visit(current: unknown, path = "", depth = 0) {
    if (!current || typeof current !== "object" || depth > 5) return;
    for (const [key, field] of Object.entries(current as Record<string, unknown>)) {
      const fieldPath = normalizedText(`${path} ${key}`);
      if ((typeof field === "string" || typeof field === "number") && /(CPF|CNPJ|DOCUMENT)/.test(normalizedText(key))
        && /(RECEBEDOR|FAVORECIDO|BENEFICIARIO|DESTINATARIO|RECEIVER)/.test(fieldPath)) {
        const hash = documentHash(field);
        if (hash) hashes.add(hash);
      } else if (field && typeof field === "object") visit(field, fieldPath, depth + 1);
    }
  }
  visit(value);
  return [...hashes].sort();
}

export function compatibleBankReceiverDocuments(...groups: string[][]) {
  return new Set(groups.flat()).size <= 1;
}
