'use client';

import { Suspense, useRef, useState } from 'react';
import { Check, Sparkles, Volume2, VolumeX, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuthenticatedApi } from '@/hooks/use-authenticated-api';
import { cards, type Arena, type Entry, type Move } from './arena';
import { Lobby, QuestionPanel, ScorePanel } from './arena-panels';
import { useArenaSound } from './arena-sound';
import { Wheel } from './arena-wheel-view';
import './arena.css';

export function ArenaGame({ uid, close, initialGame }: { uid: string; close: () => void; initialGame?: Arena | null }) {
  const api = useAuthenticatedApi();
  const sound = useArenaSound();
  const [game, setGame] = useState<Arena | null>(initialGame ?? null);
  const [rolling, setRolling] = useState<Arena | null>(null);
  const [spinning, setSpinning] = useState(false);
  const storageKey = 'coala.quiz.session.' + uid;
  const [saved, setSaved] = useState(() => {
    try { return sessionStorage.getItem(storageKey) ?? localStorage.getItem(storageKey) ?? ''; } catch { return ''; }
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const newId = useRef('');

  function present(result: Arena) {
    setRolling(null);
    setSpinning(false);
    setGame(result);
    lock.current = false;
    const cues = { ready: result.round === 5 ? 'gold' : 'turn', cards: 'flip', question: 'open',
      feedback: result.feedback?.correct ? 'correct' : 'wrong', board: 'board', finished: 'win' } as const;
    sound.play(cues[result.phase]);
  }

  async function send(input: { entries: Entry[] } | { move: Move } | { focus: string[] }) {
    if (lock.current) return;
    lock.current = true;
    sound.unlock();
    setBusy(true);
    setError('');
    if ('entries' in input) sound.play('enter');
    const action = 'move' in input ? input.move : null;
    const willSpin = action?.type === 'spin' || (action?.type === 'use' && game?.players[game.seat].card === 'spin');
    if (willSpin) setSpinning(true);
    try {
      if (!action && !newId.current) newId.current = crypto.randomUUID();
      const result = await api<Arena>('/api/treinamento/quiz/sessions', {
        method: 'POST', cache: 'no-store',
        json: action ? { id: game?.id ?? saved, revision: game?.revision ?? 0, move: action,
          ...(action.type === 'answer' ? { autoAdvance: true } : {}) }
          : 'focus' in input ? { id: newId.current, from: game?.id } : { id: newId.current, ...input },
        fallbackError: 'Não foi possível atualizar a partida.',
      });
      newId.current = '';
      setSaved(result.id);
      try { sessionStorage.setItem(storageKey, result.id); localStorage.setItem(storageKey, result.id); } catch { /* Optional resume */ }
      if (action?.type === 'spin' || (action?.type === 'use' && result.effect === 'spin')) setRolling(result);
      else if (action?.type === 'use' || action?.type === 'pick') {
        sound.play('power');
        setGame(result);
        lock.current = false;
      } else present(result);
    } catch (failure) {
      lock.current = false;
      setSpinning(false);
      setRolling(null);
      setError(failure instanceof Error ? failure.message : 'Falha ao salvar a vez.');
    } finally { setBusy(false); }
  }
  const move = (action: Move) => {
    if (action.type === 'next' && game?.continuation && !lock.current) present(game.continuation);
    else void send({ move: action });
  };
  const resume = () => move({ type: 'resume' });
  const player = game?.players[game.seat];
  const round = game?.round ?? 0;
  return <div className={'arena ' + (round === 5 ? 'gold' : '')} onPointerDownCapture={() => sound.unlock()} onKeyDownCapture={() => sound.unlock()}>
    <header>
      <Button variant="on-dark-secondary" disabled={busy || spinning} onClick={close}>← Quiz do Shake</Button>
      <Button variant="on-dark-secondary" onClick={sound.toggle} aria-pressed={sound.enabled} aria-label={sound.enabled ? 'Desligar som' : 'Ligar som'}>
        {sound.enabled ? <Volume2 /> : <VolumeX />} {sound.enabled ? 'Som ligado' : 'Som desligado'}
      </Button>
    </header>
    <fieldset disabled={busy} aria-busy={busy}>
      {error && <div role="alert">{error} {game && <Button variant="ds-secondary" onClick={resume}>Retomar partida</Button>}</div>}
      {!game ? <Suspense fallback={<p>Buscando jogadores…</p>}>
        <Lobby sound={sound.play} start={entries => void send({ entries })} resume={saved ? resume : undefined} />
      </Suspense> : <>
        {game.phase !== 'finished' && <div className="arena-status">
          <strong>{round > 5 ? 'Desempate' : round === 5 ? 'Rodada de Ouro · 5/5' : 'Rodada ' + round + '/5'}</strong>
          {game.phase !== 'board' && <span>{player?.name} · {player?.points} pts</span>}
        </div>}
        {spinning || game.phase === 'ready' ? <div className="arena-scene">
          <h1>Vez de {player?.name}</h1>
          {round === 5 && <p>Monte o copo vale 6 pontos!</p>}
          {player?.card && round <= 5 && <p>Carta na mão · {cards[player.card][0]}</p>}
          <Wheel game={game} result={rolling} active={spinning} sound={sound} start={() => move({ type: 'spin' })} finish={present} />
        </div> :
          <div className="arena-scene" key={game.phase + game.seat + round}>
            {game.phase === 'cards' && <>
              <h1>Escolha uma carta</h1>
              <div className="arena-columns">{game.offers.map(card => <button className="arena-card" key={card} onClick={() => move({ type: 'pick', card })}>
                <Sparkles /><strong>{cards[card][0]}</strong><span>{cards[card][1]}</span>
              </button>)}</div>
            </>}
            {game.phase === 'question' && <QuestionPanel game={game} move={move} sound={sound.play} />}
            {game.feedback && <div role="status" className={'arena-result ' + (game.feedback.correct ? 'hit' : 'miss')}>
              {game.feedback.correct ? <Check /> : <X />}
              <h1>{game.feedback.correct ? 'Acertou!' : 'Errou!'}</h1>
              {round <= 5 && <strong>{game.feedback.points > 0 ? '+' : ''}{game.feedback.points} pts</strong>}
              <Button onClick={() => move({ type: 'next' })}>{game.feedback.retry ? 'Segunda chance' : 'Continuar'}</Button>
            </div>}
            {(game.phase === 'board' || game.phase === 'finished') && <ScorePanel game={game} sound={sound.play}
              next={() => move({ type: 'next' })} restart={() => setGame(null)} focus={focus => void send({ focus })} />}
          </div>}
      </>}
    </fieldset>
  </div>;
}
