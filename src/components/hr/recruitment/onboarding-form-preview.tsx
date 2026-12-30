'use client';

import { useState } from 'react';
import { Eye, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { OnboardingProcess } from '@/types';
import { apiFetch, ErrorLine } from './recruitment-shared';

type Preview = { answers: Record<string, unknown>; savedDocumentIds: string[] };

const LABELS: Array<[string, string]> = [
  ['fullName', 'Nome completo'], ['cpf', 'CPF'], ['maritalStatus', 'Estado civil'],
  ['identityDocumentType', 'Identificação'], ['hasCnh', 'Possui CNH?'],
  ['bankName', 'Banco'], ['bankAgency', 'Agência'], ['bankAccount', 'Conta'], ['pixKey', 'PIX'],
  ['ctpsNumber', 'CTPS número'], ['ctpsSeries', 'CTPS série'], ['wantsTransportVoucher', 'Vale-transporte'],
  ['uniformShirtSize', 'Camisa'], ['uniformPantsSize', 'Calça'], ['uniformShoeSize', 'Calçado'],
  ['hasChildren', 'Tem filhos?'], ['childrenCount', 'Quantidade de filhos'], ['children', 'Filhos'],
  ['emergencyName', 'Contato de emergência'], ['emergencyPhone', 'Telefone de emergência'], ['emergencyRelation', 'Parentesco'],
  ['educationLevel', 'Escolaridade'], ['educationCourse', 'Curso'], ['educationInstitution', 'Instituição'], ['educationEndDate', 'Conclusão'],
  ['hasFoodRestriction', 'Alergia/intolerância?'], ['foodRestrictions', 'Restrições'], ['foodRestrictionOther', 'Outra restrição'],
  ['foodRestrictionActivityEffects', 'Efeitos na atividade'], ['notes', 'Observações'],
];
const CHOICES: Record<string, string> = { yes: 'Sim', no: 'Não', identity: 'RG / CIN', cnh: 'CNH' };
const CHILD_DOCUMENTS: Record<string, string> = { birth_certificate: 'Certidão de nascimento', vaccination: 'Caderneta de vacinação', school_attendance: 'Frequência escolar' };

function formatChild(child: Record<string, unknown>): string {
  const [year, month, day] = String(child.birthDate ?? '').split('-');
  return [child.name, day ? `${day}/${month}/${year}` : '', child.cpf, child.incomeTaxDependent === true ? 'Dependente no IR' : '']
    .filter(Boolean).join(' · ');
}

function format(value: unknown): string {
  if (Array.isArray(value)) {
    return value.map(item => item && typeof item === 'object'
      ? formatChild(item as Record<string, unknown>)
      : String(item)).filter(Boolean).join('\n');
  }
  if (typeof value === 'string') return CHOICES[value] ?? value;
  return typeof value === 'number' ? String(value) : '';
}

/** O que a pessoa preencheu, para o RH consultar. Não altera nada e não entrega o link. */
export function OnboardingFormPreview({ process, getToken }: { process: OnboardingProcess; getToken: () => Promise<string> }) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function show() {
    setOpen(true);
    setPreview(null);
    setError(null);
    try {
      const payload = await apiFetch(`/api/hr/onboarding/${process.id}`, getToken) as { formPreview: Preview };
      setPreview(payload.formPreview);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível abrir o formulário.');
    }
  }

  const rows = preview ? LABELS.map(([key, label]) => [label, format(preview.answers[key])] as const).filter(([, value]) => value) : [];
  const documents = new Map((process.documents ?? []).map(document => [document.id, { label: document.label, sent: Boolean(document.fileUrl) || Boolean(document.status && document.status !== 'pending') }]));
  preview?.savedDocumentIds.forEach(id => {
    const child = /^child_(\d+)_(.+)$/.exec(id);
    if (!documents.has(id)) documents.set(id, { label: child ? `${CHILD_DOCUMENTS[child[2]] ?? child[2]} - Filho ${child[1]}` : id, sent: false });
  });

  return (
    <>
      <button type="button" onClick={() => void show()} className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 text-[12.5px] font-bold text-slate-600 hover:bg-slate-100">
        <Eye className="h-3.5 w-3.5" /> Ver formulário
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Formulário de {process.candidateName}</DialogTitle>
            <DialogDescription>Somente leitura. Mostra o que está preenchido agora, mesmo antes do envio.</DialogDescription>
          </DialogHeader>
          {error ? <ErrorLine msg={error} /> : null}
          {!preview && !error ? <Loader2 className="mx-auto h-5 w-5 animate-spin text-slate-400" /> : null}
          {preview ? (
            <>
              {rows.length ? (
                <dl className="grid gap-2 sm:grid-cols-2">
                  {rows.map(([label, value]) => (
                    <div key={label} className="min-w-0 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2">
                      <dt className="text-[10.5px] font-black uppercase tracking-wide text-slate-400">{label}</dt>
                      <dd className="mt-0.5 whitespace-pre-wrap text-[13px] font-bold text-slate-700 wrap-anywhere">{value}</dd>
                    </div>
                  ))}
                </dl>
              ) : <p className="text-sm text-slate-500">A pessoa ainda não preencheu nada.</p>}
              <div>
                <h3 className="text-[10.5px] font-black uppercase tracking-wide text-slate-500">Documentos</h3>
                <ul className="mt-1 divide-y divide-slate-100">
                  {[...documents].map(([id, document]) => (
                    <li key={id} className="flex justify-between gap-3 py-1.5 text-[13px]">
                      <span className="font-semibold text-slate-700">{document.label}</span>
                      <span className="shrink-0 text-xs font-bold text-slate-500">
                        {preview.savedDocumentIds.includes(id) ? 'Anexado, não enviado' : document.sent ? 'Enviado' : 'Pendente'}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
