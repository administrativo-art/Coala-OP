'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';
import { ArrowUp, Crown, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { cards, formats, sameAnswer, standings, targeted, valueOf, type Arena, type Challenge, type Entry, type Move, type Review } from './arena';
import type { useArenaSound } from './arena-sound';

type PlaySound = ReturnType<typeof useArenaSound>['play'];
type Choice = { entry: Entry; label: string };
export function Lobby({ start, resume, sound }: { start: (entries: Entry[]) => void; resume?: () => void; sound: PlaySound }) {
  const { activeUsers, user } = useAuth({ directory: true });
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Choice[]>([]);
  const query = search.trim().toLocaleLowerCase('pt-BR');
  const users = activeUsers.length ? activeUsers : user ? [user] : [];
  const matches = users.filter(person => person.username?.toLocaleLowerCase('pt-BR').includes(query))
    .sort((a, b) => a.username.localeCompare(b.username, 'pt-BR'));
  function add(choice: Choice) {
    sound('select');
    setSelected([...selected, choice]);
    setSearch('');
  }
  return <>
    <h1>Quem vai jogar?</h1>
    <p>5 rodadas · Uma pergunta por pessoa a cada rodada</p>
    {resume && <Button onClick={resume} variant="ds-secondary">Retomar última sessão</Button>}
    <div className="arena-columns">
      <section>
        <label htmlFor="find-player">Buscar colaborador ou incluir convidado</label>
        <input id="find-player" maxLength={40} value={search} placeholder="Digite um nome" onChange={event => setSearch(event.target.value)} />
        <div className="arena-list">
          {query && <button disabled={selected.length >= 20} onClick={() => add({ entry: { guest: search.trim() }, label: search.trim() })}>+ Convidado · {search.trim()}</button>}
          {matches.map(person => <button key={person.id} disabled={selected.length >= 20 || selected.some(item => 'uid' in item.entry && item.entry.uid === person.id)}
            onClick={() => add({ entry: { uid: person.id }, label: person.username })}>+ {person.username}</button>)}
        </div>
      </section>
      <section>
        <h2>Ordem de jogo · {selected.length}</h2>
        {!selected.length && <p>Selecione uma pessoa para treinar ou várias para competir.</p>}
        <ol className="arena-list">{selected.map(({ label }, i) => <li key={i}>
          <span>{i + 1}. {label}</span>
          {i > 0 && <button aria-label={'Subir ' + label} onClick={() => {
            const list = [...selected];
            list.splice(i - 1, 0, ...list.splice(i, 1));
            setSelected(list);
          }}><ArrowUp size={16} /></button>}
          <button aria-label={'Remover ' + label} onClick={() => setSelected(selected.filter((_, index) => index !== i))}><X size={16} /></button>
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
  const [choosing, setChoosing] = useState(false);
  const player = game.players[game.seat];
  const card = player.card;
  const question = game.question!;
  const base = valueOf(question.format, game.round);
  const score = game.effect === 'double' ? 2 * base : game.effect === 'bonus' ? base + 2 : base;
  const alternatives = [...new Set(player.remaining.filter(format => format !== question.format))];
  return <section className="arena-challenge">
    <p className="arena-tag">{formats[question.format].title} · {game.round > 5 ? 'Desempate' : score + ' pts'}</p>
    {question.product && <h1>{question.product}</h1>}
    {card && game.round <= 5 && <section className="arena-power">
      <button disabled={player.frozen} onClick={() => {
        if (card === 'swap' && !alternatives.length) move({ type: 'use', format: question.format });
        else if (targeted.includes(card) || card === 'swap') setChoosing(!choosing);
        else move({ type: 'use' });
      }}>{player.frozen ? 'Carta congelada' : 'Usar carta'} · {cards[card][0]}</button>
      <small>{card === 'swap' && !alternatives.length ? 'Último formato disponível. Troque a pergunta.' : cards[card][1]}</small>
      {choosing && (card === 'swap' ? alternatives.map(format =>
        <button key={format} onClick={() => move({ type: 'use', format })}>{formats[format].title}</button>)
        : game.players.map((other, target) => target !== game.seat &&
          <button key={target} onClick={() => move({ type: 'use', target })}>{other.name} · {other.points} pts</button>))}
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
