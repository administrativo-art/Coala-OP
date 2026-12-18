'use client';

import { CancelArenaButton } from './arena-cancel';
import { ArenaGuide } from './arena-guide';
import { ArenaGame } from './arena-game';
import { photos, type Arena } from './arena';
import { AuthenticatedApiError } from '@/lib/authenticated-api-client';
import Image from 'next/image';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, Crown, Flame, RotateCcw, Trophy, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { useAuthenticatedApi } from '@/hooks/use-authenticated-api';
import { cn } from '@/lib/utils';
import { quizKeyAction } from './quiz-keys';

type Question = { id: string; type: string; productName: string; prompt: string; options: { id: string; text: string }[] };
type Started = { attemptId: string; expiresAt: string; questions: Question[] };
type Grade = {
  score: number;
  total: number;
  percent: number;
  details: { questionId: string; correct: boolean; selectedOptionId: string | null; correctOptionText: string; explanation: string }[];
};
type SessionScore = { id: string; startedAt: number; players: { name: string; points: number; winner: boolean }[] };

type RankingEntry = {
  isMe: boolean;
  displayName: string;
  position: number;
  bestScore: number;
  bestTotal: number;
  bestPercent: number;
  averagePercent: number;
  attempts: number;
};

type View = 'arena' | 'home' | 'play' | 'result' | 'ranking';

const GAME_FONT = { fontFamily: "'Baloo 2', system-ui, sans-serif" } as const;
const LETTERS = ['A', 'B', 'C', 'D'];

function levelFor(percent: number) {
  if (percent >= 90) return { title: 'Mestre do Shake', note: 'Ficha na ponta da língua. Pode ensinar a turma.' };
  if (percent >= 70) return { title: 'Barista de elite', note: 'Quase perfeito. Revise os erros e volte pelo topo.' };
  if (percent >= 40) return { title: 'Aprendiz de milkshake', note: 'Boa base. Confira a ficha e jogue de novo.' };
  return { title: 'Hora de treinar', note: 'Sem drama: leia a ficha dos shakes e tente outra vez.' };
}

// ─── Peças ────────────────────────────────────────────────────────────────────

function Stage({ children, arena = false }: { children: React.ReactNode; arena?: boolean }) {
  return (
    <main className={cn("relative min-h-screen overflow-x-clip bg-ds-dark font-ds text-ds-on-dark", arena && "quiz-arena-stage")}>
      <div aria-hidden="true" className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rotate-12 rounded-[48px] bg-ds-accent/25" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-28 -right-20 h-80 w-80 -rotate-12 rounded-[56px] bg-ds-modal/30" />
      <div className="relative mx-auto flex min-h-screen w-full max-w-[1080px] flex-col px-4 pb-10 pt-5 sm:px-6">{children}</div>
    </main>
  );
}

function TopBar({ view, onNavigate }: { view: View; onNavigate: (view: View) => void }) {
  const playing = view === 'play';
  return (
    <header className="mb-6 flex items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <Image src="/logosidebar.png" alt="Coala" width={40} height={40} className="h-10 w-10 rounded-ds-btn object-cover" />
        <p className="text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-ds-accent-kicker">Treinamento Coala</p>
      </div>
      <nav aria-label="Seções do quiz" className="flex gap-2">
        <button
          type="button"
          onClick={() => !playing && onNavigate('home')}
          aria-current={view !== 'ranking' ? 'page' : undefined}
          className={cn(
            'rounded-ds-pill px-4 py-2 text-[13px] font-bold transition-colors duration-150 outline-hidden focus-visible:ring-2 focus-visible:ring-ds-accent-kicker',
            view !== 'ranking' ? 'bg-ds-accent text-white' : 'bg-white/10 text-ds-on-dark-2 hover:bg-white/15',
          )}
        >
          Jogar
        </button>
        <button
          type="button"
          onClick={() => onNavigate('ranking')}
          disabled={playing}
          title={playing ? 'Termine o quiz para ver o placar' : undefined}
          aria-current={view === 'ranking' ? 'page' : undefined}
          className={cn(
            'flex items-center gap-1.5 rounded-ds-pill px-4 py-2 text-[13px] font-bold transition-colors duration-150 outline-hidden focus-visible:ring-2 focus-visible:ring-ds-accent-kicker disabled:cursor-not-allowed disabled:opacity-50',
            view === 'ranking' ? 'bg-ds-accent text-white' : 'bg-white/10 text-ds-on-dark-2 hover:bg-white/15',
          )}
        >
          <Trophy aria-hidden="true" size={14} /> Placar
        </button>
      </nav>
    </header>
  );
}

