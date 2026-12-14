/** Replay viewer: re-simulates a round from seed + inputs with the shared sim, and scrubs through it. */
import { replayRound, snapshot, TICK_HZ } from '../sim';
import type { Snapshot } from '../sim';
import { SEAT_COLORS, SEAT_GLYPHS, ReplayRecordError, prepareReplayRecord, type MatchRecord } from '../shared/protocol';
import { replayApi } from './urls';
import * as snd from './audio';
import { bounceDelta, playBounces } from './bounce';
import { DrawView, drawArena, newFx, resizeCanvas } from './render';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('arena'), ctx = canvas.getContext('2d')!;
const scrub = $<HTMLInputElement>('scrub'), roundSel = $<HTMLSelectElement>('rv-round');
let rec: MatchRecord | null = null;
let frames: Snapshot[] = [];
let pos = 0, playing = false, speed = 1, last = 0;
const fx = newFx();
let lastDrawn = -1;

export function simulate(r: MatchRecord, idx: number): Snapshot[] {
  const log = r.rounds[idx];
  const out: Snapshot[] = [];
  replayRound(log, (s) => out.push(snapshot(s)));
  return out;
}

function load(raw: MatchRecord): void {
  const r = prepareReplayRecord(raw); // throws a user-facing Error for unreplayable records
  rec = r;
  $('rv-title').textContent = `${r.code} · ${r.level}`;
  roundSel.replaceChildren(...r.rounds.map((l, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = `${i + 1} · ${l.result}`; return o; }));
  pick(0);
}
function pick(i: number): void {
  if (!rec || !rec.rounds[i]) return;
  frames = simulate(rec, i);
  scrub.max = String(frames.length - 1); scrub.value = '0'; pos = 0; lastDrawn = -1; playing = false; $('rv-play').textContent = '▶';
  renderChat();
}
function renderChat(): void {
  const log = $('chat-log'); log.replaceChildren();
  if (!rec) return;
  const tick = Math.floor(pos);
  const ri = Number(roundSel.value) + 1;
  for (const m of rec.chat) {
    if (!m || typeof m.text !== 'string') continue; // tolerate malformed saved entries
    if (m.round > ri || (m.round === ri && m.tick > tick)) continue;
    const row = document.createElement('div'); row.className = m.system || m.seat < 0 ? 'm sys' : 'm';
    if (!m.system && m.seat >= 0) { const w = document.createElement('span'); w.className = 'who'; w.textContent = `${SEAT_GLYPHS[m.seat]} ${m.name} `; w.style.color = SEAT_COLORS[m.seat]; row.append(w); }
    row.append(document.createTextNode(m.text)); log.append(row);
  }
  log.scrollTop = log.scrollHeight;
}
roundSel.onchange = () => pick(Number(roundSel.value));
$('rv-speed').onchange = () => { speed = Number(($('rv-speed') as HTMLSelectElement).value); };
$('rv-play').onclick = () => { if (pos >= frames.length - 1) { pos = 0; renderChat(); } playing = !playing; $('rv-play').textContent = playing ? '⏸' : '▶'; };
scrub.oninput = () => { pos = Number(scrub.value); playing = false; $('rv-play').textContent = '▶'; renderChat(); };
$<HTMLInputElement>('rv-file').onchange = async (e) => {
  const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return;
  try { load(JSON.parse(await f.text()) as MatchRecord); } catch (err) { $('rv-title').textContent = err instanceof ReplayRecordError ? `✗ ${err.message}` : '✗'; }
};

function frame(now: number): void {
  const dt = last ? now - last : 0; last = now;
  if (playing && frames.length) {
    pos = Math.min(frames.length - 1, pos + (dt / 1000) * TICK_HZ * speed);
    scrub.value = String(Math.floor(pos));
    if (pos >= frames.length - 1) { playing = false; $('rv-play').textContent = '▶'; renderChat(); }
  }
  const i = Math.floor(pos);
  const s = frames[i];
  if (s) {
    if (i !== lastDrawn) {
      const prev = frames[i - 1];
      if (prev && Math.hypot(prev.puck.x - s.puck.x, prev.puck.y - s.puck.y) > 1 && i - lastDrawn <= 3) { fx.ghost = { x: prev.puck.x, y: prev.puck.y, t: now }; fx.ripple = { x: s.puck.x, y: s.puck.y, t: now }; }
      // Sound only while playing forward; the counter delta covers frames skipped at high speed or low frame rates.
      if (playing && lastDrawn >= 0 && i > lastDrawn) playBounces(bounceDelta(frames[lastDrawn]?.bounces, s.bounces), snd.sBounce);
      if (i % 10 === 0) renderChat();
      lastDrawn = i;
    }
    const { w, h } = resizeCanvas(canvas);
    const v: DrawView = { snap: s, typing: [false, false, false], level: rec?.level ?? 'standard', now, fx };
    drawArena(ctx, w, h, v);
    const t = Math.ceil(s.clockMs / 1000);
    $('rv-time').textContent = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

const id = new URLSearchParams(location.search).get('id');
if (id) fetch(replayApi(id)).then((r) => r.json()).then((r) => load(r as MatchRecord)).catch((err) => { $('rv-title').textContent = err instanceof ReplayRecordError ? `✗ ${err.message}` : '✗'; });

$('rv-mute').onclick = () => { snd.setMuted(!snd.isMuted()); $('rv-mute').style.opacity = snd.isMuted() ? '.4' : '1'; };
