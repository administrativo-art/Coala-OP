'use client';

import { useEffect, useRef, useState } from 'react';

// The reel and the audio share each crossing time, including the last slow clicks.
export const reelTimes = Array.from({ length: 25 }, (_, i) => 3 * (1 - Math.sqrt(1 - i / 24)));
const melodies = {
  enter: [392, 523, 659],
  turn: [440, 587],
  stop: [659, 988, 1319],
  open: [587, 784],
  flip: [330, 494, 660, 988],
  select: [523],
  power: [392, 523, 784, 1047],
  correct: [523, 659, 784, 1047],
  wrong: [330, 247, 196],
  board: [392, 494, 587, 740],
  gold: [392, 523, 659, 784, 1047, 1319],
  win: [523, 659, 784, 1047, 784, 1047, 1319, 1568],
};
type Cue = keyof typeof melodies | 'spin';
const key = 'coala.quiz.sound';

export function useArenaSound() {
  const context = useRef<AudioContext | null>(null);
  const [enabled, setEnabled] = useState(() => {
    try { return localStorage.getItem(key) !== 'off'; } catch { return true; }
  });
  useEffect(() => {
    return () => { void context.current?.close(); context.current = null; };
  }, []);

  function unlock(on = enabled) {
    if (!on || typeof AudioContext === 'undefined') return;
    try {
      const audio = context.current ??= new AudioContext();
      if (audio.state === 'suspended') void audio.resume().catch(() => undefined);
    } catch { /* Game controls remain available without Web Audio. */ }
  }

  function play(cue: Cue) {
    const audio = context.current;
    if (!audio || audio.state === 'closed') return;
    const now = audio.currentTime;
    function tone(frequency: number, offset: number, duration: number, click = false) {
      if (!audio) return;
      const oscillator = audio.createOscillator();
      const volume = audio.createGain();
      const start = now + offset;
      oscillator.type = click || cue === 'wrong' ? 'triangle' : 'sine';
      oscillator.frequency.setValueAtTime(frequency, start);
      if (click) oscillator.frequency.exponentialRampToValueAtTime(210, start + duration);
      volume.gain.setValueAtTime(0.0001, start);
      volume.gain.exponentialRampToValueAtTime(click ? 0.07 : 0.095, start + 0.004);
      volume.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      oscillator.connect(volume).connect(audio.destination);
      oscillator.start(start);
      oscillator.stop(start + duration);
    }
    if (cue === 'spin') {
      reelTimes.forEach((time, index) => tone(index % 3 === 0 ? 1160 : 850, time, 0.047, true));
    } else {
      const interval = cue === 'win' ? 0.125 : cue === 'wrong' ? 0.14 : 0.08;
      melodies[cue].forEach((note, index) => tone(note, index * interval, cue === 'select' ? 0.085 : 0.32));
    }
  }

  function toggle() {
    if (enabled) {
      void context.current?.close();
      context.current = null;
    } else {
      unlock(true);
      play('select');
    }
    setEnabled(!enabled);
    try { localStorage.setItem(key, enabled ? 'off' : 'on'); } catch { /* Preference lasts until reload. */ }
  }
  return { enabled, toggle, unlock, play };
}