function ProgressSegments({ total, answered, current }: { total: number; answered: number; current: number }) {
  return (
    <div role="progressbar" aria-label="Progresso do quiz" aria-valuemin={0} aria-valuemax={total} aria-valuenow={answered} className="flex gap-1.5">
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className={cn(
            'h-2.5 flex-1 rounded-ds-pill transition-colors duration-200 motion-reduce:transition-none',
            i < answered ? 'bg-ds-accent' : i === current ? 'bg-ds-accent-kicker/60' : 'bg-white/15',
          )}
        />
      ))}
    </div>
  );
}

function Notice({ tone, children }: { tone: 'danger' | 'info'; children: React.ReactNode }) {
  return (
    <p
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cn(
        'mb-4 rounded-ds-btn px-4 py-3 text-[13px] font-semibold',
        tone === 'danger' ? 'bg-ds-danger-bg text-ds-danger' : 'bg-ds-info-bg text-ds-info',
      )}
    >
      {children}
    </p>
  );
}

// ─── Telas ────────────────────────────────────────────────────────────────────

function Home({ onStart, onArena, onResume, activeSession, starting, cancelSession }: {
  cancelSession: React.ReactNode;
  onStart: () => void; onArena: () => void; onResume: () => void; activeSession: Arena | null; starting: boolean;
}) {
  return (
    <section aria-labelledby="quiz-title" className="flex flex-1 flex-col justify-center">
      <div className="rounded-ds-modal bg-ds-warm p-6 text-ds-ink shadow-ds-modal sm:p-9">
        <p className="mb-2 text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-ds-accent-ink">Linha Milkshake</p>
        <h1 id="quiz-title" style={GAME_FONT} className="text-[44px] font-extrabold leading-[0.95] tracking-tight sm:text-[56px]">
          Quiz do <span className="text-ds-accent">Shake</span>
        </h1>
        {activeSession && <section className="quiz-resume" aria-labelledby="resume-title">
          <div><h2 id="resume-title">Partida em andamento</h2>
            <p>{activeSession.round > 5 ? 'Desempate' : 'Rodada ' + activeSession.round + ' de 5'} · {activeSession.players.length} jogador(es)</p>
            <strong>{activeSession.phase === 'board' ? 'Placar da rodada' : 'Vez de ' + activeSession.players[activeSession.seat].name}</strong>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={onResume}>Retomar jogo <ArrowRight size={18} /></Button>
            {cancelSession}
          </div>
        </section>}
        <div className="my-4 flex justify-center -space-x-4" aria-hidden>
          {Object.values(photos).map((src, index) => <Image key={src} src={src} width={150} height={180} alt=""
            className="max-h-48 w-1/4 object-contain" style={{ transform: `rotate(${index * 6 - 9}deg)` }} />)}
        </div>
        <p className="mb-5 text-ds-ink-muted">5 rodadas de desafios com roleta, cartas e uma final em dobro. Joguem na mesma máquina.</p>
        <div className="flex flex-wrap gap-3">
          <Button disabled={starting} onClick={onArena} className="h-12 px-8">Criar sessão <ArrowRight size={18} /></Button>
          <Button variant="ds-secondary" onClick={onStart} disabled={starting} className="h-12">
            {starting ? 'Preparando…' : 'Quiz individual · 10 perguntas'}
          </Button>
          <ArenaGuide />
        </div>
      </div>
    </section>
  );
}

