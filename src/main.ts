import { initWebGPU, createLoop } from 'ygg-engine';
import { Game } from './game.js';
import { Controls } from './input.js';
import { Hud } from './hud.js';
import { createGameRenderer } from './renderer.js';
import { analyzeBuffer, decodeFile, generateDemo, type Track } from './music.js';
import type { ModeId } from './modes.js';
import { AW, AH, CELL, GRID_NX, GRID_NY, MAX_INSTANCES } from './config.js';

const canvas = document.getElementById('canvas') as HTMLCanvasElement;
const DPR = Math.min(window.devicePixelRatio || 1, 1.5);

function resize() {
  const w = Math.max(1, Math.floor(canvas.clientWidth * DPR));
  const h = Math.max(1, Math.floor(canvas.clientHeight * DPR));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
}
resize();

let gpu;
try {
  gpu = await initWebGPU(canvas);
} catch (err) {
  document.getElementById('nogpu')!.classList.add('show');
  throw err;
}
gpu.device.lost.then(info => console.error('[gw] device lost:', info.reason, info.message));
gpu.device.addEventListener('uncapturederror', e => console.error('[gw] gpu error:', (e as GPUUncapturedErrorEvent).error.message));

const hud = new Hud();
const game = new Game({
  message: (t, s) => hud.message(t, s),
  gameOver: (title, score, best, isBest) => hud.gameOver(title, score, best, isBest),
});
const controls = new Controls(canvas);
const renderer = createGameRenderer(gpu, MAX_INSTANCES, { nx: GRID_NX, ny: GRID_NY, cell: CELL, aw: AW, ah: AH });

// ─── Tracks (Waveform mode) ─────────────────────────────────

let demoTrack: Track | null = null;
let userTrack: Track | null = null;
let busy = false;

async function getDemo(): Promise<Track> {
  if (demoTrack) return demoTrack;
  hud.loading('SYNTHESISING DEMO TRACK', 0.05);
  const buf = await generateDemo();
  demoTrack = await analyzeBuffer(buf, 'demo · procedural 128 bpm', f => hud.loading('ANALYSING SPECTRUM', f));
  return demoTrack;
}

async function loadFile(file: File) {
  if (busy) return;
  busy = true;
  game.sfx.unlock();
  const ctx = game.sfx.context;
  try {
    if (!ctx) throw new Error('audio unavailable');
    hud.loading(`DECODING ${file.name.toUpperCase()}`, 0.02);
    const buf = await decodeFile(ctx, file);
    userTrack = await analyzeBuffer(buf, file.name.replace(/\.[^.]+$/, ''), f => hud.loading('ANALYSING SPECTRUM', f));
    hud.setTrack(userTrack.name);
    hud.selectMode('waveform');
    hud.message('TRACK LOADED', `${userTrack.onsets.length} onsets · ${Math.round(userTrack.duration)}s`);
  } catch (err) {
    console.error(err);
    hud.message('COULD NOT DECODE', file.name);
  } finally {
    hud.loading(null);
    busy = false;
  }
}

async function start(mode: ModeId) {
  if (busy) return;
  game.sfx.unlock();
  if (mode !== 'waveform') { game.begin(mode); return; }
  busy = true;
  try {
    game.begin('waveform', userTrack ?? await getDemo());
  } catch (err) {
    console.error(err);
    hud.message('TRACK FAILED', String(err));
  } finally {
    hud.loading(null);
    busy = false;
  }
}

hud.onPick = mode => void start(mode);

const fileInput = document.getElementById('file') as HTMLInputElement;
document.getElementById('load-track')!.addEventListener('click', e => { e.stopPropagation(); fileInput.click(); });
fileInput.addEventListener('change', () => { const f = fileInput.files?.[0]; if (f) void loadFile(f); fileInput.value = ''; });
window.addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('dragging'); });
window.addEventListener('dragleave', () => document.body.classList.remove('dragging'));
window.addEventListener('drop', e => {
  e.preventDefault();
  document.body.classList.remove('dragging');
  const f = e.dataTransfer?.files?.[0];
  if (f && game.state === 'title') void loadFile(f);
});

// ─── Loop ───────────────────────────────────────────────────

function screenToWorld(sx: number, sy: number): [number, number] {
  const r = canvas.getBoundingClientRect();
  const nx = ((sx - r.left) / r.width) * 2 - 1;
  const ny = 1 - ((sy - r.top) / r.height) * 2;
  return [game.renderCam[0] + nx * game.viewHalf[0], game.renderCam[1] + ny * game.viewHalf[1]];
}

const loop = createLoop();
loop.tick.add((dt, elapsed) => {
  resize();
  game.setViewport(canvas.width / canvas.height);
  const input = controls.poll(screenToWorld, game.player);
  if (input.mute) game.sfx.muted = !game.sfx.muted;

  if (game.state === 'title') {
    if (input.menuDir) hud.move(input.menuDir);
    if (input.start && !busy) void start(hud.selectedMode);
  } else if (game.state === 'over') {
    if (input.back) game.toMenu();
    else if (input.start) void start(game.mode);
  } else if (game.paused) {
    if (input.quit) game.toMenu();
    else if (input.pause || input.start) game.setPaused(false);
  } else if (input.pause || input.blur) {
    game.setPaused(true);
  }
  if (game.paused || game.state !== 'play') input.bomb = false;

  game.update(dt, input);
  hud.update(dt, game.hudInfo());
  renderer.render({
    cam: game.renderCam, viewHalf: game.viewHalf, time: elapsed,
    heat: game.heat, beat: game.beat, flash: game.flash, chroma: game.chroma,
    instances: game.instances, instanceCount: game.instanceCount, gridDisp: game.grid.disp,
  });
});
loop.start();

// Debug handles for the console / headless checks.
Object.assign(window, { __gw: game, __gwr: renderer });
