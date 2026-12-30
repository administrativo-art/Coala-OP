'use client';

import { useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { DialogFooter } from '@/components/ui/dialog';
import { BrlAmountInput } from '@/features/hr/compensation/brl-amount-input';
import { useAuthenticatedApi } from '@/hooks/use-authenticated-api';
import { useDiaristMutation, DIARIST_DIRECTORY_URL, diaristErrorMessage } from '@/features/dp/diarists/client';
import { diaristDirectoryMutationSchema } from '@/features/dp/diarists/schemas';
import type { Diarist, DiaristDirectoryMutationResult, DiaristProfileInput } from '@/features/dp/diarists/types';

export function DiaristProfileForm({ diarist, onSaved, onCancel }: {
  diarist?: Diarist;
  onSaved: (id: string, profile: DiaristProfileInput) => void;
  onCancel: () => void;
}) {
  const formId = useId();
  const api = useAuthenticatedApi();
  const mutate = useDiaristMutation(api, DIARIST_DIRECTORY_URL);
  const [name, setName] = useState(diarist?.fullName ?? '');
  const [cpf, setCpf] = useState(diarist?.cpf ?? '');
  const [phone, setPhone] = useState(diarist?.phone ?? '');
  const [pixKey, setPixKey] = useState(diarist?.pixKey ?? '');
  const [amount, setAmount] = useState(diarist?.defaultAmount ?? null);
  const [hasUnavailability, setHasUnavailability] = useState(Boolean(diarist?.availability));
  const [from, setFrom] = useState(diarist?.availability?.from ?? '');
  const [to, setTo] = useState(diarist?.availability?.to ?? '');
  const [reason, setReason] = useState(diarist?.availability?.reason ?? '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const profile: DiaristProfileInput = {
      fullName: name, cpf, phone: phone.trim() || null, pixKey: pixKey.trim() || null, defaultAmount: amount,
      availability: hasUnavailability ? { from, to, reason } : null,
    };
    const input = diarist
      ? { action: 'update' as const, diaristId: diarist.id, expectedVersion: diarist.version, profile }
      : { action: 'create' as const, profile };
    const valid = diaristDirectoryMutationSchema.safeParse({ ...input, requestId: crypto.randomUUID() });
    if (!valid.success) {
      const issue = valid.error.issues[0];
      const labels: Record<string, string> = { fullName: 'Nome completo', cpf: 'CPF', phone: 'Telefone', pixKey: 'Chave Pix', defaultAmount: 'Valor padrão', availability: 'Indisponibilidade' };
      const label = labels[String(issue?.path[1])];
      setError(label ? `Revise o campo ${label.toLocaleLowerCase('pt-BR')}. ${issue?.code === 'custom' ? issue.message : ''}`.trim() : 'Revise os dados do cadastro.');
      return;
    }
    setError('');
    submitting.current = true;
    setSaving(true);
    try {
      const result = await mutate<DiaristDirectoryMutationResult>(input);
      onSaved(result.diaristId, profile);
    } catch (cause) {
      setError(diaristErrorMessage(cause, 'Não foi possível salvar o cadastro.'));
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <form className="space-y-4" onSubmit={submit} autoComplete="off">
      <fieldset className="grid gap-4 sm:grid-cols-2" disabled={saving}>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor={`${formId}-name`}>Nome completo</Label>
          <Input id={`${formId}-name`} value={name} onChange={(e) => setName(e.target.value)} required maxLength={180} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${formId}-cpf`}>CPF</Label>
          <Input id={`${formId}-cpf`} value={cpf} onChange={(e) => setCpf(e.target.value)} required inputMode="numeric" maxLength={14} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${formId}-phone`}>Telefone (opcional)</Label>
          <Input id={`${formId}-phone`} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={32} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${formId}-pix`}>Chave Pix (opcional)</Label>
          <Input id={`${formId}-pix`} value={pixKey} onChange={(e) => setPixKey(e.target.value)} maxLength={180} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${formId}-amount`}>Valor padrão (opcional)</Label>
          <BrlAmountInput id={`${formId}-amount`} value={amount} onChange={setAmount} disabled={saving} />
        </div>
        <label className="flex min-h-10 items-center gap-2 text-sm font-medium sm:col-span-2">
          <input type="checkbox" checked={hasUnavailability} onChange={(e) => setHasUnavailability(e.target.checked)} />
          Informar período de indisponibilidade
        </label>
        {hasUnavailability && <>
          <div className="space-y-2">
            <Label htmlFor={`${formId}-from`}>Indisponível a partir de</Label>
            <Input id={`${formId}-from`} type="date" value={from} onChange={(e) => setFrom(e.target.value)} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${formId}-to`}>Indisponível até</Label>
            <Input id={`${formId}-to`} type="date" value={to} onChange={(e) => setTo(e.target.value)} min={from || undefined} required />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor={`${formId}-reason`}>Motivo da indisponibilidade</Label>
            <Textarea id={`${formId}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={500} />
          </div>
        </>}
      </fieldset>
      {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>Voltar</Button>
        <Button type="submit" disabled={saving}>{saving ? 'Salvando…' : 'Salvar cadastro'}</Button>
      </DialogFooter>
    </form>
  );
}
