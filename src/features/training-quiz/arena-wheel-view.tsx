'use client';

import Image from 'next/image';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { challengeFormats, formats, type Arena } from './arena';
import type { useArenaSound } from './arena-sound';
import { wheelLanding, wheelSpin, WHEEL_DURATION_MS, WHEEL_EXIT_MS, WHEEL_REVEAL_MS, WHEEL_SPEED } from './arena-wheel';

const colors = ['var(--ds-accent-soft)', 'var(--ds-caution-tile)', 'var(--ds-modal-accent-soft)', 'var(--ds-ok-bg)'];

export function Wheel({ game, result, active, sound, start, finish }: {
  game: Arena;
  result: Arena | null;
  active: boolean;
  sound: ReturnType<typeof useArenaSound>;
  start: () => void;
  finish: (result: Arena) => void;
}) {
  const disk = useRef<HTMLDivElement>(null);
  const pointer = useRef<HTMLSpanElement>(null);
  const [stopped, setStopped] = useState(false);
  const callbacks = useRef({ finish, sound, result });
  useEffect(() => { callbacks.current = { finish, sound, result }; });
  const spin = useMemo(() => {
    const player = game.players[game.seat];
    const labels = challengeFormats.map(format => formats[format].title);
    if (!player.card && !player.used && game.round >= 2 && game.round <= 4) labels.push('Carta surpresa');
    return wheelSpin(labels, labels[0]);
  }, [game]);

  useEffect(() => {
    if (disk.current) disk.current.style.transform = `rotate(${spin.start}deg)`;
    if (!active) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const began = performance.now();
    let frame = 0;
    let open = 0;
    let angle = spin.start;
    let landing: { from: number; at: number; end: number; duration: number } | null = null;
    const tick = (now: number) => {
      const elapsed = now - began;
      const resolved = callbacks.current.result;
      if (resolved && !landing) {
        const winner = resolved.phase === 'cards' ? 'Carta surpresa' : formats[resolved.question!.format].title;
        const selected = spin.sectors.indexOf(winner);
        landing = { from: angle, at: elapsed, ...wheelLanding(angle, selected, spin.slice, elapsed) };
      }
      const previous = angle;
      let done = false;
      if (landing) {
        const progress = Math.min(1, (elapsed - landing.at) / landing.duration);
        angle = reduced ? landing.end : landing.from + (landing.end - landing.from) * (1 - (1 - progress) ** 2);
        done = reduced ? elapsed >= WHEEL_DURATION_MS : progress === 1;
      } else if (!reduced) angle = spin.start + WHEEL_SPEED * elapsed;
      if (disk.current) disk.current.style.transform = `rotate(${angle}deg)`;
      if (!reduced && Math.floor(angle / spin.slice) !== Math.floor(previous / spin.slice)) {
        callbacks.current.sound.spin([0]);
        pointer.current?.animate([
          { transform: 'rotate(0deg)' }, { transform: 'rotate(-24deg)', offset: 0.25 }, { transform: 'rotate(0deg)' },
        ], { duration: 70, easing: 'ease-out' });
      }
      if (done && resolved) {
        setStopped(true);
        callbacks.current.sound.play('stop');
        open = window.setTimeout(() => callbacks.current.finish(resolved), WHEEL_REVEAL_MS + WHEEL_EXIT_MS);
      } else frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => { window.cancelAnimationFrame(frame); window.clearTimeout(open); };
  }, [active, spin]);

  const winner = result ? result.phase === 'cards' ? 'Carta surpresa' : formats[result.question!.format].title : '';
  const selected = stopped ? spin.sectors.indexOf(winner) : -1;
  const gradient = spin.sectors.map((_, i) => {
    const color = i === selected ? 'var(--prize)' : colors[i % colors.length];
    return `${color} ${i * spin.slice}deg ${(i + 1) * spin.slice}deg`;
  }).join(', ');
  return <div className={'arena-wheel ' + (stopped ? 'landed' : '')} style={{
    '--wheel-reveal': WHEEL_REVEAL_MS + 'ms',
    '--wheel-exit': WHEEL_EXIT_MS + 'ms',
  } as CSSProperties}>
    <p role="status" className="arena-wheel-caption">{stopped ? winner : active ? 'Girando a roleta…' : 'Toque na roleta para girar'}</p>
    <button type="button" className="arena-wheel-frame" disabled={active} aria-label="Girar roleta" onClick={start}>
      <span className="arena-wheel-pointer" ref={pointer} aria-hidden />
      <div className="arena-wheel-disk" ref={disk} aria-hidden style={{ background: `conic-gradient(${gradient})` }}>
        {spin.sectors.map((label, i) => {
          const center = (i + 0.5) * spin.slice * Math.PI / 180;
          const boundary = i * spin.slice * Math.PI / 180;
          return <div key={i}>
            <span className="arena-wheel-label" data-selected={i === selected || undefined} style={{ left: `${50 + Math.sin(center) * 33}%`, top: `${50 - Math.cos(center) * 33}%`, transform: `translate(-50%, -50%) rotate(${(i + 0.5) * spin.slice}deg)` }}>{label}</span>
            <i className="arena-wheel-peg" style={{ left: `${50 + Math.sin(boundary) * 48}%`, top: `${50 - Math.cos(boundary) * 48}%` }} />
          </div>;
        })}
      </div>
      <span className="arena-wheel-hub" aria-hidden><Image src="/logosidebar.png" alt="" width={60} height={60} /></span>
    </button>
  </div>;
}
