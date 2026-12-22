/** Tiny WebAudio sound kit. Everything is synthesised; no assets. */
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let muted = false;
let hold: { o: OscillatorNode; g: GainNode } | null = null;
let whir: { o: OscillatorNode; g: GainNode } | null = null;

function ac(): AudioContext | null {
  if (muted) return null;
  if (!ctx) {
    const C = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!C) return null;
    ctx = new C(); master = ctx.createGain(); master.gain.value = 0.25; master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}
function blip(freq: number, dur: number, type: OscillatorType = 'square', vol = 0.3, slide = 0): void {
  const c = ac(); if (!c || !master) return;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, c.currentTime);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), c.currentTime + dur);
  g.gain.setValueAtTime(vol, c.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur);
  o.connect(g); g.connect(master); o.start(); o.stop(c.currentTime + dur + 0.02);
}
export const setMuted = (m: boolean): void => { muted = m; if (m) { stopLoops(); } };
export const isMuted = (): boolean => muted;
export const sClick = (): void => blip(660, 0.05, 'square', 0.25);
export const sTick = (): void => blip(1200, 0.025, 'square', 0.12);
export const sCreak = (): void => blip(140, 0.28, 'sawtooth', 0.18, -50);
/** Dull double thunk: the rope has no slack left / the bar cannot push. */
export const sBlocked = (): void => { blip(150, 0.07, 'square', 0.2, -40); setTimeout(() => blip(110, 0.09, 'square', 0.2, -30), 55); };
export const sSnap = (): void => { blip(880, 0.4, 'triangle', 0.35, 880); blip(220, 0.5, 'sine', 0.3, -100); };
export const sJump = (): void => blip(300, 0.35, 'sine', 0.15, 500);
/** Short, soft knock when the hard-level puck hits a wall. */
export const sBounce = (): void => blip(210, 0.09, 'triangle', 0.22, -70);
export const sCount = (go: boolean): void => blip(go ? 880 : 440, go ? 0.3 : 0.12, 'sine', 0.3);

function loop(slot: 'hold' | 'whir', on: boolean, freq: number, type: OscillatorType, vol: number): void {
  const c = ac();
  const cur = slot === 'hold' ? hold : whir;
  if (!on || !c || !master) {
    if (cur) { cur.g.gain.setTargetAtTime(0, ctx!.currentTime, 0.03); const o = cur.o; setTimeout(() => { try { o.stop(); } catch { /* already stopped */ } }, 200); if (slot === 'hold') hold = null; else whir = null; }
    return;
  }
  if (!cur) {
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.value = freq; g.gain.value = 0; o.connect(g); g.connect(master); o.start();
    g.gain.setTargetAtTime(vol, c.currentTime, 0.05);
    const n = { o, g }; if (slot === 'hold') hold = n; else whir = n;
  } else cur.o.frequency.setTargetAtTime(freq, c.currentTime, 0.05);
}
/** Rising tone while the puck is held inside the ring (0..1). */
export const sHold = (frac: number): void => loop('hold', frac > 0, 300 + 600 * frac, 'sine', 0.18);
export const sWhir = (on: boolean): void => loop('whir', on, 90, 'sawtooth', 0.06);
export function stopLoops(): void { loop('hold', false, 0, 'sine', 0); loop('whir', false, 0, 'sine', 0); }
