export async function readyInterLedgerIndex(accountId) {
  const { backfillInterLedgerIndexPage, sealInterLedgerIndex } =
    await import("../../src/features/financial/inter-statement-ledger-index.server.ts");
  while (!(await backfillInterLedgerIndexPage(accountId)).complete) {
    // The fixture exercises the same persisted continuation as the backend.
  }
  const result = await sealInterLedgerIndex(accountId);
  if (!result.ready) throw new Error("O índice de extrato da fixture está incompleto.");
}
