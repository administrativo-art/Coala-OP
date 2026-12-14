import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import test from 'node:test';

/**
 * "O ponto desta pessoa está travado?" só pode ser perguntado por `closure-lock.server.ts`: um leitor direto do
 * documento continuaria vendo o mês aberto quando só a organização da pessoa estiver fechada.
 * Os demais arquivos abaixo gravam o fechamento ou consomem a versão fechada. A contagem é fixa: uma linha nova
 * precisa ser avaliada antes (se for trava, usar `personClosureLock`).
 * Limite: não enxerga leitura nova feita por atalho local já existente nesses arquivos (`competenceRef`,
 * `closureRecords` e equivalentes) nem decisão sobre o retorno de `readCompetenceClosure`.
 */
const ALLOWED: Record<string, number> = {
  'features/dp/time-adjustments/closure-lock.server.ts': -1,
  // Grava o fechamento.
  'features/dp/time-adjustments/closure.server.ts': 2,
  // Grava o fechamento por organização.
  'features/dp/time-adjustments/organization-closure.server.ts': 2,
  // Só reexporta o nome da coleção e a chave.
  'features/dp/time-adjustments/service.server.ts': 2,
  // Consomem a versão fechada.
  'features/dp/time-adjustments/aej.server.ts': 3,
  // Lista do contador: só leitura, para saber qual organização completou cada pessoa.
  'features/dp/time-adjustments/closing-accountant.server.ts': 2,
  // Consulta histórica exata de pacote e vínculo mensal; não decide trava pelo topo do mês.
  'features/dp/time-adjustments/closing-package-evidence.server.ts': 4,
  'features/dp/time-adjustments/closing-package.server.ts': 10,
  'features/dp/time-adjustments/mirror.server.ts': 5,
  'features/dp/time-adjustments/payroll-finance.server.ts': 2,
  'features/dp/time-adjustments/payslip-reconciliation.server.ts': 5,
  'features/dp/time-bank/service.server.ts': 2,
  'features/service-portal/closure-server.ts': 8,
  // Fechamento de caixa: outro domínio, mesmo nome de constante.
  'features/financial/cash-closures/repository.server.ts': 3,
};
const REFERENCE = /ptrp_competenceClosures|\bCLOSURES\b|\bclosureKey\b|\b(?:FINANCE|LEGACY)_CLOSURES\b/;

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

test('nenhum leitor novo consulta o documento do fechamento fora da lista conferida', () => {
  const roots = [join(process.cwd(), 'src'), join(process.cwd(), 'functions', 'src')];
  const found: Record<string, number> = {};
  for (const root of roots) for (const path of sources(root)) {
    // Descriptor only: the person inventory names this collection as a coverage gap,
    // but does not read or write the closure document.
    if (relative(join(process.cwd(), 'src'), path) === 'features/privacy/person-inventory.ts') {
      assert.doesNotMatch(readFileSync(path, 'utf8'),
        /(?:\.(?:collection(?:Group)?|doc|set|create|update|delete)|competenceDocument)\s*\(/,
        'o descritor excluído do censo deve continuar sem leitura ou escrita de banco');
      continue;
    }
    const lines = readFileSync(path, 'utf8').split('\n').filter((line) => REFERENCE.test(line)).length;
    if (lines) found[relative(join(process.cwd(), 'src'), path)] = lines;
  }
  assert.deepEqual(Object.keys(found).sort(), Object.keys(ALLOWED).sort());
  for (const [file, expected] of Object.entries(ALLOWED)) {
    if (expected >= 0) assert.equal(found[file], expected, file);
  }
});

/** Quem consome a versão fechada pergunta pelo fechamento da pessoa ou da organização, não pelo topo do documento. */
test('todo consumidor da versão fechada usa as visões por pessoa e organização', () => {
  for (const file of ['features/dp/time-adjustments/aej.server.ts', 'features/dp/time-adjustments/closing-package.server.ts',
    'features/dp/time-adjustments/mirror.server.ts', 'features/dp/time-adjustments/payroll-finance.server.ts',
    'features/dp/time-adjustments/payslip-reconciliation.server.ts', 'features/dp/time-bank/service.server.ts',
    'features/service-portal/closure-server.ts']) {
    assert.match(readFileSync(join(process.cwd(), 'src', file), 'utf8'), /from '[^']*closure-view'/, file);
  }
});
