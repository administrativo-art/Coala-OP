import { initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { fixedAllowances, reservedAllowanceName } from '../src/features/dp/absences/fixed-allowances';
import { completeAbsenceTypeSchema } from '../src/features/dp/absences/schemas';

const projectId = process.argv[2];
if (!projectId) throw new Error('Informe o projeto Firebase.');
const apply = process.argv.includes('--apply');
const db = getFirestore(initializeApp({ projectId }), 'coala-rh');
const catalog = db.collection('dp_absenceTypes');
const actor = 'system:provision-fixed-allowances';
const now = Timestamp.now();
try {
  await db.runTransaction(async (tx) => {
    const types = await tx.get(catalog.select('name', 'status', 'requestUnits', 'workdayEffect', 'lineageId'));
    for (const doc of types.docs) {
      if (reservedAllowanceName(doc.get('name')) && !fixedAllowances.some((type) => type.id === doc.id)) {
        throw new Error('Existe um tipo de abono com outro identificador. Revise antes de provisionar.');
      }
    }
    for (const type of fixedAllowances) {
      const existing = types.docs.find((doc) => doc.id === type.id);
      if (existing) {
        if (existing.get('lineageId') !== type.id || existing.get('name') !== type.name || existing.get('status') !== 'published'
          || existing.get('workdayEffect') !== 'excused_absence' || JSON.stringify(existing.get('requestUnits')) !== JSON.stringify([type.unit])) {
          throw new Error('O cadastro existente diverge do tipo fixo: ' + type.name);
        }
        continue;
      }
      const fields = completeAbsenceTypeSchema.parse({
        name: type.name, requestUnits: [type.unit], initiatedBy: ['dp'], workdayEffect: 'excused_absence',
        color: 'teal', includeInAbsenteeism: true, blocksSchedule: false, validFrom: '2026-01-01',
        policies: [{ id: 'dp', name: 'Aplicação pelo DP', employmentRelationshipTypes: ['clt', 'apprenticeship', 'internship'],
          applicability: { scope: { kind: 'company' } }, calculation: 'calendar_days', maxUnitsPerRequest: type.unit === 'day' ? 1 : 24,
          maximumRetroactiveDays: 3650, attachment: 'not_required', approvalFlow: 'automatic',
          rejectionReasonRequired: true, allowFutureEdit: false, allowFutureCancel: false }],
      });
      if (apply) {
        tx.create(catalog.doc(type.id), { ...fields, lineageId: type.id, status: 'published', version: 1,
          createdAt: now, publishedAt: now, updatedAt: now, createdBy: actor, publishedBy: actor, updatedBy: actor });
        tx.create(db.collection('actionLogs').doc(), { module: 'dp.absences', action: 'absence_type_provisioned',
          user_id: actor, timestamp: now, metadata: { absence_type_id: type.id, version: 1 }, ttl: Timestamp.fromMillis(now.toMillis() + 365 * 86400000) });
      }
    }
  });
  if (apply) {
    for (const doc of await db.getAll(...fixedAllowances.map((type) => catalog.doc(type.id)))) {
      console.log(doc.id, doc.get('name'), doc.get('status'), doc.get('requestUnits'));
    }
  }
} finally {
  await db.terminate();
}
