'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';
import { ArrowUp, Check, Crown, Plus, Sparkles, X } from 'lucide-react';
import { PersonAvatar } from '@/components/patterns/person-avatar';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { cards, formats, sameAnswer, standings, targeted, valueOf, type Arena, type Challenge, type Entry, type Move, type Review } from './arena';
import type { useArenaSound } from './arena-sound';

type PlaySound = ReturnType<typeof useArenaSound>['play'];
type Choice = { key: string; entry: Entry; label: string; avatarUrl?: string };

function shortName(name: string) {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? parts[0] + ' ' + parts.at(-1) : parts[0];
}

export function Lobby({ start, resume, sound }: { start: (entries: Entry[]) => void; resume?: () => void; sound: PlaySound }) {
  const { activeUsers, user } = useAuth({ directory: true });
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Choice[]>([]);
  const query = search.trim().toLocaleLowerCase('pt-BR');
  const users = activeUsers.length ? activeUsers : user ? [user] : [];
  const matches = users.filter(person => person.username?.toLocaleLowerCase('pt-BR').includes(query))
    .sort((a, b) => a.username.localeCompare(b.username, 'pt-BR'));
  const guestKey = 'guest:' + query;

  function toggle(choice: Choice) {
    sound('select');
    setSelected(current => current.some(item => item.key === choice.key)
      ? current.filter(item => item.key !== choice.key)
      : current.length < 20 ? [...current, choice] : current);
  }

  return <>
    <h1>Quem vai jogar?</h1>
    <p>5 rodadas · Uma pergunta por pessoa a cada rodada</p>
    {resume && <Button onClick={resume} variant="ds-secondary">Retomar última sessão</Button>}
    <div className="arena-columns arena-lobby">
      <section className="arena-roster" aria-labelledby="arena-select-players">
        <h2 id="arena-select-players">Escolha os participantes</h2>
        <label htmlFor="find-player">Buscar colaborador ou incluir convidado</label>
        <input id="find-player" maxLength={40} value={search} placeholder="Digite um nome" onChange={event => setSearch(event.target.value)} />
        <div className="arena-people">
          {query && <button className="arena-person" disabled={selected.length >= 20 || selected.some(item => item.key === guestKey)}
            onClick={() => {
              toggle({ key: guestKey, entry: { guest: search.trim() }, label: search.trim() });
              setSearch('');
            }}>+ Convidado · {search.trim()}</button>}
          {matches.map(person => {
            const key = 'user:' + person.id;
            const picked = selected.some(item => item.key === key);
            return <button className="arena-person" key={key} disabled={!picked && selected.length >= 20}
              title={person.username} aria-label={person.username} aria-pressed={picked}
              onClick={() => toggle({ key, entry: { uid: person.id }, label: person.username, avatarUrl: person.avatarUrl })}>
              <PersonAvatar name={person.username} avatarUrl={person.avatarUrl} />
              <strong>{shortName(person.username)}</strong>
              {picked ? <Check size={16} aria-hidden /> : <Plus size={16} aria-hidden />}
            </button>;
          })}
        </div>
      </section>
      <section className="arena-roster arena-roster-picked" aria-labelledby="arena-picked-players">
        <h2 id="arena-picked-players">Jogadores <span aria-live="polite">{selected.length}</span></h2>
        <p>{selected.length ? 'A lista define a ordem da primeira rodada.' : 'Selecione uma pessoa para treinar ou várias para competir.'}</p>
        <ol className="arena-people arena-selected-people">{selected.map((choice, i) => <li className="arena-person" key={choice.key}>
          <b>{i + 1}.</b>
          <PersonAvatar name={choice.label} avatarUrl={choice.avatarUrl} size={32} />
          <strong title={choice.label}>{shortName(choice.label)}</strong>
          {i > 0 && <button aria-label={'Subir ' + choice.label} onClick={() => {
            const list = [...selected];
            list.splice(i - 1, 0, ...list.splice(i, 1));
            setSelected(list);
          }}><ArrowUp size={16} /></button>}
          <button aria-label={'Remover ' + choice.label} onClick={() => toggle(choice)}><X size={16} /></button>
        </li>)}</ol>
      </section>
    </div>
    <Button disabled={!selected.length} onClick={() => start(selected.map(item => item.entry))}>Iniciar partida</Button>
  </>;
}

