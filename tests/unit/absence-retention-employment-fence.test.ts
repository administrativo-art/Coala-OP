import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

import { assertAbsenceRetentionEmploymentWriteAllowed } from '../../scripts/absence-operational-admin-gate.mjs';

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const retentionGateDb = (empty: boolean) => ({
  collection: () => ({
    where: () => ({ limit: () => ({ get: async () => ({ empty }) }) }),
  }),
});

test('escrita administrativa para quando existe uma exclusão documental com fence', async () => {
  await assertAbsenceRetentionEmploymentWriteAllowed(retentionGateDb(true) as never);
  await assert.rejects(assertAbsenceRetentionEmploymentWriteAllowed(retentionGateDb(false) as never),
    /suspensa durante exclusão documental/);
});

test('writers conhecidos de ciclo usam guard transacional ou gate administrativo', () => {
  const applicationWriters = [
    'src/lib/identity-lifecycle.server.ts',
    'src/app/api/users/[userId]/route.ts',
    'src/app/api/hr/onboarding/[id]/route.ts',
    'src/lib/integrations/bizneo-admin.ts',
  ];
  for (const path of applicationWriters) {
    assert.match(source(path), /setEmploymentCyclePatch/, `${path} precisa participar do fence de vínculo`);
  }
  const functions = ts.createSourceFile('functions/src/index.ts', source('functions/src/index.ts'), ts.ScriptTarget.Latest, true);
  const declarations = functions.statements.filter(ts.isVariableStatement)
    .filter((statement) => statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword))
    .flatMap((statement) => [...statement.declarationList.declarations]);
  // The disabled monthly importer was removed; validate each remaining writer,
  // rather than counting an import plus calls in unrelated or dead code.
  for (const name of ['terminateUser', 'reactivateUser']) {
    const initializer = declarations.find((item) => ts.isIdentifier(item.name) && item.name.text === name)?.initializer;
    assert.ok(initializer, `${name} precisa continuar exportado`);
    let guarded = false;
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
          && node.expression.name.text === 'runTransaction' && node.arguments[0]) {
        const inspectCallback = (child: ts.Node) => {
          if (ts.isCallExpression(child) && ts.isIdentifier(child.expression)
              && child.expression.text === 'setEmploymentCyclePatch'
              && child.arguments.at(-1)?.kind === ts.SyntaxKind.TrueKeyword) guarded = true;
          ts.forEachChild(child, inspectCallback);
        };
        inspectCallback(node.arguments[0]);
      }
      ts.forEachChild(node, visit);
    };
    visit(initializer);
    assert.ok(guarded, `${name} precisa ativar o fence de ciclo dentro da transação`);
  }
  for (const path of ['scripts/migrate-dp.mjs', 'scripts/migrate-standard-person-links.mjs']) {
    assert.match(source(path), /assertAbsenceRetentionEmploymentWriteAllowed/,
      `${path} precisa parar diante de um fence ativo`);
  }
});
