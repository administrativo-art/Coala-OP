import { spawn, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";

import { FIREBASE_TEST_CREDENTIAL_ENV_KEYS } from "../tests/helpers/firestore-emulator-safety.mjs";

const TEST_PROJECT_ID = "demo-coala-e2e";
const diaristsOnly = process.argv.includes("--dp-diarists");
const payrollPortalOnly = process.argv.includes("--dp-payroll-portal");
const inboxTreatmentOnly = process.argv.includes("--inbox-treatment");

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
      // Continua para os fallbacks locais abaixo.
    }
  }
  return null;
}

function hasJava(javaHome) {
  return Boolean(javaHome && existsSync(join(javaHome, "bin", process.platform === "win32" ? "java.exe" : "java")));
}

const credentialKey = FIREBASE_TEST_CREDENTIAL_ENV_KEYS.find((key) => Boolean(process.env[key]));
if (credentialKey) {
  process.stderr.write(`[test:e2e] ${credentialKey} deve estar ausente; o teste usa somente emuladores.\n`);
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
  process.stderr.write("[test:e2e] Java 11+ não encontrado.\n");
  process.exit(1);
}
if (!existsSync(firebaseExecutable)) {
  process.stderr.write("[test:e2e] Firebase CLI local não encontrada. Execute npm ci.\n");
  process.exit(1);
}

const env = {
  ...process.env,
  JAVA_HOME: javaHome,
  PATH: `${join(javaHome, "bin")}${delimiter}${process.env.PATH ?? ""}`,
  NODE_ENV: "test",
  FIREBASE_PROJECT_ID: TEST_PROJECT_ID,
  NEXT_PUBLIC_FIREBASE_PROJECT_ID: TEST_PROJECT_ID,
  NEXT_PUBLIC_USE_FIREBASE_EMULATOR: "true",
  NEXT_PUBLIC_WORKSPACE_ID: "coala",
  GOOGLE_CLOUD_PROJECT: TEST_PROJECT_ID,
  GCLOUD_PROJECT: TEST_PROJECT_ID,
  NEXT_DIST_DIR: ".next-e2e",
  ...(process.argv.includes("--cash-native") ? {
    NEXT_PUBLIC_FIRESTORE_EMULATOR_PORT: "8288", NEXT_PUBLIC_AUTH_EMULATOR_PORT: "9298",
    NEXT_DIST_DIR: ".next-cash-native-e2e",
  } : {}),
  ...(process.argv.includes('--salary-history') ? { NEXT_PUBLIC_FIRESTORE_EMULATOR_PORT: '18087', NEXT_PUBLIC_AUTH_EMULATOR_PORT: '19087' } : {}),
  ...(payrollPortalOnly ? {
    PAYROLL_PORTAL_E2E: "1", E2E_PORT: "3026", NEXT_DIST_DIR: ".next-payroll-portal-e2e",
    NEXT_PUBLIC_FIRESTORE_EMULATOR_PORT: "8180", NEXT_PUBLIC_AUTH_EMULATOR_PORT: "9190",
    NEXT_PUBLIC_ACCOUNTANT_PORTAL_PREVIEW: "0", NODE_OPTIONS: [process.env.NODE_OPTIONS, "--import=tsx"].filter(Boolean).join(" "),
  } : {}),
  ...(inboxTreatmentOnly ? { NEXT_PUBLIC_FIRESTORE_EMULATOR_PORT: '8180', NEXT_PUBLIC_AUTH_EMULATOR_PORT: '9190' } : {}),
  ...(diaristsOnly ? {
    E2E_PORT: '3027', NEXT_PUBLIC_FIRESTORE_EMULATOR_PORT: '18093', NEXT_PUBLIC_AUTH_EMULATOR_PORT: '19093',
  } : {}),
};