function Options({ question, hint, submit, sound }: {
  question: Challenge; hint: number | null; submit: (answer: number[]) => void; sound: PlaySound;
}) {
  const [answer, setAnswer] = useState<number[]>([]);
  const [showPhoto, setShowPhoto] = useState(Boolean(question.photo));
  useEffect(() => {
    if (!question.photo) return;
    const timer = setTimeout(() => setShowPhoto(false), 4000);
    return () => clearTimeout(timer);
  }, [question.photo]);
  const order = question.format === 'order';
  if (showPhoto && question.photo) return <div><h2>Memorize o copo</h2>
    <Image src={question.photo} alt="Milkshake para identificar" width={240} height={240} className="mx-auto h-60 object-contain" /></div>;
  return <>
    <h2>{question.prompt}</h2>
    <div className="arena-options">{question.options.map((option, i) =>
      <button key={i} aria-pressed={answer.includes(i)} disabled={!order && hint === i} onClick={() => {
        sound('select');
        if (!order) setAnswer([i]);
        else setAnswer(answer.includes(i) ? answer.filter(item => item !== i) : [...answer, i]);
      }}>
        <b>{order ? answer.includes(i) ? answer.indexOf(i) + 1 : '·' : 'ABCD'[i]}</b>
        <span>{order && hint === i ? 'Primeiro passo · ' : ''}{option}</span>
      </button>)}</div>
    <Button disabled={answer.length !== (order ? question.options.length : 1)} onClick={() => submit(answer)}>Confirmar resposta</Button>
  </>;
}

export function QuestionPanel({ game, move, sound }: { game: Arena; move: (action: Move) => void; sound: PlaySound }) {
  const [cardOpen, setCardOpen] = useState(false);
  const player = game.players[game.seat];
  const card = player.card;
  const question = game.question!;
  const base = valueOf(question.format, game.round);
  const score = game.effect === 'double' ? 2 * base : game.effect === 'bonus' ? base + 2 : base;
  const alternatives = [...new Set(player.remaining.filter(format => format !== question.format))];
  return <section className="arena-challenge">
    <p className="arena-tag">{formats[question.format].title} · {game.round > 5 ? 'Desempate' : score + ' pts'}</p>
    {question.product && <h1>{question.product}</h1>}
    {card && game.round <= 5 && <section className="arena-held-card" aria-label="Carta na mão">
      <button className="arena-card" aria-expanded={cardOpen} aria-controls="arena-card-instructions"
        onClick={() => { sound('select'); setCardOpen(current => !current); }}>
        <Sparkles aria-hidden /><strong>{cards[card][0]}</strong>
        <span>{player.frozen ? 'Carta congelada' : cardOpen ? 'Recolher instruções' : 'Ver como usar'}</span>
      </button>
      <div id="arena-card-instructions" hidden={!cardOpen} className="arena-power">
        <p>{card === 'remove' ? 'Escolha um adversário. Ele perde até 2 pontos e você responde ao desafio desta vez.' : cards[card][1]}</p>
        {player.frozen ? <p>O congelamento impede usar esta carta nesta vez.</p>
          : card === 'freeze' && !game.freezeTargets?.length ? <p>Nesta vez, nenhum adversário pode receber o congelamento.</p>
          : targeted.includes(card) ? <div className="arena-card-targets">
            {game.players.map((other, target) => target !== game.seat && <Button key={target} variant="ds-secondary"
              disabled={card === 'freeze' && !game.freezeTargets?.includes(target)}
              onClick={() => move({ type: 'use', target })}>
              {other.name}{(card === 'remove' || card === 'steal') && ' · ' + other.points + ' pts'}
            </Button>)}
          </div> : card === 'swap' && alternatives.length ? <div className="arena-card-targets">
            {alternatives.map(format => <Button key={format} variant="ds-secondary"
              onClick={() => move({ type: 'use', format })}>{formats[format].title}</Button>)}
          </div> : <Button onClick={() => move(card === 'swap' ? { type: 'use', format: question.format } : { type: 'use' })}>
            {card === 'spin' ? 'Girar novamente' : card === 'swap' ? 'Trocar a pergunta' : 'Usar esta carta'}
          </Button>}
      </div>
    </section>}
    {game.message && <p role="status">{game.message}</p>}
    <Options key={question.prompt + question.options.join() + String(game.hint)} question={question} hint={game.hint}
      sound={sound} submit={answer => move({ type: 'answer', answer })} />
  </section>;
}

function Rematch({ questions, sound }: { questions: Review[]; sound: PlaySound }) {
  const [index, setIndex] = useState(0);
  const [result, setResult] = useState<boolean | null>(null);
  const item = questions[index];
  if (!item) return <p>Revanche concluída!</p>;
  return <section className="arena-rematch">
    <h2>Revanche · {index + 1} de {questions.length}</h2>
    {result === null ? <Options key={index} question={item} hint={null} sound={sound} submit={answer => {
      const correct = sameAnswer(answer, item.solution);
      setResult(correct);
      sound(correct ? 'correct' : 'wrong');
    }} /> : <>
      <strong>{result ? 'Acertou!' : 'Revise este passo'}</strong>
      <p>{item.explanation}</p>
      <Button onClick={() => { setIndex(index + 1); setResult(null); }}>Continuar</Button>
    </>}
  </section>;
}

