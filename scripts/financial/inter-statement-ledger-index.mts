const command = process.argv[2];
if (process.argv.length !== 3 || !command || !["--page", "--verify", "--seal", "--repair"].includes(command)) {
  process.stderr.write("Use --page, --verify, --seal ou --repair no backend com a conta Inter configurada.\n");
  process.exitCode = 1;
} else {
  try {
    const { financialDbAdmin } = await import("../../src/lib/firebase-financial-admin");
    const { backfillInterLedgerIndexPage, configuredInterStatementAccount, restartInterLedgerIndexVerification,
      sealInterLedgerIndex, verifyInterLedgerIndex } =
      await import("../../src/features/financial/inter-statement-ledger-index.server");
    const accountId = configuredInterStatementAccount();
    if (!accountId || accountId.includes("/")) {
      throw new Error("Conta ausente.");
    }
    const account = await financialDbAdmin.collection("bankAccounts").doc(accountId).get();
    if (!account.exists) throw new Error("Conta ausente.");
    const result = command === "--page" ? await backfillInterLedgerIndexPage(accountId)
      : command === "--seal" ? await sealInterLedgerIndex(accountId)
        : command === "--repair" ? await restartInterLedgerIndexVerification(accountId) : await verifyInterLedgerIndex(accountId);
    if (command === "--verify") {
      const { WORKSPACE_ID } = await import("../../src/lib/workspace");
      const workspace = account.get("workspaceId");
      process.stdout.write(`${JSON.stringify({
        ...result, accountActive: account.get("active") !== false,
        workspacePresent: Boolean(workspace), workspaceMatches: Boolean(workspace) && workspace === WORKSPACE_ID,
      })}\n`);
    } else {
      process.stdout.write(`${JSON.stringify(result)}\n`);
    }
    if (command === "--seal" && "ready" in result && !result.ready) process.exitCode = 1;
  } catch {
    process.stderr.write("A operação do índice do Inter falhou. A continuação usa o último cursor confirmado.\n");
    process.exitCode = 1;
  }
}