const child = spawn(
  firebaseExecutable,
  [
    "emulators:exec",
    "--project",
    TEST_PROJECT_ID,
    "--config",
    diaristsOnly ? "firebase.diarists.test.json" : process.argv.includes("--cash-native") ? "firebase.cash-native.test.json" : (inboxTreatmentOnly || payrollPortalOnly) ? "firebase.boleto-e2e.json" : process.argv.includes("--salary-history") ? "firebase.salary-history.test.json" : "firebase.e2e.json",
    "--only",
    "auth,firestore",
    process.argv.includes('--quiz')
      ? 'npm run test:e2e:playwright -- tests/e2e/quiz.spec.ts'
      : process.argv.includes('--year-boundary')
      ? 'npm run test:e2e:playwright -- tests/e2e/financial/pdv-stone-review.spec.ts tests/e2e/hr/dp-payroll-ui.spec.ts tests/e2e/hr/time-closure-record.spec.ts tests/e2e/hr/year-boundary-history.spec.ts --retries=0 --grep "calendar presents monthly cards|perfil somente Ponto conserva calendário|Fechamento por organização:|operador só de folha percorre contato|recibos independentes|P17 histórico"'
      : payrollPortalOnly
      ? 'npm run test:e2e:playwright -- tests/e2e/hr/dp-payroll-portal-ui.spec.ts tests/e2e/hr/dp-payroll-portal-journey.spec.ts'
      : process.argv.includes('--data-demand-returns')
      ? 'npm run test:e2e:playwright -- tests/e2e/stock/data-demand.spec.ts --grep "avarias paginam"'
      : process.argv.includes('--data-demand')
      ? 'npm run test:e2e:playwright -- tests/e2e/stock/data-demand.spec.ts'
      : process.argv.includes('--salary-history')
      ? 'npm run test:e2e:playwright -- tests/e2e/hr/function-salary-history.spec.ts'
      : process.argv.includes('--dp-payroll-http')
      ? 'npm run test:e2e:playwright -- tests/e2e/hr/dp-payroll-http.spec.ts'
      : process.argv.includes('--dp-payroll-ui')
      ? 'npm run test:e2e:playwright -- tests/e2e/hr/dp-payroll-ui.spec.ts'
      : process.argv.includes('--asset-maintenance')
      ? 'npm run test:e2e:playwright -- tests/e2e/assets/maintenance.spec.ts'
      : process.argv.includes('--time-closure-record')
      ? 'npm run test:e2e:playwright -- tests/e2e/hr/time-closure-record.spec.ts'
      : diaristsOnly
      ? 'npm run test:e2e:playwright -- tests/e2e/hr/dp-diarists.spec.ts'
      : process.argv.includes('--dp-shift-swap-approval')
      ? 'npm run test:e2e:playwright -- tests/e2e/hr/dp-shift-swap-approval.spec.ts'
      : process.argv.includes('--dp-coverage-candidates-real')
      ? 'npm run test:e2e:playwright -- tests/e2e/hr/dp-responsibility-candidates-real.spec.ts'
      : process.argv.includes('--dp-coverage-ui')
      ? 'npm run test:e2e:playwright -- tests/e2e/hr/dp-shift-swap-approval.spec.ts --grep "Coberturas ficam"'
      : process.argv.includes('--point')
      ? 'npm run test:e2e:playwright -- tests/e2e/hr/time-recording.spec.ts'
      : process.argv.includes('--archive-folders')
      ? 'npm run test:e2e:playwright -- tests/e2e/documents/archive.spec.ts --grep "Acervo inclui gerados"'
      : process.argv.includes('--document-receipt')
      ? 'npm run test:e2e:playwright -- tests/e2e/documents/receipt-payment.spec.ts'
      : process.argv.includes('--person-inventory-partial')
      ? 'npm run test:e2e:playwright -- tests/e2e/settings/person-inventory.spec.ts --grep "inventário explicita"'
      : process.argv.includes('--purchasing')
      ? 'npm run test:e2e:playwright -- tests/e2e/purchasing/orders.spec.ts'
      : process.argv.includes('--goal-guide')
      ? 'npm run test:e2e:playwright -- tests/e2e/goals/guide.spec.ts'
      : process.argv.includes('--person-inventory')
      ? 'npm run test:e2e:playwright -- tests/e2e/settings/person-inventory.spec.ts'
      : process.argv.includes('--archive-company')
      ? 'npm run test:e2e:playwright -- tests/e2e/documents/archive.spec.ts --grep "Acervo mantém"'
      : inboxTreatmentOnly
      ? 'npm run test:e2e:playwright -- tests/e2e/financial/inbox.spec.ts --grep "boleto direto com falha"'
      : process.argv.includes('--supplier-pix-bank-check')
      ? 'npm run test:e2e:playwright -- tests/e2e/financial/expense-supplier-pix-ui.spec.ts --grep "registra a conferência do Pix"'
      : process.argv.includes('--billing-invoice-destinations')
      ? 'npm run test:e2e:playwright -- tests/e2e/financial/inbox.spec.ts --grep "confirma NF sem patrimônio|NF patrimonial confirmada"'
      : process.argv.includes('--archive-sources')
      ? 'npm run test:e2e:playwright -- tests/e2e/documents/archive.spec.ts --grep "Colaboradores e Financeiro"'
      : process.argv.includes('--archive-access')
      ? 'npm run test:e2e:playwright -- tests/e2e/documents/archive.spec.ts --grep "perfil comum|trocar titular"'
      : process.argv.includes('--document-archive')
      ? 'npm run test:e2e:playwright -- tests/e2e/documents/archive.spec.ts'
      : process.argv.includes('--vacation-documents')
      ? 'npm run test:e2e:playwright -- tests/e2e/hr/vacations.spec.ts --grep "descarte exige motivo"'
      : process.argv.includes('--stock-untracked')
      ? 'npm run test:e2e:playwright -- tests/e2e/stock/untracked-lots.spec.ts'
      : process.argv.includes("--cash-native")
      ? 'npm run test:e2e:playwright -- tests/e2e/financial/cash-counting.spec.ts --grep "PDV e Caixa nativos"'
      : process.argv.includes("--cash-audit")
      ? 'npm run test:e2e:playwright -- tests/e2e/financial/cash-audit.spec.ts'
      : process.argv.includes("--counting-session-continuation")
      ? 'npm run test:e2e:playwright -- tests/e2e/financial/counting-kanban-navigation.spec.ts --grep "continuidade da ficha:"'
      : process.argv.includes("--counting-kanban-navigation")
      ? 'npm run test:e2e:playwright -- tests/e2e/financial/counting-kanban-navigation.spec.ts'
      : process.argv.includes("--count-for-deposit")
      ? 'npm run test:e2e:playwright -- tests/e2e/financial/count-for-deposit.spec.ts tests/e2e/financial/counting-kanban-navigation.spec.ts'
      : "npm run test:e2e:playwright",
  ],
  { env, shell: process.platform === "win32", stdio: "inherit" },
);

child.on("error", (error) => {
  process.stderr.write(`[test:e2e] Falha ao iniciar a Firebase CLI local: ${error.message}\n`);
  process.exit(1);
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.stderr.write(`[test:e2e] Finalizado por sinal ${signal}.\n`);
    process.exit(1);
  }
  process.exit(code ?? 1);
});
