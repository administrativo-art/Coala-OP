type Request = <T>(input: string, init: { method?: string; json?: unknown; fallbackError: string }) => Promise<T>;
type Missing = { statement: { missing: string[] } | null; closures: Record<string, number> };

/**
 * Lê o extrato do banco de horas. Só grava (`generate`) quando a tela permite a apuração automática;
 * com `autoGenerate` desligado a navegação é somente leitura.
 */
export async function readTimeBankStatement<T extends Missing>(request: Request, { query, employeeUid, canManage, autoGenerate }: {
  query: string; employeeUid?: string; canManage: boolean; autoGenerate: boolean;
}): Promise<T> {
  const url = `/api/dp/time-recording/time-bank${query ? `?${query}` : ""}`;
  const read = () => request<T>(url, { fallbackError: "Não foi possível ler o banco de horas." });
  const response = await read();
  const pending = (response.statement?.missing ?? []).filter((competence) => response.closures[competence]);
  if (!autoGenerate || !pending.length || (employeeUid && !canManage)) return response;
  for (const competence of pending) {
    await request("/api/dp/time-recording/time-bank", { method: "POST", json: { action: "generate", competence, expectedVersion: response.closures[competence], ...(employeeUid ? { employeeUid } : {}) },
      fallbackError: "Não foi possível apurar o banco de horas." });
  }
  return read();
}
