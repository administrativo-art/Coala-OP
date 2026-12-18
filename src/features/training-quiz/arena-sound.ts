'use client';

import { useEffect, useRef, useState } from 'react';

const melodies = {
  enter: [392, 523, 659],
  turn: [440, 587],
  stop: [659, 988, 1319],
  open: [587, 784],
  flip: [330, 494, 660, 988],
  select: [523],
  power: [392, 523, 784, 1047],
  suspense: [196, 208, 196, 233],
  correct: [523, 659, 784, 1047],
  wrong: [330, 247, 196],
  board: [392, 494, 587, 740],
  gold: [392, 523, 659, 784, 1047, 1319],
  win: [523, 659, 784, 1047, 784, 1047, 1319, 1568],
};
type Cue = keyof typeof melodies;
const key = 'coala.quiz.sound';

export function useArenaSound() {
  const stopSuspense = useRef<(() => void) | null>(null);
  const context = useRef<AudioContext | null>(null);
  const [enabled, setEnabled] = useState(() => {
    try { return localStorage.getItem(key) !== 'off'; } catch { return true; }
  });
  useEffect(() => {
    return () => { stopSuspense.current?.(); void context.current?.close(); context.current = null; };
  }, []);

  function unlock(on = enabled) {
    if (!on || typeof AudioContext === 'undefined') return;
    try {
      const audio = context.current ??= new AudioContext();
      if (audio.state === 'suspended') void audio.resume().catch(() => undefined);
    } catch { /* Game controls remain available without Web Audio. */ }
  }

  function play(cue: Cue, output?: GainNode) {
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
      oscillator.connect(volume).connect(output ?? audio.destination);
      oscillator.start(start);
      oscillator.stop(start + duration);
    }
    const interval = cue === 'win' ? 0.125 : cue === 'wrong' ? 0.14 : 0.08;
    melodies[cue].forEach((note, index) => tone(note, index * interval, cue === 'select' ? 0.085 : 0.32));
  }

  function suspense() {
    const audio = context.current;
    if (!audio) return () => {};
    const output = audio.createGain();
    output.connect(audio.destination);
    const pulse = () => {
      if (context.current === audio) play('suspense', output);
    };
    pulse();
    const timer = window.setInterval(pulse, 600);
    const stop = () => {
      if (stopSuspense.current !== stop) return;
      stopSuspense.current = null;
      window.clearInterval(timer);
      output.disconnect();
    };
    stopSuspense.current = stop;
    return stop;
  }

  function spin(times: readonly number[]) {
    const audio = context.current;
    if (!audio || audio.state === 'closed') return;
    const now = audio.currentTime;
    const noise = audio.createBuffer(1, Math.ceil(audio.sampleRate * 0.022), audio.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    times.forEach((offset, index) => {
      const start = now + offset;
      const click = audio.createBufferSource();
      const filter = audio.createBiquadFilter();
      const volume = audio.createGain();
      click.buffer = noise;
      filter.type = 'bandpass';
      filter.frequency.value = 1600 + index % 3 * 180;
      filter.Q.value = 1.2;
      volume.gain.setValueAtTime(0.38, start);
      volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.022);
      click.connect(filter).connect(volume).connect(audio.destination);
      click.start(start);
      click.stop(start + 0.022);
      const knock = audio.createOscillator();
      const body = audio.createGain();
      knock.type = 'triangle';
      knock.frequency.setValueAtTime(560, start);
      knock.frequency.exponentialRampToValueAtTime(110, start + 0.025);
      body.gain.setValueAtTime(0.085, start);
      body.gain.exponentialRampToValueAtTime(0.0001, start + 0.03);
      knock.connect(body).connect(audio.destination);
      knock.start(start);
      knock.stop(start + 0.03);
    });
  }

  function toggle() {
    if (enabled) {
      stopSuspense.current?.();
      void context.current?.close();
      context.current = null;
    } else {
      unlock(true);
      play('select');
    }
    setEnabled(!enabled);
    try { localStorage.setItem(key, enabled ? 'off' : 'on'); } catch { /* Preference lasts until reload. */ }
  }
  return { enabled, toggle, unlock, play, suspense, spin };
}