export function ScorePanel({ game, sound, next, restart, focus }: {
  game: Arena; sound: PlaySound; next: () => void; restart: () => void; focus: (products: string[]) => void;
}) {
  const [replay, setReplay] = useState<number | null>(null);
  const final = game.phase === 'finished';
  const ranking = standings(game.players);
  if (final && game.winners.length === 1) {
    const champion = ranking.find(player => player.seat === game.winners[0]);
    if (champion) {
      for (const player of ranking) {
        if (player !== champion && player.rank === 1) player.rank = 2;
      }
      ranking.sort((a, b) => a.rank - b.rank);
    }
  }
  const results = game.reviews.filter(row => !row.duel);
  const products = [...new Set(results.map(row => row.product))].map(product => {
    const attempts = results.filter(row => row.product === product);
    return { product, count: attempts.length, correct: attempts.filter(row => row.correct).length };
  }).sort((a, b) => a.correct / a.count - b.correct / b.count);
  const performance = game.players.map((_, seat) => {
    const answers = results.filter(row => row.seat === seat);
    const hits = answers.filter(row => row.correct);
    return { answers, hits: hits.length, speed: hits.length ? hits.reduce((sum, row) => sum + row.elapsed, 0) / hits.length : Infinity };
  });
  const missed = products.filter(item => item.correct < item.count).map(item => item.product);
  return <>
    {final && <div className="arena-confetti" aria-hidden>{Array.from({ length: 36 }, (_, i) =>
      <i key={i} style={{ left: (i * 37 % 100) + '%', animationDelay: (i % 9) * 0.1 + 's' }} />)}</div>}
    <Crown size={38} className="mx-auto text-ds-accent" />
    <h1>{final ? game.winners.map(seat => game.players[seat].name).join(' e ') : 'Placar da rodada'}</h1>
    {final && <p>{game.players.length === 1 ? 'Treino concluído' : game.winners.length > 1 ? 'Vitória compartilhada' : 'Mestre dos Shakes'}</p>}
    <ol className="arena-scores">{ranking.map(player => {
      const change = player.previous - player.rank;
      const stats = performance[player.seat];
      return <li key={player.seat} style={{ '--shift': change } as React.CSSProperties}>
        <b>{game.winners.includes(player.seat) ? '★' : player.rank + 'º'}</b>
        <span>{player.name}
          {final && <small>{stats.hits}/{stats.answers.length} acertos
            {stats.hits > 0 && stats.hits === Math.max(...performance.map(item => item.hits)) && ' · Enciclopédia Coala'}
            {stats.hits > 0 && stats.hits === stats.answers.length && ' · Precisão absoluta'}
            {stats.hits > 0 && stats.speed === Math.min(...performance.map(item => item.speed)) && ' · Gatilho rápido'}
            {player.climb > 0 && player.climb === Math.max(...game.players.map(item => item.climb)) && ' · Rei da virada'}
          </small>}
          {player.used && <small>Carta · {cards[player.used][0]}</small>}
        </span>
        {change !== 0 && <strong>{change > 0 ? '↑' : '↓'}{Math.abs(change)}</strong>}
        <b>{player.points} pts</b>
      </li>;
    })}</ol>
    {!final ? <Button onClick={next}>{game.round > 5 ? 'Continuar desempate' : game.round === 5 ? 'Disputar desempate' : game.round === 4 ? 'Rodada de Ouro' : 'Próxima rodada'}</Button> : <>
      <details><summary>Desempenho por milkshake</summary>
        {products.map(row => <p key={row.product}>{row.product} · {row.correct}/{row.count} ({Math.round(row.correct * 100 / row.count)}%)</p>)}
        {missed.length > 0 && <Button variant="ds-secondary" onClick={() => focus(missed)}>Treinar sabores com erros</Button>}
      </details>
      <details><summary>Gabarito e revanche</summary>
        {game.players.map((person, seat) => <div key={seat}>
          <h2>{person.name}</h2>
          {performance[seat].answers.some(item => !item.correct) && <Button variant="ds-secondary" onClick={() => setReplay(seat)}>Revanche de {person.name}</Button>}
          {replay === seat && <Rematch key={seat} questions={performance[seat].answers.filter(row => !row.correct)} sound={sound} />}
          {game.reviews.filter(row => row.seat === seat).map((row, i) => <details key={i}>
            <summary>{row.correct ? '✓' : '✕'} {row.product} · {formats[row.format].title}</summary>
            <p>{row.prompt}</p><p>Sua resposta · {row.answer.map(index => row.options[index]).join(' → ')}</p>
            <p>{row.explanation}</p>
          </details>)}
        </div>)}
      </details>
      <Button onClick={restart}>Nova sessão</Button>
    </>}
  </>;
}
