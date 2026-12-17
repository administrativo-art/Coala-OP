'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { Check, Sparkles, Volume2, VolumeX, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuthenticatedApi } from '@/hooks/use-authenticated-api';
import { cards, formats, type Arena, type Entry, type Move } from './arena';
import { Lobby, QuestionPanel, ScorePanel } from './arena-panels';
import { reelTimes, useArenaSound } from './arena-sound';
import './arena.css';

type Sound = ReturnType<typeof useArenaSound>;

function Reel({ result, sound, finish }: { result: Arena; sound: Sound; finish: () => void }) {
  const track = useRef<HTMLDivElement>(null);
  const [stopped, setStopped] = useState(false);
  const callbacks = useRef({ finish, sound });
  useEffect(() => { callbacks.current = { finish, sound }; });
  const winner = result.phase === 'cards' ? 'Carta surpresa' : formats[result.question!.format].title;
  const player = result.players[result.seat];
  const labels = result.round >= 5 ? ['Monte o copo', '★'] : [...new Set(player.remaining.map(format => formats[format].title))];
  if (!player.card && !player.used && result.round >= 2 && result.round <= 4) labels.push('Carta surpresa');
  if (labels.length < 2) labels.push('Quiz do Shake', '★');
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const animation = reduced ? null : track.current?.animate(reelTimes.map((time, i) => ({
      transform: 'translateY(' + (-i * 72) + 'px)', offset: time / 3,
    })), { duration: 3000, fill: 'forwards' });
    callbacks.current.sound.play('spin');
    const stop = window.setTimeout(() => {
      setStopped(true);
      callbacks.current.sound.play('stop');
    }, 3000);
    const open = window.setTimeout(() => callbacks.current.finish(), 3750);
    return () => { animation?.cancel(); window.clearTimeout(stop); window.clearTimeout(open); };
  }, []);
  return <div className={'arena-reel ' + (stopped ? 'landed' : '')}>
    <div className="arena-window" aria-hidden>
      <div ref={track}>{reelTimes.map((_, index) => <div key={index}>
        {index === 24 ? winner : labels[index % labels.length]}
      </div>)}</div>
    </div>
    <span role="status" className="arena-reduced">{stopped ? winner : 'Sorteando…'}</span>
  </div>;
}

export function ArenaGame({ uid, close }: { uid: string; close: () => void }) {
  const api = useAuthenticatedApi();
  const sound = useArenaSound();
  const [game, setGame] = useState<Arena | null>(null);
  const [rolling, setRolling] = useState<Arena | null>(null);
  const storageKey = 'coala.quiz.session.' + uid;
  const [saved, setSaved] = useState(() => {
    try { return sessionStorage.getItem(storageKey) ?? ''; } catch { return ''; }
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const newId = useRef('');

  function present(result: Arena) {
    setRolling(null);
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
    try {
      if (!action && !newId.current) newId.current = crypto.randomUUID();
      const result = await api<Arena>('/api/treinamento/quiz/sessions', {
        method: 'POST', cache: 'no-store',
        json: action ? { id: game?.id ?? saved, revision: game?.revision ?? 0, move: action }
          : 'focus' in input ? { id: newId.current, from: game?.id } : { id: newId.current, ...input },
        fallbackError: 'Não foi possível atualizar a partida.',
      });
      newId.current = '';
      setSaved(result.id);
      try { sessionStorage.setItem(storageKey, result.id); } catch { /* Optional resume */ }
      if (action?.type === 'spin' || (action?.type === 'use' && result.effect === 'spin')) setRolling(result);
      else if (action?.type === 'use' || action?.type === 'pick') {
        sound.play('power');
        setGame(result);
        lock.current = false;
      } else present(result);
    } catch (failure) {
      lock.current = false;
      setError(failure instanceof Error ? failure.message : 'Falha ao salvar a vez.');
    } finally { setBusy(false); }
  }
  const move = (action: Move) => void send({ move: action });
  const resume = () => move({ type: 'resume' });
  const player = game?.players[game.seat];
  const round = game?.round ?? 0;
  return <div className={'arena ' + (round === 5 ? 'gold' : '')} onPointerDownCapture={() => sound.unlock()} onKeyDownCapture={() => sound.unlock()}>
    <header>
      <Button variant="on-dark-secondary" disabled={busy || !!rolling} onClick={close}>← Quiz do Shake</Button>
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
        {rolling ? <Reel result={rolling} sound={sound} finish={() => present(rolling)} /> :
          <div className="arena-scene" key={game.phase + game.seat + round}>
            {game.phase === 'ready' && <>
              <Sparkles className="mx-auto text-ds-accent" size={36} />
              <h1>Vez de {player?.name}</h1>
              {round === 5 && <p>Monte o copo vale 6 pontos!</p>}
              {game.players[game.seat].card && round <= 5 && <p>Carta na mão · {cards[game.players[game.seat].card!][0]}</p>}
              <Button onClick={() => move({ type: 'spin' })}>Girar roleta</Button>
            </>}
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
