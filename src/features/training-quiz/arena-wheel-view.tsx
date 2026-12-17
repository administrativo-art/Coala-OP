'use client';

import Image from 'next/image';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formats, type Arena } from './arena';
import type { useArenaSound } from './arena-sound';
import { wheelSpin, WHEEL_DURATION_MS } from './arena-wheel';

const colors = ['var(--ds-accent-soft)', 'var(--ds-caution-tile)', 'var(--ds-modal-accent-soft)', 'var(--ds-ok-bg)'];

export function Wheel({ result, sound, finish }: {
  result: Arena;
  sound: ReturnType<typeof useArenaSound>;
  finish: () => void;
}) {
  const disk = useRef<HTMLDivElement>(null);
  const pointer = useRef<HTMLDivElement>(null);
  const [stopped, setStopped] = useState(false);
  const callbacks = useRef({ finish, sound });
  useEffect(() => { callbacks.current = { finish, sound }; });
  const winner = result.phase === 'cards' ? 'Carta surpresa' : formats[result.question!.format].title;
  const spin = useMemo(() => {
    const player = result.players[result.seat];
    const labels = result.round >= 5 ? ['Monte o copo'] : player.remaining.map(format => formats[format].title);
    if (!player.card && !player.used && result.round >= 2 && result.round <= 4) labels.push('Carta surpresa');
    return wheelSpin(labels, winner);
  }, [result, winner]);

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced && disk.current) disk.current.style.transform = `rotate(${spin.end}deg)`;
    const animation = reduced ? null : disk.current?.animate([
      { transform: `rotate(${spin.start}deg)` }, { transform: `rotate(${spin.end}deg)` },
    ], { duration: WHEEL_DURATION_MS, easing: 'cubic-bezier(0.333333, 0.666667, 0.666667, 1)', fill: 'forwards' });
    callbacks.current.sound.spin(spin.ticks);
    const impacts = reduced ? [] : spin.ticks.map(time => window.setTimeout(() => {
      pointer.current?.animate([
        { transform: 'rotate(0deg)' }, { transform: 'rotate(-24deg)', offset: 0.25 }, { transform: 'rotate(0deg)' },
      ], { duration: 70, easing: 'ease-out' });
    }, time * 1000));
    const stop = window.setTimeout(() => {
      setStopped(true);
      callbacks.current.sound.play('stop');
    }, WHEEL_DURATION_MS);
    const open = window.setTimeout(() => callbacks.current.finish(), WHEEL_DURATION_MS + 750);
    return () => {
      animation?.cancel();
      impacts.forEach(window.clearTimeout);
      window.clearTimeout(stop);
      window.clearTimeout(open);
    };
  }, [spin]);

  const gradient = spin.sectors.map((_, i) => `${colors[i % colors.length]} ${i * spin.slice}deg ${(i + 1) * spin.slice}deg`).join(', ');
  return <div className={'arena-wheel ' + (stopped ? 'landed' : '')}>
    <div className="arena-wheel-frame" aria-hidden>
      <div className="arena-wheel-pointer" ref={pointer} />
      <div className="arena-wheel-disk" ref={disk} style={{ background: `conic-gradient(${gradient})`, transform: `rotate(${spin.start}deg)` }}>
        {spin.sectors.map((label, i) => {
          const center = (i + 0.5) * spin.slice * Math.PI / 180;
          const boundary = i * spin.slice * Math.PI / 180;
          return <div key={i}>
            <span className="arena-wheel-label" style={{ left: `${50 + Math.sin(center) * 33}%`, top: `${50 - Math.cos(center) * 33}%`, transform: `translate(-50%, -50%) rotate(${(i + 0.5) * spin.slice}deg)` }}>{label}</span>
            <i className="arena-wheel-peg" style={{ left: `${50 + Math.sin(boundary) * 48}%`, top: `${50 - Math.cos(boundary) * 48}%` }} />
          </div>;
        })}
      </div>
      <div className="arena-wheel-hub"><Image src="/logosidebar.png" alt="" width={60} height={60} /></div>
    </div>
    <p role="status" className="arena-wheel-caption">{stopped ? winner : 'Girando a roleta…'}</p>
  </div>;
}