function Play({
  questions,
  onFinish,
  submitting,
}: {
  questions: Question[];
  onFinish: (answers: Record<string, string>) => void;
  submitting: boolean;
}) {
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const question = questions[index];
  const selected = answers[question.id] ?? null;
  const isLast = index === questions.length - 1;
  const answered = Object.keys(answers).length;

  const advance = useCallback(() => {
    if (!selected || submitting) return;
    if (isLast) onFinish(answers);
    else setIndex((current) => Math.min(current + 1, questions.length - 1));
  }, [selected, submitting, isLast, onFinish, answers, questions.length]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const action = quizKeyAction(
        event.key,
        question.options.length,
        Boolean(target?.closest('button, a, input, textarea, select, [role="radio"]')),
      );
      if (action?.kind === 'choose') {
        setAnswers((current) => ({ ...current, [question.id]: question.options[action.index].id }));
      } else if (action?.kind === 'advance') {
        advance();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [question, advance]);

  return (
    <section aria-labelledby="question-title" className="flex flex-1 flex-col">
      <div className="mb-3 flex items-end justify-between">
        <p className="flex items-center gap-1.5 text-[13px] font-bold text-ds-on-dark-2">
          <Flame aria-hidden="true" size={15} className="text-ds-accent-kicker" />
          {answered} de {questions.length} respondidas
        </p>
        <p style={GAME_FONT} className="text-[22px] font-extrabold leading-none">
          {index + 1}<span className="text-ds-on-dark-muted">/{questions.length}</span>
        </p>
      </div>
      <ProgressSegments total={questions.length} answered={answered} current={index} />

      <div className="mt-6 rounded-ds-modal bg-ds-warm p-5 text-ds-ink shadow-ds-modal sm:p-8">
        <p className="mb-2 text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-ds-accent-ink">{question.productName}</p>
        <h2 id="question-title" style={GAME_FONT} className="text-[24px] font-extrabold leading-[1.1] sm:text-[30px]">
          {question.prompt}
        </h2>
        <div role="radiogroup" aria-labelledby="question-title" className="mt-6 space-y-3">
          {question.options.map((option, i) => {
            const isSelected = selected === option.id;
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={isSelected}
                onClick={() => setAnswers((current) => ({ ...current, [question.id]: option.id }))}
                className={cn(
                  'group flex w-full items-center gap-3 rounded-ds-btn-lg border-2 p-2.5 pr-4 text-left outline-hidden',
                  'transition-[transform,background-color,border-color] duration-150 ease-ds-lift motion-reduce:transition-none',
                  'hover:-translate-y-0.5 motion-reduce:hover:translate-y-0 focus-visible:ring-2 focus-visible:ring-ds-accent-ink focus-visible:ring-offset-2',
                  isSelected ? 'border-ds-accent bg-ds-accent text-white' : 'border-ds-border bg-ds-surface hover:border-ds-accent-ink',
                )}
              >
                <span
                  aria-hidden="true"
                  style={GAME_FONT}
                  className={cn(
                    'flex h-10 w-10 shrink-0 items-center justify-center rounded-ds-btn text-[18px] font-extrabold',
                    isSelected ? 'bg-white text-ds-accent-ink' : 'bg-ds-dark text-ds-on-dark',
                  )}
                >
                  {LETTERS[i]}
                </span>
                <span className="text-[15px] font-bold leading-snug">{option.text}</span>
              </button>
            );
          })}
        </div>
        <div className="mt-6 flex items-center justify-between gap-3">
          <p className="hidden text-[12px] text-ds-ink-muted sm:block">Dica: use as teclas A–D e Enter.</p>
          <Button type="button" onClick={advance} disabled={!selected || submitting} className="ml-auto h-12 rounded-ds-btn-lg px-8 font-extrabold">
            {submitting ? 'Corrigindo…' : isLast ? 'Finalizar quiz' : 'Próxima'}
            <ArrowRight aria-hidden="true" size={18} />
          </Button>
        </div>
      </div>
    </section>
  );
}

function ScoreRing({ percent }: { percent: number }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(percent));
    return () => cancelAnimationFrame(frame);
  }, [percent]);
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  return (
    <div className="relative h-36 w-36 shrink-0">
      <svg viewBox="0 0 128 128" className="h-full w-full -rotate-90" aria-hidden="true">
        <circle cx="64" cy="64" r={radius} fill="none" strokeWidth="12" className="stroke-ds-seg" />
        <circle
          cx="64"
          cy="64"
          r={radius}
          fill="none"
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - shown / 100)}
          className="stroke-ds-accent transition-[stroke-dashoffset] duration-700 ease-ds-lift motion-reduce:transition-none"
        />
      </svg>
      <p style={GAME_FONT} className="absolute inset-0 flex items-center justify-center text-[38px] font-extrabold">
        {percent}%
      </p>
    </div>
  );
}

