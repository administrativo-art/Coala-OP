'use client';

import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { useAuthenticatedApi } from '@/hooks/use-authenticated-api';
import type { Arena } from './arena';

export function CancelArenaButton({ game, uid, disabled, onCancelled }: {
  game: Pick<Arena, 'id' | 'revision'>;
  uid: string;
  disabled?: boolean;
  onCancelled: () => void;
}) {
  const api = useAuthenticatedApi();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);

  async function confirm() {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    setError('');
    try {
      await api<{ cancelled: true }>('/api/treinamento/quiz/sessions', {
        method: 'POST', json: { id: game.id, revision: game.revision, cancel: true },
        fallbackError: 'Não foi possível cancelar a partida.',
      });
      const key = 'coala.quiz.session.' + uid;
      for (const storageName of ['sessionStorage', 'localStorage'] as const) {
        try {
          const storage = window[storageName];
          if (storage.getItem(key) === game.id) storage.removeItem(key);
        } catch { /* Server cancellation also invalidates resume. */ }
      }
      setOpen(false);
      onCancelled();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível cancelar a partida.');
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  return <AlertDialog open={open} onOpenChange={next => {
    if (lock.current) return;
    setError('');
    setOpen(next);
  }}>
    <AlertDialogTrigger asChild>
      <Button variant="ds-secondary" disabled={disabled}>Cancelar partida</Button>
    </AlertDialogTrigger>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>Cancelar a partida em andamento?</AlertDialogTitle>
        <AlertDialogDescription>O jogo será encerrado e sairá da lista de retomada. Você poderá iniciar uma nova partida em seguida.</AlertDialogDescription>
      </AlertDialogHeader>
      {error && <p role="alert">{error}</p>}
      <AlertDialogFooter>
        <AlertDialogCancel disabled={pending}>Manter partida</AlertDialogCancel>
        <Button variant="destructive" disabled={pending} onClick={() => void confirm()}>
          {pending ? 'Cancelando…' : 'Confirmar cancelamento'}
        </Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
