import { spawn, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";

import { FIREBASE_TEST_CREDENTIAL_ENV_KEYS } from "../tests/helpers/firestore-emulator-safety.mjs";

const TEST_PROJECT_ID = "demo-coala-repository";
const dataDemandOnly = process.argv.includes("--data-demand");
const firebaseCostFollowupOnly = process.argv.includes("--firebase-cost-followup");
const salaryBankScheduleOnly = process.argv.includes("--salary-bank-schedule");
const interCancellationOnly = process.argv.includes("--inter-cancellation");
const salaryHistoryOnly = process.argv.includes("--salary-history");
const dsrLocalOnly = process.argv.includes("--dsr-local");
const dsrDraftAccessOnly = process.argv.includes("--dsr-draft-access");
const depositLegacyAvailabilityOnly = process.argv.includes("--deposit-legacy-availability");
const pdvSyncRecoveryOnly = process.argv.includes("--pdv-sync-recovery");
const countForDepositOnly = process.argv.includes("--count-for-deposit");
const cashDailyConferenceOnly = process.argv.includes("--cash-daily-conference");
const cashFlowStagesOnly = process.argv.includes("--cash-flow-cash-stages");
const receiptPaymentOnly = process.argv.includes("--receipt-payment-followup");
const acquirerRecognitionOnly = process.argv.includes("--acquirer-fee-recognition");
const vacationDocumentsOnly = process.argv.includes('--vacation-documents');
const lgpdV5Only = process.argv.includes("--lgpd-v5");
const documentDiscardOnly = process.argv.includes("--onboarding-document-discard");
const pointRolloutOnly = process.argv.includes("--point-rollout");
const onboardingSubmitOnly = process.argv.includes("--onboarding-submit");
const secureRoutesOnly = process.argv.includes("--secure-routes");
const documentArchiveOnly = process.argv.includes("--document-archive");
const documentCentralOnly = process.argv.includes("--document-central") || documentArchiveOnly;
const closingFinanceOnly = process.argv.includes("--closing-finance");
const payslipReconciliationOnly = process.argv.includes("--payslip-reconciliation");
const servicePortalClosuresOnly = process.argv.includes("--service-portal-closures");
const servicePortalOnly = process.argv.includes("--service-portal");
const timeClosureOnly = process.argv.includes("--time-closure");
const timeBankGuardsOnly = process.argv.includes("--time-bank-guards");
const timeAdjustmentsOnly = process.argv.includes("--time-adjustments");
const shiftSwapOnly = process.argv.includes("--shift-swap");
const diaristsOnly = process.argv.includes("--diarists");
const absenceWorkflowOnly = process.argv.includes("--absence-workflow");
const organizationClosureOnly = process.argv.includes("--organization-closure");
const responsibilityCandidatesOnly = process.argv.includes("--responsibility-candidates");
const responsibilityMigrationOnly = process.argv.includes("--responsibility-migration");
const payrollMultiregionalOnly = process.argv.includes("--payroll-multiregional");
const payrollPortalOnly = process.argv.includes("--payroll-portal");
const payrollCycleOnly = process.argv.includes("--payroll-cycle");
const payrollReceiptsOnly = process.argv.includes("--payroll-receipts");
const payrollFinanceOnly = process.argv.includes("--payroll-finance-handoff");
const payrollHumanApprovalOnly = process.argv.includes("--payroll-human-approval");
const payrollRemindersOnly = process.argv.includes("--payroll-reminders");
const payrollPreviewConversationOnly = process.argv.includes("--payroll-preview-conversation");
const payrollReceiptRequestOnly = process.argv.includes("--payroll-receipt-request");
const personLegacyContextOnly = process.argv.includes("--person-legacy-context");
const personProfileWriteOnly = process.argv.includes("--person-profile-write");
const personAdmissionRegressionOnly = process.argv.includes("--person-admission-regression");
const personAdmissionCensusOnly = process.argv.includes("--person-admission-census");
const personAdmissionOnly = process.argv.includes("--person-admission") || personAdmissionCensusOnly || personAdmissionRegressionOnly || personProfileWriteOnly || personLegacyContextOnly;
const personHistoryOnly = process.argv.includes("--person-history");
const personResidualOnly = process.argv.includes("--person-residual");
const personPaginationOnly = process.argv.includes("--person-pagination");
const personReviewOnly = process.argv.includes("--person-review");
const personCandidateAliasOnly = process.argv.includes("--person-candidate-alias");
const personInventoryOnly = process.argv.includes("--person-inventory");
const personCensusLegacyOnly = process.argv.includes("--person-census-legacy");

function javaHomeFromMac() {
  if (process.platform !== "darwin") return null;
  for (const args of [["-v", "11+"], []]) {
    try {
      const value = execFileSync("/usr/libexec/java_home", args, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      if (value) return value;
    } catch {
      // Continue with the fixed local fallbacks below.
    }
  }
  return null;
}

function hasJava(javaHome) {
  return Boolean(javaHome && existsSync(join(javaHome, "bin", process.platform === "win32" ? "java.exe" : "java")));
}

const credentialKey = FIREBASE_TEST_CREDENTIAL_ENV_KEYS.find((key) => Boolean(process.env[key]));
if (credentialKey) {
  process.stderr.write(`[test:integration] ${credentialKey} deve estar ausente; o teste usa somente o emulador.\n`);
  process.exit(1);
}

const candidates = [
  process.env.JAVA_HOME,
  javaHomeFromMac(),
  "/opt/homebrew/opt/openjdk/libexec/openjdk.jdk/Contents/Home",
  "/usr/local/opt/openjdk/libexec/openjdk.jdk/Contents/Home",
  "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
  "/usr/local/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
].filter(Boolean);
const javaHome = candidates.find(hasJava);
const firebaseExecutable = join(
  process.cwd(),
  "node_modules",
  ".bin",
  process.platform === "win32" ? "firebase.cmd" : "firebase",
);

if (!javaHome) {
  process.stderr.write("[test:integration] Java 11+ nao encontrado.\n");
  process.exit(1);
}
if (!existsSync(firebaseExecutable)) {
  process.stderr.write("[test:integration] Firebase CLI local nao encontrada. Execute npm ci.\n");
  process.exit(1);
}

const env = {
  ...process.env,
  JAVA_HOME: javaHome,
  PATH: `${join(javaHome, "bin")}${delimiter}${process.env.PATH ?? ""}`,
  NODE_ENV: "test",
  FIREBASE_PROJECT_ID: TEST_PROJECT_ID,
  NEXT_PUBLIC_FIREBASE_PROJECT_ID: TEST_PROJECT_ID,
  GOOGLE_CLOUD_PROJECT: TEST_PROJECT_ID,
  GCLOUD_PROJECT: TEST_PROJECT_ID,
  NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: `${TEST_PROJECT_ID}.appspot.com`,
};

const child = spawn(
  firebaseExecutable,
  [
    "emulators:exec",
    "--project",
    TEST_PROJECT_ID,
    "--config",
    diaristsOnly ? "firebase.diarists.test.json" : (pdvSyncRecoveryOnly || countForDepositOnly) ? "firebase.cash-native.test.json" : (interCancellationOnly || salaryBankScheduleOnly) ? "firebase.boleto-e2e.json" : salaryHistoryOnly ? "firebase.salary-history.test.json" : "firebase.test.json",
    "--only",
    (interCancellationOnly || salaryBankScheduleOnly) ? "firestore" : lgpdV5Only ? "firestore,storage" : (vacationDocumentsOnly || documentDiscardOnly || documentCentralOnly || personReviewOnly || personHistoryOnly || personResidualOnly || personAdmissionOnly) ? "firestore,auth,storage" : "firestore,auth",
    ...(diaristsOnly ? ["node --import tsx --test tests/integration/dp-diarists.test.mjs"] : salaryBankScheduleOnly ? ["node --import ./tests/helpers/server-only-node-hook.mjs --import tsx --test tests/integration/salary-bank-schedule.test.mjs"] : pdvSyncRecoveryOnly ? ["node --import ./tests/helpers/server-only-node-hook.mjs --import tsx --test --test-concurrency=1 tests/integration/pdv-sync-recovery.test.mjs tests/integration/cash-source-diagnostics.test.mjs tests/integration/import-repair.test.mjs"] : depositLegacyAvailabilityOnly ? ["node --import ./tests/helpers/server-only-node-hook.mjs --import tsx --test --test-concurrency=1 tests/integration/deposit-legacy-availability.test.mjs"] : countForDepositOnly ? ["node --import ./tests/helpers/server-only-node-hook.mjs --import tsx --test --test-concurrency=1 tests/integration/count-for-deposit.test.mjs tests/integration/cash-closure-repository.test.mjs tests/integration/cash-native-conference.test.mjs tests/integration/stone-cash-counts.test.mjs tests/integration/cash-withdrawal-classification.test.mjs"] : cashDailyConferenceOnly ? ["node --import ./tests/helpers/server-only-node-hook.mjs --import tsx --test --test-concurrency=1 tests/integration/cash-daily-conference.test.mjs"] : firebaseCostFollowupOnly ? ["node --import ./tests/helpers/server-only-node-hook.mjs --import tsx --test --test-concurrency=1 tests/integration/firebase-cost-followup.test.mjs"] : dataDemandOnly ? ["node --import ./tests/helpers/server-only-node-hook.mjs --import tsx --test --test-concurrency=1 tests/integration/client-data-pagination.test.mjs tests/integration/functions-official-schedule.test.mjs"] : payrollMultiregionalOnly ? ['node --import tsx --test --test-concurrency=1 --test-name-pattern="folha multirregional|handoff salarial" tests/integration/dp-payroll-portal.test.mjs tests/integration/dp-payroll-finance.test.mjs'] : payrollPortalOnly ? ["node --import tsx --test --test-concurrency=1 tests/integration/dp-payroll-portal.test.mjs tests/integration/dp-payroll-cycle.test.mjs tests/integration/dp-payroll-human-approval.test.mjs tests/integration/dp-payroll-receipts.test.mjs && node --conditions=react-server --import tsx --test tests/integration/service-portal-closures.test.mjs"] : payrollReceiptRequestOnly ? ["node --conditions=react-server --import tsx --test --test-concurrency=1 tests/integration/dp-payroll-receipt-request.test.mjs"] : payrollPreviewConversationOnly ? ["node --conditions=react-server --import tsx --test --test-concurrency=1 tests/integration/dp-payroll-preview-conversation.test.mjs"] : payrollRemindersOnly ? ["node --conditions=react-server --import tsx --test --test-concurrency=1 tests/integration/dp-payroll-reminders.test.mjs"] : payrollHumanApprovalOnly ? ["node --conditions=react-server --import tsx --test --test-concurrency=1 tests/integration/dp-payroll-human-approval.test.mjs"] : payrollFinanceOnly ? ["node --import tsx --test --test-concurrency=1 tests/integration/dp-payroll-finance.test.mjs"] : payrollReceiptsOnly ? ["node --conditions=react-server --import tsx --test --test-concurrency=1 tests/integration/dp-payroll-receipts.test.mjs"] : payrollCycleOnly ? ["node --conditions=react-server --import tsx --test --test-concurrency=1 tests/integration/dp-payroll-cycle.test.mjs"] : responsibilityMigrationOnly ? ["node --import tsx --test --test-concurrency=1 tests/integration/dp-responsibility-migration.test.mjs"] : responsibilityCandidatesOnly ? ["node --import tsx --test --test-concurrency=1 tests/integration/dp-responsibility-candidates.test.mjs"] : organizationClosureOnly ? ["node --conditions=react-server --import tsx --test --test-concurrency=1 tests/integration/dp-organization-closure.test.mjs"] : shiftSwapOnly ? ["node --conditions=react-server --import tsx --test --test-concurrency=1 tests/integration/dp-shift-swap.test.mjs tests/integration/dp-responsibility-absence.test.mjs"] : absenceWorkflowOnly ? ["node --import tsx --test --test-concurrency=1 tests/integration/collaborator-absence-workflow.test.mjs"] : interCancellationOnly ? ["node --import ./tests/helpers/server-only-node-hook.mjs --import tsx --test tests/integration/financial-inter-cancellation.test.mjs"] : salaryHistoryOnly ? ["node --import tsx --test tests/integration/function-salary-history.test.mjs"] : pointRolloutOnly ? ["node --import tsx --test tests/integration/dp-time-rollout.test.mjs"] : onboardingSubmitOnly ? ["node --import tsx --test tests/integration/public-onboarding-clt-submit.test.mjs"] : documentDiscardOnly ? ["node --import tsx --test tests/integration/onboarding-document-discard.test.mjs"] : secureRoutesOnly ? ["node --import tsx --test tests/integration/secure-route-payments-job-roles.test.mjs tests/integration/secure-budget-routes.test.mjs tests/integration/secure-employee-routes.test.mjs tests/integration/secure-financial-operations.test.mjs tests/integration/secure-portal-operations.test.mjs tests/integration/secure-profile-workspace.test.mjs tests/integration/secure-project-operations.test.mjs tests/integration/secure-stock-operations.test.mjs"] : closingFinanceOnly ? ["node --conditions=react-server --import tsx --test tests/integration/closing-progress-finance.test.mjs"] : payslipReconciliationOnly ? ["node --conditions=react-server --import tsx --test tests/integration/payslip-reconciliation.test.mjs"] : servicePortalClosuresOnly ? ["node --conditions=react-server --import tsx --test tests/integration/service-portal-closures.test.mjs"] : servicePortalOnly ? ["node --conditions=react-server --import tsx --test tests/integration/service-portal.test.mjs"] : dsrLocalOnly ? ["node --import tsx --test tests/integration/dp-day-off-local.test.mjs && node --conditions=react-server --import tsx --test --test-concurrency=1 tests/integration/dp-dsr-draft-access.test.mjs tests/integration/dp-day-off-revision.test.mjs tests/integration/dp-publication-legacy.test.mjs"] : dsrDraftAccessOnly ? ["node --conditions=react-server --import tsx --test --test-concurrency=1 tests/integration/dp-dsr-draft-access.test.mjs tests/integration/dp-publication-legacy.test.mjs"] : cashFlowStagesOnly ? ["node --import tsx --test --test-concurrency=1 tests/integration/cash-flow-cash-stages.test.mjs"] : receiptPaymentOnly ? ["node --import tsx --test --test-concurrency=1 tests/integration/receipt-payment-followup.test.mjs"] : acquirerRecognitionOnly ? ["node --import tsx --test tests/integration/acquirer-fee-recognition.test.mjs && node --conditions=react-server --import tsx --test --test-concurrency=1 tests/integration/acquirer-fees.test.mjs tests/integration/stone-fee-month-expense.test.mjs"] : personAdmissionOnly ? [personLegacyContextOnly ? 'node --import tsx --test --test-concurrency=1 --test-name-pattern="legacy unit-only admission context" tests/integration/onboarding-person-boundary.test.mjs' : personProfileWriteOnly ? 'node --import tsx --test --test-concurrency=1 --test-name-pattern="legacy manual profile updates" tests/integration/onboarding-person-boundary.test.mjs' : personAdmissionRegressionOnly ? 'node --import tsx --test --test-concurrency=1 --test-name-pattern="integration adapter and PJ route|admission package request|generate POST" tests/integration/signature-person-history.test.mjs' : personAdmissionCensusOnly ? 'node --import tsx --test --test-concurrency=1 --test-name-pattern="readonly census/dry-run" tests/integration/onboarding-person-boundary.test.mjs' : "node --import tsx --test --test-concurrency=1 tests/integration/onboarding-person-boundary.test.mjs"] : personCandidateAliasOnly ? ['node --import tsx --test --test-concurrency=1 --test-name-pattern="candidate inventory ignores" tests/integration/person-inventory.test.mjs'] : personPaginationOnly ? ['node --import tsx --test --test-concurrency=1 --test-name-pattern="opaque continuations" tests/integration/person-inventory.test.mjs'] : personResidualOnly ? ['node --import tsx --test --test-concurrency=1 --test-name-pattern="opaque continuations|asset current|document census|generate POST|native remaining" tests/integration/person-inventory.test.mjs tests/integration/signature-person-history.test.mjs'] : personCensusLegacyOnly ? ["node --import tsx --test tests/integration/person-census-legacy.test.mjs"] : personHistoryOnly ? ["node --import tsx --test tests/integration/signature-person-history.test.mjs"] : personReviewOnly ? ["node --import tsx --test --test-concurrency=1 tests/integration/person-inventory.test.mjs tests/integration/signature-person-history.test.mjs"] : personInventoryOnly ? ["node --import tsx --test tests/integration/person-inventory.test.mjs"] : timeBankGuardsOnly ? ['node --conditions=react-server --import tsx --test --test-concurrency=1 --test-name-pattern="fechamento da competência:|decisão do DP destrava|mutação manual e estorno" tests/integration/dp-time-closure.test.mjs tests/integration/dp-time-rest-rule.test.mjs'] : timeClosureOnly ? ["node --conditions=react-server --import tsx --test --test-concurrency=1 tests/integration/dp-time-closure.test.mjs tests/integration/dp-time-rest-rule.test.mjs"] : timeAdjustmentsOnly ? ["node --conditions=react-server --import tsx --test tests/integration/dp-time-adjustments.test.mjs"] : documentCentralOnly ? [documentArchiveOnly ? 'node --import tsx --test --test-name-pattern="central: autorização" tests/integration/document-central.test.mjs' : "node --import tsx --test tests/integration/document-central.test.mjs"] : vacationDocumentsOnly ? ["node --import tsx --test tests/integration/dp-vacation-documents.test.mjs"] : lgpdV5Only ? ["node --conditions=react-server --import tsx --test tests/integration/lgpd-v5-generation.test.mjs"] : [
    "node --import tsx --test tests/integration/dp-diarists.test.mjs",
    "node --conditions=react-server --import tsx --test --test-concurrency=1 tests/integration/stock-untracked-reposition.test.mjs tests/integration/dre-cash-projection-rebuild.test.mjs tests/integration/cash-closure-repository.test.mjs tests/integration/dp-day-off-publication.test.mjs tests/integration/dp-dsr-draft-access.test.mjs tests/integration/dp-journey-schedule-simulation.test.mjs tests/integration/dp-shift-reference.test.mjs tests/integration/dp-shift-swap.test.mjs tests/integration/dp-employment-reference.test.mjs tests/integration/dp-operational-unit-periods.test.mjs tests/integration/dp-rep-p.test.mjs tests/integration/dp-rep-p-availability.test.mjs tests/integration/dp-rep-p-journey-location.test.mjs tests/integration/dp-rep-p-offline.test.mjs tests/integration/dp-rep-p-month.test.mjs tests/integration/dp-time-adjustments.test.mjs tests/integration/dp-time-closure.test.mjs tests/integration/dp-organization-closure.test.mjs tests/integration/dp-time-rest-rule.test.mjs tests/integration/hr-document-publication.test.mjs tests/integration/system-notices.test.mjs tests/integration/pdv-sales-reconciliation.test.mjs tests/integration/financial-budgets.test.mjs tests/integration/financial-inbox-dare-expense.test.mjs tests/integration/financial-paid-beneficiary-review.test.mjs tests/integration/cash-withdrawal-classification.test.mjs tests/integration/financial-mobile-upload-cancel.test.mjs tests/integration/acquirer-fees.test.mjs tests/integration/stone-fee-month-expense.test.mjs tests/integration/receipt-payment-followup.test.mjs tests/integration/cash-flow-cash-stages.test.mjs tests/integration/dre-cmv-closure.test.mjs tests/integration/stone-pix-request.test.mjs tests/integration/pdv-stone-review-state.test.mjs tests/integration/replenishment-notices.test.mjs tests/integration/first-access-consumption.test.mjs tests/integration/dp-payroll-receipt-request.test.mjs && node --import tsx --test --test-concurrency=1 tests/integration/dp-payroll-portal.test.mjs && node --import tsx --test --test-concurrency=1 tests/integration/dp-rep-p-api-security.test.mjs tests/integration/collaborator-contract-periods.test.mjs tests/integration/secure-route-users-onboarding.test.mjs tests/integration/public-onboarding-clt-submit.test.mjs tests/integration/dp-absence-operational-protocol.test.mjs && node --import tsx --test --test-concurrency=1 tests/integration/reposition-request-scope.test.mjs tests/integration/client-data-pagination.test.mjs tests/integration/privacy-permissions.test.mjs tests/integration/dp-vacation-documents.test.mjs tests/integration/collaborator-absence-preview.test.mjs tests/integration/mobile-push-devices.test.mjs tests/integration/collaborator-absence-workflow.test.mjs tests/integration/absence-tacit-approval.test.mjs tests/integration/absence-retention.test.mjs tests/integration/dp-time-rollout.test.mjs && node --import tsx --test --test-concurrency=1 tests/integration/financial-inter-paid-pix-ledger.test.mjs && node --import ./tests/helpers/server-only-node-hook.mjs --import tsx --test --test-concurrency=1 tests/integration/firebase-cost-followup.test.mjs && node --import ./tests/helpers/server-only-node-hook.mjs --import tsx --test --test-concurrency=1 tests/integration/cash-daily-conference.test.mjs tests/integration/count-for-deposit.test.mjs tests/integration/deposit-legacy-availability.test.mjs tests/integration/pdv-sync-recovery.test.mjs tests/integration/cash-source-diagnostics.test.mjs tests/integration/import-repair.test.mjs tests/integration/salary-bank-schedule.test.mjs tests/integration/training-quiz.test.mjs",
    ]),
  ],
  { env, shell: process.platform === "win32", stdio: "inherit" },
);

child.on("error", (error) => {
  process.stderr.write(`[test:integration] Falha ao iniciar a Firebase CLI local: ${error.message}\n`);
  process.exit(1);
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.stderr.write(`[test:integration] Finalizado por sinal ${signal}.\n`);
    process.exit(1);
  }
  process.exit(code ?? 1);
});
