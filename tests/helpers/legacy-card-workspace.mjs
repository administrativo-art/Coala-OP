import assert from 'node:assert/strict';

export async function verifyLegacyCardWorkspace({ request, token, original }) {
  const { financialDbAdmin: db } = await import('../../src/lib/firebase-financial-admin.ts');
  const {POST} = await import('../../src/app/api/financial/card-statements/[statementId]/reconcile/route.ts');
  const {cardStatementDocumentId, getCachedCardStatementPreview, prepareVersionedCardStatementPreview} =
    await import('../../src/features/financial/card-statement-import-versioning.server.ts');
  const suffix = original ? 'original' : 'secondary';
  const account = db.collection('bankAccounts').doc('legacy-card-'+suffix);
  const center = db.collection('resultCenters').doc(account.id);
  const debit = db.collection('transactions').doc(account.id);
  const expense = db.collection('expenses').doc(account.id);
  const statementKey = account.id+':method:2026-10';
  const bill = db.collection('cardStatements').doc(cardStatementDocumentId(statementKey));
  const version = bill.collection('imports').doc('old');
  const fileSha256 = 'a'.repeat(64);
  const preview = {analysis:{promptVersion:'old'},transactions:[],excludedEntries:[]};
  await account.set({workspaceId:original?'coala':'secondary',resultCenterId:center.id});
  await center.set({unitIds:['unit-a'],workspaceId:original?'coala':'secondary'});
  await expense.set({status:'pending',totalValue:50,plannedBankAccountId:account.id});
  await debit.set({direction:'out',amount:-50,accountId:account.id});
  await bill.set({accountId:account.id,status:'closed',officialTotal:50,projectedTotal:50,activeImportId:version.id,
    activeImportFileSha256:fileSha256,allocations:[{expenseId:expense.id,lineId:'line',amount:50}]});
  await version.set({preview,status:'applied',fileSha256});
  const state = () => Promise.all([bill,version,debit,expense].map(async ref=>(await ref.get()).data()));
  const before = await state();
  const cached = () => getCachedCardStatementPreview({statementKey,fileSha256,promptVersion:'old'});
  const call = () => POST(request('POST','/api/financial/card-statements/'+bill.id+'/reconcile',token,
    {transactionId:debit.id}),{params:Promise.resolve({statementId:bill.id})});
  if (original) {
    assert.deepEqual(await cached(),preview);
    assert.equal((await call()).status,201);
    assert.ok((await call()).ok);
    assert.equal((await debit.get()).get('cardStatementId'),bill.id);
    assert.equal((await bill.get()).get('workspaceId'),undefined);
    assert.deepEqual((await version.get()).data(),before[1]);
  } else {
    await assert.rejects(cached(),/IMPORT_PREVIEW_NOT_FOUND/);
    await assert.rejects(prepareVersionedCardStatementPreview({statementKey,accountId:account.id,paymentMethodId:'method',
      monthKey:'2026-10',fileName:'test.csv',contentType:'text/csv',buffer:Buffer.from('test'),actorId:'synthetic',preview}),/IMPORT_PREVIEW_NOT_FOUND/);
    assert.equal((await call()).status,404);
    assert.deepEqual(await state(),before);
  }
}