function Result({ grade, questions, onAgain, onRanking }: { grade: Grade; questions: Question[]; onAgain: () => void; onRanking: () => void }) {
  const level = levelFor(grade.percent);
  const byId = useMemo(() => new Map(questions.map((q) => [q.id, q])), [questions]);
  return (
    <section aria-labelledby="result-title" className="space-y-5">
      <div className="rounded-ds-modal bg-ds-warm p-6 text-ds-ink shadow-ds-modal sm:p-8">
        <div className="flex flex-col items-center gap-5 text-center sm:flex-row sm:text-left">
          <ScoreRing percent={grade.percent} />
          <div>
            <p className="mb-1 text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-ds-accent-ink">
              {grade.score} de {grade.total} acertos
            </p>
            <h1 id="result-title" style={GAME_FONT} className="text-[34px] font-extrabold leading-none">{level.title}</h1>
            <p className="mt-2 text-[14px] text-ds-ink-muted">{level.note}</p>
          </div>
        </div>
        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <Button type="button" onClick={onAgain} className="h-12 rounded-ds-btn-lg px-8 font-extrabold">
            <RotateCcw aria-hidden="true" size={16} /> Jogar de novo
          </Button>
          <Button type="button" variant="outline" onClick={onRanking} className="h-12 rounded-ds-btn-lg px-8 font-extrabold">
            <Trophy aria-hidden="true" size={16} /> Ver placar
          </Button>
        </div>
      </div>

      <h2 className="text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-ds-accent-kicker">Revisão das respostas</h2>
      <ol className="space-y-3">
        {grade.details.map((detail, i) => {
          const question = byId.get(detail.questionId);
          const selectedText = question?.options.find((option) => option.id === detail.selectedOptionId)?.text ?? 'Sem resposta';
          return (
            <li key={detail.questionId} className="rounded-ds-card bg-ds-warm p-4 text-ds-ink">
              <div className="flex items-start gap-3">
                <span
                  className={cn(
                    'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-ds-pill',
                    detail.correct ? 'bg-ds-ok-bg text-ds-ok' : 'bg-ds-danger-bg text-ds-danger',
                  )}
                >
                  {detail.correct ? <Check aria-label="Acertou" size={16} /> : <X aria-label="Errou" size={16} />}
                </span>
                <div className="min-w-0">
                  <p className="text-[14px] font-bold leading-snug">{i + 1}. {question?.prompt}</p>
                  {!detail.correct && (
                    <p className="mt-1 text-[13px] text-ds-danger">Você respondeu: {selectedText}</p>
                  )}
                  <p className="mt-1 text-[13px] text-ds-ink-muted">{detail.explanation}</p>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Ranking({ entries, sessions, loadMore, loading, error }: { sessions: SessionScore[]; loadMore?: () => void; entries: RankingEntry[] | null; loading: boolean; error: string | null }) {
  const podium = entries?.slice(0, 3) ?? [];
  const order = [podium[1], podium[0], podium[2]];
  const heights = ['h-24', 'h-32', 'h-20'];
  return (
    <section aria-labelledby="ranking-title">
      <h1 id="ranking-title" style={GAME_FONT} className="mb-1 text-[34px] font-extrabold leading-none">Placar geral</h1>
      <h2 className="mt-5 font-bold">Partidas que você organizou</h2>
      {!loading && !error && sessions.length === 0 && !loadMore && <p>Nenhuma partida concluída por aqui.</p>}
      {sessions.map(session => <section className="my-3 rounded-ds-card bg-white/10 p-4" key={session.id}>
        <h3 className="font-bold">Partida de {new Date(session.startedAt).toLocaleString('pt-BR')}</h3>
        <ul>{session.players.map((player, seat) => <li key={seat}>{player.name} · {player.points} pts{player.winner && ' · Vitória'}</li>)}</ul>
      </section>)}
      {loadMore && <Button variant="on-dark-secondary" onClick={loadMore} disabled={loading}>Ver mais partidas</Button>}
      <h2 className="mt-6 font-bold">Quiz individual</h2>
      <p className="mb-5 text-[13px] text-ds-on-dark-2">Ordenado pela melhor nota de cada colaborador. Empate vence quem chegou primeiro.</p>
      {error && <Notice tone="danger">{error}</Notice>}
      {loading && <Notice tone="info">Carregando o placar…</Notice>}
      {!loading && !error && entries && entries.length === 0 && (
        <Notice tone="info">Nenhum quiz individual concluído.</Notice>
      )}
      {entries && entries.length >= 3 && (
        <div className="mb-6 flex items-end justify-center gap-3">
          {order.map((entry, i) => entry && (
            <div key={entry.position} className="flex w-1/3 max-w-[180px] flex-col items-center text-center">
              {entry.position === 1 && <Crown aria-hidden="true" size={22} className="mb-1 text-ds-accent-kicker" />}
              <p className="w-full truncate text-[13px] font-bold">{entry.displayName}</p>
              <div className={cn('mt-2 flex w-full items-start justify-center rounded-t-ds-card pt-2', heights[i], entry.position === 1 ? 'bg-ds-accent' : 'bg-white/15')}>
                <span style={GAME_FONT} className="text-[26px] font-extrabold leading-none">{entry.position}º</span>
              </div>
              <p className="w-full bg-white/10 py-1 text-[12px] font-bold">{entry.bestPercent}%</p>
            </div>
          ))}
        </div>
      )}
      {entries && entries.length > 0 && (
        <ol className="space-y-2">
          {entries.map((entry) => {
            const mine = entry.isMe;
            return (
              <li
                key={entry.position}
                className={cn(
                  'flex items-center gap-3 rounded-ds-btn-lg px-4 py-3',
                  mine ? 'bg-ds-accent text-white' : 'bg-ds-warm text-ds-ink',
                )}
              >
                <span style={GAME_FONT} className="w-8 text-[20px] font-extrabold">{entry.position}º</span>
                <span className="min-w-0 flex-1 truncate text-[14.5px] font-bold">
                  {entry.displayName}{mine ? ' (você)' : ''}
                </span>
                <span className={cn('hidden text-[12px] sm:inline', mine ? 'text-white' : 'text-ds-ink-muted')}>
                  {entry.attempts} {entry.attempts === 1 ? 'partida' : 'partidas'} · média {entry.averagePercent}%
                </span>
                <span style={GAME_FONT} className="text-[20px] font-extrabold">{entry.bestPercent}%</span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

// ─── Jogo ─────────────────────────────────────────────────────────────────────

export function QuizGame() {
  const { firebaseUser, loading: authLoading } = useAuth();
  const api = useAuthenticatedApi();
  const [view, setView] = useState<View>('home');
  const [savedSession, setSavedSession] = useState<{ uid: string; game: Arena } | null>(null);
  const [arenaInitial, setArenaInitial] = useState<Arena | null>(null);
  const activeSession = savedSession?.uid === firebaseUser?.uid ? savedSession?.game ?? null : null;
  useEffect(() => {
    if (!firebaseUser || view !== 'home') return;
    const uid = firebaseUser.uid;
    const key = 'coala.quiz.session.' + uid;
    let id: string | null;
    try { id = sessionStorage.getItem(key) ?? localStorage.getItem(key); } catch { return; }
    if (!id) return;
    let cancelled = false;
    void api<Arena>('/api/treinamento/quiz/sessions', {
      method: 'POST', json: { id, revision: 0, move: { type: 'resume' } },
    }).then(game => {
      if (cancelled) return;
      if (game.phase === 'finished') {
        setSavedSession(null);
        try { sessionStorage.removeItem(key); localStorage.removeItem(key); } catch { /* Optional resume */ }
      } else setSavedSession({ uid, game });
    }).catch(failure => {
      if (cancelled) return;
      setSavedSession(null);
      if (failure instanceof AuthenticatedApiError && failure.status === 404) {
        try { sessionStorage.removeItem(key); localStorage.removeItem(key); } catch { /* Optional resume */ }
      }
    });
    return () => { cancelled = true; };
  }, [api, firebaseUser, view]);
  const [quiz, setQuiz] = useState<Started | null>(null);
  const [grade, setGrade] = useState<Grade | null>(null);
  const [busy, setBusy] = useState(false);
  const sendingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [ranking, setRanking] = useState<RankingEntry[] | null>(null);
  const [sessionPage, setSessionPage] = useState<{ uid: string; scores: SessionScore[]; nextCursor: string | null }>();
  const history = sessionPage?.uid === firebaseUser?.uid ? sessionPage : undefined;
  const rankingRequest = useRef(0);
  const [rankingLoading, setRankingLoading] = useState(false);
  const [rankingError, setRankingError] = useState<string | null>(null);

  const loadRanking = useCallback(async (cursor?: string) => {
    const uid = firebaseUser?.uid;
    if (!uid) return;
    const request = ++rankingRequest.current;
    if (!cursor) setSessionPage(undefined);
    setRankingLoading(true);
    setRankingError(null);
    try {
      const path = '/api/treinamento/quiz/ranking' + (cursor ? '?sessionCursor=' + encodeURIComponent(cursor) : '');
      const data = await api<{ ranking: RankingEntry[]; sessions?: { scores: SessionScore[]; nextCursor: string | null } }>(path, {
        cache: 'no-store',
        fallbackError: 'Não foi possível carregar o placar.',
      });
      if (request !== rankingRequest.current) return;
      const scores = data.sessions?.scores ?? [];
      setSessionPage(previous => ({
        uid,
        scores: [...(cursor && previous?.uid === uid ? previous.scores : []), ...scores]
          .sort((a, b) => b.startedAt - a.startedAt),
        nextCursor: data.sessions?.nextCursor ?? null,
      }));
      if (!cursor) setRanking(data.ranking);
    } catch (e) {
      if (request !== rankingRequest.current) return;
      setSessionPage(undefined);
      setRankingError(e instanceof Error ? e.message : 'Não foi possível carregar o placar.');
    } finally {
      if (request === rankingRequest.current) setRankingLoading(false);
    }
  }, [api, firebaseUser?.uid]);

  const start = useCallback(async () => {
    setBusy(true);
    setError(null);
    setGrade(null);
    try {
      const data = await api<Started>('/api/treinamento/quiz/attempts', {
        method: 'POST',
        fallbackError: 'Não foi possível montar o quiz.',
      });
      setQuiz(data);
      setView('play');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível montar o quiz.');
    } finally {
      setBusy(false);
    }
  }, [api]);

  const finish = useCallback(
    async (answers: Record<string, string>) => {
      if (!quiz || sendingRef.current) return;
      sendingRef.current = true;
      setBusy(true);
      setError(null);
      try {
        const result = await api<Grade>(`/api/treinamento/quiz/attempts/${quiz.attemptId}/submit`, {
          method: 'POST',
          json: { answers },
          fallbackError: 'Não foi possível corrigir o quiz.',
        });
        setGrade(result);
        setView('result');
        void loadRanking();
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Não foi possível corrigir o quiz.');
      } finally {
        sendingRef.current = false;
        setBusy(false);
      }
    },
    [api, quiz, loadRanking],
  );

  const navigate = useCallback(
    (next: View) => {
      setError(null);
      if (next === 'ranking') void loadRanking();
      else {
        rankingRequest.current++;
        setSessionPage(undefined);
      }
      setView(next);
    },
    [loadRanking],
  );

  if (authLoading) {
    return (
      <Stage>
        <p role="status" className="m-auto text-[14px] text-ds-on-dark-2">Carregando…</p>
      </Stage>
    );
  }

  if (!firebaseUser) {
    return (
      <Stage>
        <div className="m-auto max-w-[420px] rounded-ds-modal bg-ds-warm p-7 text-center text-ds-ink">
          <h1 style={GAME_FONT} className="text-[30px] font-extrabold leading-none">Entre para jogar</h1>
          <p className="mt-3 text-[14px] text-ds-ink-muted">O quiz registra sua nota no placar, por isso precisa do seu login do Coala One.</p>
          <Button asChild className="mt-6 h-12 w-full rounded-ds-btn-lg font-extrabold">
            <Link href="/login">Entrar no Coala One</Link>
          </Button>
        </div>
      </Stage>
    );
  }

  if (view === 'arena') return <Stage arena><ArenaGame key={firebaseUser.uid} uid={firebaseUser.uid} initialGame={arenaInitial} close={() => { setSavedSession(null); navigate('home'); }} /></Stage>;

  return (
    <Stage>
      <TopBar view={view} onNavigate={navigate} />
      {error && <Notice tone="danger">{error}</Notice>}
      {view === 'home' && <Home activeSession={activeSession}
        cancelSession={activeSession && <CancelArenaButton game={activeSession} uid={firebaseUser.uid} onCancelled={() => {
          setSavedSession(null);
          setArenaInitial(null);
        }} />}
        onResume={() => { setArenaInitial(activeSession); navigate('arena'); }}
        onArena={() => { setArenaInitial(null); navigate('arena'); }} onStart={start} starting={busy} />}
      {view === 'play' && quiz && <Play key={quiz.attemptId} questions={quiz.questions} onFinish={finish} submitting={busy} />}
      {view === 'result' && grade && quiz && (
        <Result grade={grade} questions={quiz.questions} onAgain={start} onRanking={() => navigate('ranking')} />
      )}
      {view === 'ranking' && <Ranking sessions={history?.scores ?? []} loadMore={history?.nextCursor ? () => void loadRanking(history.nextCursor!) : undefined} entries={ranking} loading={rankingLoading} error={rankingError} />}
    </Stage>
  );
}
