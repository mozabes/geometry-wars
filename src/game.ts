import { AW, AH, MAX_BULLETS, MAX_ENEMIES, MAX_INSTANCES, clamp, rand } from './config.js';
import { Grid } from './grid.js';
import { Particles } from './particles.js';
import { Sfx } from './audio.js';
import { INSTANCE_FLOATS } from './renderer.js';
import { MusicPlayer, SPEC_BINS, type Onset, type Track } from './music.js';
import { MODES, type ModeId } from './modes.js';

type V3 = readonly [number, number, number];

// Shape ids, must match the switch in entities.wgsl.
const SH = {
  ring: 0, dot: 1, capsule: 2, ship: 3, drifter: 4, hunter: 5, orbiter: 6,
  lancer: 7, hive: 8, shard: 9, pulsar: 10, wave: 11, marker: 12,
} as const;

// ─── Enemies ─────────────────────────────────────────────────

export type Kind = 'drifter' | 'hunter' | 'orbiter' | 'lancer' | 'hive' | 'mote' | 'pulsar';

interface KindDef { color: V3; r: number; hp: number; score: number; shape: number; size: number; shards: number }

const KINDS: Record<Kind, KindDef> = {
  drifter: { color: [1.0, 0.55, 0.08], r: 0.95, hp: 1, score: 50, shape: SH.drifter, size: 1.0, shards: 1 },
  hunter: { color: [1.0, 0.12, 0.55], r: 0.8, hp: 1, score: 100, shape: SH.hunter, size: 1.05, shards: 1 },
  orbiter: { color: [0.1, 0.8, 1.0], r: 1.0, hp: 2, score: 150, shape: SH.orbiter, size: 1.1, shards: 2 },
  lancer: { color: [1.0, 0.22, 0.12], r: 0.8, hp: 2, score: 200, shape: SH.lancer, size: 0.85, shards: 2 },
  hive: { color: [0.2, 1.0, 0.35], r: 1.9, hp: 16, score: 600, shape: SH.hive, size: 2.0, shards: 5 },
  mote: { color: [0.75, 1.0, 0.2], r: 0.4, hp: 1, score: 25, shape: SH.ring, size: 0.32, shards: 0 },
  pulsar: { color: [0.6, 0.3, 1.0], r: 1.4, hp: 7, score: 350, shape: SH.pulsar, size: 1.45, shards: 3 },
};

interface Enemy {
  kind: Kind; def: KindDef;
  x: number; y: number; vx: number; vy: number;
  angle: number; aux: number; hp: number;
  spawnT: number; spawnMax: number; t: number; state: number; timer: number; dir: number; flash: number;
  dead: boolean;
}

// ─── Weapons ─────────────────────────────────────────────────

export type WeaponId = 'twin' | 'rail' | 'ricochet' | 'seeker' | 'arc';

interface WeaponDef { name: string; blurb: string; color: V3; shape: number; p0: number; duration: number }

const WEAPONS: Record<WeaponId, WeaponDef> = {
  twin: { name: 'TWIN', blurb: '', color: [1.0, 0.75, 0.3], shape: SH.capsule, p0: 0.3, duration: 0 },
  rail: { name: 'RAIL', blurb: 'pierces everything in a line', color: [0.45, 0.75, 1.0], shape: SH.capsule, p0: 0.55, duration: 14 },
  ricochet: { name: 'RICOCHET', blurb: 'rounds bounce off the walls', color: [0.35, 1.0, 0.5], shape: SH.shard, p0: 0.5, duration: 16 },
  seeker: { name: 'SEEKERS', blurb: 'homing micro-missiles', color: [1.0, 0.35, 0.8], shape: SH.hunter, p0: 0.5, duration: 14 },
  arc: { name: 'ARC', blurb: 'lightning that chains between targets', color: [0.65, 0.9, 1.0], shape: SH.pulsar, p0: 0.5, duration: 14 },
};
const DROPPABLE: WeaponId[] = ['rail', 'ricochet', 'seeker', 'arc'];

const enum BK { Normal, Ricochet, Seeker }

interface Bullet {
  x: number; y: number; vx: number; vy: number; life: number;
  kind: BK; bounces: number; dmg: number; target: Enemy | null; retarget: number;
}
interface Zap { x0: number; y0: number; x1: number; y1: number; life: number; max: number; w: number; color: V3 }
interface Shard { x: number; y: number; vx: number; vy: number; life: number; a: number }
interface Pickup { x: number; y: number; id: WeaponId; life: number; a: number }
interface Gate { x: number; y: number; a: number; vx: number; vy: number; spin: number; len: number; spawnT: number; dead: boolean }
interface Wave { x: number; y: number; r: number; speed: number; maxR: number; kind: 'pulse' | 'bomb' | 'blast' | 'beat'; color: V3; hit: boolean }

export interface Input {
  moveX: number; moveY: number;
  aimX: number; aimY: number;  // unit vector or 0
  firing: boolean;
  bomb: boolean;               // edge-triggered
}

export type GameState = 'title' | 'play' | 'respawn' | 'over';

export interface GameEvents {
  message(text: string, sub?: string): void;
  gameOver(title: string, score: number, best: number, isBest: boolean): void;
}

export interface HudInfo {
  score: number; mult: number; lives: number; bombs: number; best: number;
  state: GameState; paused: boolean; mode: ModeId; modeName: string;
  timer: string; progress: number; livesInfinite: boolean; showBombs: boolean;
  weapon: string | null; weaponFrac: number; weaponColor: string;
}

const PLAYER_COLOR: V3 = [0.85, 0.95, 1.0];
const SHARD_COLOR: V3 = [0.35, 1.0, 0.8];
const GATE_COLOR: V3 = [1.0, 0.85, 0.45];
const GATE_END: V3 = [1.0, 0.3, 0.12];
const EXTRA_LIFE_EVERY = 75_000;
const BLITZ_SECONDS = 180;
const ONSET_LEAD = 0.9;
const BEAT_COLORS: V3[] = [[1.0, 0.2, 0.6], [0.3, 0.6, 1.0], [0.6, 0.3, 1.0], [0.2, 1.0, 0.8]];

const segCross = (p0x: number, p0y: number, p1x: number, p1y: number, ax: number, ay: number, bx: number, by: number) => {
  const rx = p1x - p0x, ry = p1y - p0y, sx = bx - ax, sy = by - ay;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return -1;
  const qx = ax - p0x, qy = ay - p0y;
  const t = (qx * sy - qy * sx) / den;
  const u = (qx * ry - qy * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? u : -1;
};

export class Game {
  readonly grid = new Grid();
  readonly particles = new Particles();
  readonly sfx = new Sfx();
  readonly music = new MusicPlayer(() => this.sfx.context);
  readonly instances = new Float32Array(MAX_INSTANCES * INSTANCE_FLOATS);
  instanceCount = 0;

  mode: ModeId = 'survival';
  track: Track | null = null;
  state: GameState = 'title';
  paused = false;
  score = 0;
  best = 0;
  mult = 1;
  lives = 3;
  bombs = 3;
  playTime = 0;
  realTime = 0;

  cam: [number, number] = [0, 0];
  readonly renderCam: [number, number] = [0, 0];
  viewHalf: [number, number] = [40, 24];
  shake = 0;
  flash = 0;
  chroma = 0;
  beat = 0;
  loudNow = 0;

  player = { x: 0, y: 0, vx: 0, vy: 0, kx: 0, ky: 0, px: 0, py: 0, angle: Math.PI / 2, invuln: 0 };
  weapon: WeaponId = 'twin';
  weaponT = 0;

  private enemies: Enemy[] = [];
  private bullets: Bullet[] = [];
  private zaps: Zap[] = [];
  private shards: Shard[] = [];
  private pickups: Pickup[] = [];
  private gates: Gate[] = [];
  private waves: Wave[] = [];

  private fireCd = 0;
  private spawnTimer = 2;
  private surgeTimer = 30;
  private surgeCount = 0;
  private respawnT = 0;
  private slowT = 0;
  private nextExtra = EXTRA_LIFE_EVERY;
  private titleT = 0;
  private pickupTimer = 15;
  private gateTimer = 0;
  private timeLeft = BLITZ_SECONDS;
  private onsetIdx = 0;
  private beatIdx = 0;
  private spawnBudget = 0;
  private sectionCd = 0;
  private lastLoud = 0;
  private bassCount = 0;
  private highCd = 0;
  private songTime = 0;
  private specFrame = 0;

  constructor(private events: GameEvents) {}

  // ─── Lifecycle ─────────────────────────────────────────────

  private bestKey() {
    return this.mode === 'waveform' ? `ygg-gw-best-waveform-${this.track?.name ?? ''}` : `ygg-gw-best-${this.mode}`;
  }

  begin(mode: ModeId, track: Track | null = null) {
    this.mode = mode;
    this.track = track;
    try { this.best = Number(localStorage.getItem(this.bestKey())) || 0; } catch { this.best = 0; }
    this.state = 'play';
    this.paused = false;
    this.score = 0; this.mult = 1;
    this.lives = mode === 'unarmed' ? 0 : 3;
    this.bombs = mode === 'unarmed' ? 0 : mode === 'blitz' ? 2 : 3;
    this.playTime = 0; this.spawnTimer = 1.2; this.surgeTimer = 30; this.surgeCount = 0;
    this.nextExtra = EXTRA_LIFE_EVERY;
    this.weapon = 'twin'; this.weaponT = 0;
    this.pickupTimer = mode === 'blitz' ? 6 : 15;
    this.gateTimer = 0.3;
    this.timeLeft = BLITZ_SECONDS;
    this.onsetIdx = 0; this.beatIdx = 0; this.spawnBudget = 4; this.sectionCd = 10; this.lastLoud = 0; this.bassCount = 0;
    this.enemies = []; this.bullets = []; this.zaps = []; this.shards = []; this.pickups = []; this.gates = []; this.waves = [];
    Object.assign(this.player, { x: 0, y: 0, vx: 0, vy: 0, kx: 0, ky: 0, px: 0, py: 0, invuln: 2 });
    this.grid.push(0, 0, 14, 40);
    this.particles.burst(0, 0, 160, 40, PLAYER_COLOR, 1.2, 0.5);
    this.sfx.unlock();
    this.sfx.resume();
    this.sfx.extra();
    this.music.stop();
    if (mode === 'waveform' && track) this.music.play(track);
    const sub = mode === 'unarmed' ? 'no guns · thread the gates'
      : mode === 'blitz' ? 'three minutes · go'
      : mode === 'waveform' ? (track?.name ?? '') : 'survive the lattice';
    this.events.message(MODES.find(m => m.id === mode)!.name, sub);
  }

  toMenu() {
    this.music.stop();
    this.sfx.resume();
    this.state = 'title';
    this.paused = false;
    this.enemies = []; this.bullets = []; this.zaps = []; this.shards = []; this.pickups = []; this.gates = []; this.waves = [];
  }

  setPaused(p: boolean) {
    if (this.paused === p) return;
    this.paused = p;
    // Suspending the context freezes the audio clock too, so Waveform stays in sync.
    if (p) this.sfx.suspend(); else this.sfx.resume();
  }

  get heat() { return this.mode === 'waveform' && this.state !== 'title' ? this.loudNow : clamp(this.playTime / 240, 0, 1); }

  hudInfo(): HudInfo {
    const w = WEAPONS[this.weapon];
    let timer = '';
    if (this.mode === 'blitz') {
      const s = Math.max(0, Math.ceil(this.timeLeft));
      timer = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    } else if (this.mode === 'waveform' && this.track) timer = this.track.name;
    const c = w.color.map(v => Math.round(v * 255)).join(',');
    return {
      score: this.score, mult: this.mult, lives: this.lives, bombs: this.bombs, best: this.best,
      state: this.state, paused: this.paused, mode: this.mode,
      modeName: MODES.find(m => m.id === this.mode)!.name,
      timer,
      progress: this.mode === 'waveform' && this.track ? clamp(this.songTime / this.track.duration, 0, 1) : -1,
      livesInfinite: this.mode === 'blitz', showBombs: this.mode !== 'unarmed',
      weapon: this.weapon === 'twin' ? null : w.name,
      weaponFrac: w.duration ? this.weaponT / w.duration : 0,
      weaponColor: `rgb(${c})`,
    };
  }

  private finish(title: string) {
    this.state = 'over';
    this.music.stop();
    const isBest = this.score > this.best;
    if (isBest) {
      this.best = this.score;
      try { localStorage.setItem(this.bestKey(), String(this.best)); } catch { /* ignore */ }
    }
    this.events.gameOver(title, this.score, this.best, isBest);
  }

  // ─── Main update ───────────────────────────────────────────

  update(rawDt: number, input: Input) {
    this.realTime += rawDt;
    if (this.state === 'title' || this.state === 'over') {
      this.attract(rawDt);
      this.commonUpdate(rawDt, rawDt);
      return;
    }
    if (this.paused) return;

    // Slow-motion on death, except when the music is the clock.
    if (this.slowT > 0) this.slowT -= rawDt;
    const dt = rawDt * (this.slowT > 0 && this.mode !== 'waveform' ? 0.3 : 1);

    if (this.state === 'play') {
      this.playTime += dt;
      this.updatePlayer(dt, input);
      if (input.bomb) this.useBomb();
      if (this.mode === 'unarmed') this.unarmedDirector(dt);
      else if (this.mode !== 'waveform') this.survivalDirector(dt);
      if (this.mode !== 'unarmed') this.pickupDirector(dt);
    } else if (this.state === 'respawn') {
      this.respawnT -= rawDt;
      if (this.respawnT <= 0) this.respawnPlayer();
    }
    if (this.mode === 'waveform') this.songTick(dt);
    // songTick / finish can end the run mid-frame, so re-read state without narrowing.
    const ended = () => (this.state as GameState) === 'over';
    if (this.mode === 'blitz' && !ended()) {
      this.timeLeft -= dt;
      if (this.timeLeft <= 0) this.finish('TIME');
    }
    if (ended()) { this.commonUpdate(dt, rawDt); return; }

    this.updateEnemies(dt);
    this.updateGates(dt);
    this.updateBullets(dt);
    this.updateZaps(dt);
    this.updateShards(dt);
    this.updatePickups(dt);
    this.updateWaves(dt);
    this.commonUpdate(dt, rawDt);
  }

  private commonUpdate(dt: number, rawDt: number) {
    this.particles.update(dt);
    this.grid.step(Math.min(dt, 1 / 30));
    this.shake = Math.max(0, this.shake - rawDt * 1.8);
    this.flash = Math.max(0, this.flash - rawDt * 2.5);
    this.chroma = Math.max(0.0025, this.chroma - rawDt * 0.05);
    this.beat = Math.max(0, this.beat - rawDt * 3.5);
    this.updateCamera(rawDt);
    this.buildInstances();
  }

  private attract(dt: number) {
    this.titleT -= dt;
    if (this.titleT <= 0) {
      this.titleT = rand(0.4, 1.1);
      const x = rand(-AW + 6, AW - 6), y = rand(-AH + 6, AH - 6);
      const kinds = Object.keys(KINDS) as Kind[];
      const col = KINDS[kinds[(Math.random() * kinds.length) | 0]].color;
      this.particles.burst(x, y, 90, 30, col, 1.1);
      this.grid.push(x, y, 8, 30);
    }
  }

  // ─── Player ────────────────────────────────────────────────

  private updatePlayer(dt: number, input: Input) {
    const p = this.player;
    p.px = p.x; p.py = p.y;
    const ml = Math.hypot(input.moveX, input.moveY);
    const mx = ml > 1 ? input.moveX / ml : input.moveX;
    const my = ml > 1 ? input.moveY / ml : input.moveY;
    const speed = this.mode === 'unarmed' ? 26 : 24;
    const k = 1 - Math.exp(-dt * 14);
    p.vx += (mx * speed - p.vx) * k;
    p.vy += (my * speed - p.vy) * k;
    const kk = Math.exp(-dt * 5);
    p.kx *= kk; p.ky *= kk;
    p.x = clamp(p.x + (p.vx + p.kx) * dt, -AW + 0.8, AW - 0.8);
    p.y = clamp(p.y + (p.vy + p.ky) * dt, -AH + 0.8, AH - 0.8);
    if (p.invuln > 0) p.invuln -= dt;

    const sp = Math.hypot(p.vx, p.vy);
    if (sp > 2) {
      const target = Math.atan2(p.vy, p.vx);
      let d = target - p.angle;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      p.angle += d * Math.min(1, dt * 16);
      const bx = Math.cos(p.angle), by = Math.sin(p.angle);
      for (let s = -1; s <= 1; s += 2) {
        const ox = p.x - bx * 0.6 - by * 0.35 * s, oy = p.y - by * 0.6 + bx * 0.35 * s;
        this.particles.spawn(ox, oy, -bx * 14 + rand(-3, 3) + p.vx * 0.3, -by * 14 + rand(-3, 3) + p.vy * 0.3,
          rand(0.15, 0.35), 1.0, rand(0.35, 0.6), 0.15, 0.06, 4);
      }
      this.grid.push(p.x, p.y, 2.5, sp * 0.06);
    }

    if (this.weapon !== 'twin') {
      this.weaponT -= dt;
      if (this.weaponT <= 0) { this.weapon = 'twin'; this.sfx.hit(); }
    }

    this.fireCd -= dt;
    if (this.mode !== 'unarmed' && input.firing && (input.aimX !== 0 || input.aimY !== 0) && this.fireCd <= 0) {
      this.fire(Math.atan2(input.aimY, input.aimX));
    }
  }

  private fire(a: number) {
    const p = this.player;
    const ca = Math.cos(a), sa = Math.sin(a);
    switch (this.weapon) {
      case 'rail':
        this.fireCd = 0.28;
        this.fireRail(p.x + ca * 0.8, p.y + sa * 0.8, ca, sa);
        return;
      case 'arc':
        this.fireCd = 0.1;
        this.fireArc(ca, sa);
        return;
      case 'ricochet':
        this.fireCd = 0.085;
        for (const off of [-0.06, 0.06]) this.addBullet(a + off, 64, BK.Ricochet, 3, 1);
        this.sfx.shoot();
        return;
      case 'seeker':
        this.fireCd = 0.15;
        for (const s of [-1, 1]) this.addBullet(a + s * 1.3, 24, BK.Seeker, 0, 2);
        this.sfx.missile();
        return;
    }
    // Twin: widens with the multiplier, or with the music's loudness in Waveform.
    let pattern: number[];
    if (this.mode === 'waveform') {
      const e = this.loudNow;
      pattern = e > 0.72 ? [-0.14, -0.07, 0, 0.07, 0.14] : e > 0.42 ? [-0.08, 0, 0.08] : [-0.035, 0.035];
      this.fireCd = 0.12 - e * 0.065;
    } else {
      pattern = this.mult >= 40 ? [-0.14, -0.07, 0, 0.07, 0.14] : this.mult >= 15 ? [-0.08, 0, 0.08] : [-0.035, 0.035];
      this.fireCd = 0.075;
    }
    for (const off of pattern) {
      const side = pattern.length === 2 ? Math.sign(off) * 0.25 : 0;
      this.addBullet(a + off + rand(-0.012, 0.012), 72, BK.Normal, 0, 1, side, a);
    }
    this.sfx.shoot();
  }

  private addBullet(ang: number, speed: number, kind: BK, bounces: number, dmg: number, side = 0, base = ang) {
    if (this.bullets.length >= MAX_BULLETS) return;
    const p = this.player;
    const bc = Math.cos(base), bs = Math.sin(base);
    this.bullets.push({
      x: p.x + bc * 0.9 - bs * side, y: p.y + bs * 0.9 + bc * side,
      vx: Math.cos(ang) * speed + p.vx * 0.2, vy: Math.sin(ang) * speed + p.vy * 0.2,
      life: kind === BK.Seeker ? 2.6 : kind === BK.Ricochet ? 2.2 : 1.4,
      kind, bounces, dmg, target: null, retarget: 0,
    });
  }

  private fireRail(x: number, y: number, dx: number, dy: number) {
    const tx = dx > 1e-6 ? (AW - x) / dx : dx < -1e-6 ? (-AW - x) / dx : Infinity;
    const ty = dy > 1e-6 ? (AH - y) / dy : dy < -1e-6 ? (-AH - y) / dy : Infinity;
    const len = Math.min(tx, ty);
    const x1 = x + dx * len, y1 = y + dy * len;
    const col = WEAPONS.rail.color;
    for (const e of this.enemies) {
      if (e.dead || e.spawnT > 0) continue;
      const ex = e.x - x, ey = e.y - y;
      const t = ex * dx + ey * dy;
      if (t < 0 || t > len) continue;
      if (Math.abs(ex * dy - ey * dx) < e.def.r + 0.35) {
        this.particles.burst(e.x, e.y, 10, 18, col, 0.4, 0.5);
        this.damage(e, 4, dx, dy);
      }
    }
    this.zaps.push({ x0: x, y0: y, x1, y1, life: 0.22, max: 0.22, w: 0.24, color: col });
    this.zaps.push({ x0: x, y0: y, x1, y1, life: 0.16, max: 0.16, w: 0.07, color: [1, 1, 1] });
    for (let s = 0; s < len; s += 2.5) this.grid.push(x + dx * s, y + dy * s, 2.2, 7);
    this.particles.burst(x1, y1, 24, 22, col, 0.5, 0.4);
    this.shake = Math.min(1, this.shake + 0.08);
    this.sfx.rail();
  }

  private fireArc(dx: number, dy: number) {
    const p = this.player;
    let best: Enemy | null = null, bestScore = Infinity;
    for (const e of this.enemies) {
      if (e.dead || e.spawnT > 0) continue;
      const ex = e.x - p.x, ey = e.y - p.y, d = Math.hypot(ex, ey) || 1;
      if (d > 18) continue;
      const dot = (ex * dx + ey * dy) / d;
      if (dot < 0.35) continue;
      const score = d * (1.6 - dot);
      if (score < bestScore) { bestScore = score; best = e; }
    }
    const fx = p.x + dx * 0.8, fy = p.y + dy * 0.8;
    if (!best) {
      this.jagged(fx, fy, fx + dx * rand(4, 6), fy + dy * rand(4, 6), 0.6);
      this.sfx.zap();
      return;
    }
    const hit = new Set<Enemy>();
    let ax = fx, ay = fy;
    let cur: Enemy | null = best;
    for (let k = 0; k < 5 && cur; k++) {
      this.jagged(ax, ay, cur.x, cur.y, 1);
      hit.add(cur);
      const ux = cur.x - ax, uy = cur.y - ay, ul = Math.hypot(ux, uy) || 1;
      ax = cur.x; ay = cur.y;
      this.damage(cur, 1, ux / ul, uy / ul);
      let next: Enemy | null = null, nd = 8;
      for (const e of this.enemies) {
        if (e.dead || e.spawnT > 0 || hit.has(e)) continue;
        const d = Math.hypot(e.x - ax, e.y - ay);
        if (d < nd) { nd = d; next = e; }
      }
      cur = next;
    }
    this.sfx.zap();
  }

  private jagged(x0: number, y0: number, x1: number, y1: number, inten: number) {
    const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 1;
    const px = -dy / len, py = dx / len;
    const n = 5;
    let ax = x0, ay = y0;
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const off = i === n ? 0 : rand(-1, 1) * Math.min(1.2, len * 0.14);
      const bx = x0 + dx * t + px * off, by = y0 + dy * t + py * off;
      this.zaps.push({ x0: ax, y0: ay, x1: bx, y1: by, life: 0.09, max: 0.09, w: 0.09 * inten, color: WEAPONS.arc.color });
      ax = bx; ay = by;
    }
  }

  private useBomb() {
    if (this.bombs <= 0 || this.state !== 'play') return;
    this.bombs--;
    const p = this.player;
    this.waves.push({ x: p.x, y: p.y, r: 0, speed: 70, maxR: 110, kind: 'bomb', color: [0.6, 0.8, 1.0], hit: false });
    this.grid.push(p.x, p.y, 20, 90);
    this.particles.burst(p.x, p.y, 400, 70, [0.5, 0.7, 1.0], 1.6, 0.4);
    this.flash = 0.25; this.shake = 0.8; this.chroma = 0.03;
    for (const e of this.enemies) if (e.spawnT > 0) e.dead = true;
    this.sfx.bomb();
  }

  private killPlayer() {
    const p = this.player;
    this.sfx.death();
    this.particles.burst(p.x, p.y, 700, 60, PLAYER_COLOR, 2.4, 0.5);
    this.particles.burst(p.x, p.y, 300, 30, [1.0, 0.4, 0.2], 2.0, 0.1);
    this.grid.push(p.x, p.y, 24, 120);
    this.waves.push({ x: p.x, y: p.y, r: 0, speed: 45, maxR: 90, kind: 'blast', color: [1, 0.6, 0.4], hit: false });
    this.flash = 0.6; this.shake = 1.4; this.chroma = 0.05; this.slowT = 1.0;
    for (const e of this.enemies) if (!e.dead) this.killEnemy(e, false);
    this.bullets = [];
    this.mult = 1;
    this.weapon = 'twin';
    if (this.mode !== 'blitz') this.lives--;
    if (this.lives < 0) {
      this.lives = 0;
      this.finish(this.mode === 'waveform' ? 'OUT OF SYNC' : 'LATTICE BROKEN');
    } else {
      this.state = 'respawn';
      this.respawnT = this.mode === 'blitz' ? 1.4 : 2.2;
    }
  }

  private respawnPlayer() {
    this.state = 'play';
    const p = this.player;
    Object.assign(p, { vx: 0, vy: 0, kx: 0, ky: 0, px: p.x, py: p.y, invuln: 2.5 });
    if (this.mode !== 'unarmed') this.bombs = Math.max(this.bombs, 2);
    this.spawnTimer = 1.5;
    this.grid.push(p.x, p.y, 10, -30);
    this.particles.burst(p.x, p.y, 120, 25, PLAYER_COLOR, 0.8, 0.5);
    this.sfx.extra();
  }

  // ─── Directors ─────────────────────────────────────────────

  private survivalDirector(dt: number) {
    const t = this.playTime + (this.mode === 'blitz' ? 45 : 0);
    const pace = this.mode === 'blitz' ? 0.8 : 1;
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = Math.max(0.45, 2.0 - t * 0.012) * rand(0.7, 1.3) * pace;
      const table: [string, number][] = [['drifter', 1.0]];
      if (t > 8) table.push(['hunter', 1.0]);
      if (t > 25) table.push(['orbiter', 0.6]);
      if (t > 40) table.push(['swarm', 0.3]);
      if (t > 50) table.push(['lancer', 0.55]);
      if (t > 70 && this.count('hive') < 3) table.push(['hive', 0.25]);
      if (t > 95 && this.count('pulsar') < 3) table.push(['pulsar', 0.25]);
      if (this.enemies.length < MAX_ENEMIES) this.spawnGroup(t, table, 1);
    }
    this.surgeTimer -= dt;
    if (this.surgeTimer <= 0) {
      this.surgeTimer = rand(24, 32) * pace;
      this.surge(t);
    }
  }

  private unarmedDirector(dt: number) {
    const t = this.playTime;
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = Math.max(0.4, 1.4 - t * 0.01) * rand(0.7, 1.3);
      const table: [string, number][] = [['drifter', 1.0]];
      if (t > 12) table.push(['hunter', 0.9]);
      if (t > 30) table.push(['swarm', 0.35]);
      if (t > 55) table.push(['orbiter', 0.5]);
      if (t > 80) table.push(['lancer', 0.35]);
      if (this.enemies.length < MAX_ENEMIES) this.spawnGroup(t, table, 1.6);
    }
    this.gateTimer -= dt;
    const maxGates = Math.min(10, 5 + Math.floor(t / 25));
    if (this.gateTimer <= 0 && this.gates.length < maxGates) {
      this.gateTimer = rand(0.6, 1.2);
      const [x, y] = this.spawnPoint(7);
      const a = Math.random() * Math.PI * 2, s = rand(1.5, 3.5);
      this.gates.push({ x, y, a: Math.random() * Math.PI, vx: Math.cos(a) * s, vy: Math.sin(a) * s, spin: rand(-0.7, 0.7), len: 2.6, spawnT: 0.6, dead: false });
    }
  }

  private pickupDirector(dt: number) {
    this.pickupTimer -= dt;
    if (this.pickupTimer > 0) return;
    this.pickupTimer = this.mode === 'blitz' ? rand(8, 12) : rand(20, 28);
    const choices = DROPPABLE.filter(w => w !== this.weapon);
    const [x, y] = this.spawnPoint(8);
    this.pickups.push({ x, y, id: choices[(Math.random() * choices.length) | 0], life: 12, a: 0 });
  }

  /** Waveform: the song's analysed onsets drive spawns, beats and intensity. */
  private songTick(dt: number) {
    const tr = this.track;
    if (!tr) return;
    const st = this.music.time();
    this.songTime = st;
    const fi = clamp(Math.floor(st / tr.hop), 0, tr.frames - 1);
    this.specFrame = fi;
    this.loudNow = st < 0 ? 0 : tr.loud[fi];
    this.spawnBudget = Math.min(14, this.spawnBudget + dt * (1.2 + 7 * this.loudNow));
    this.highCd -= dt;
    this.sectionCd -= dt;

    // Schedule spawns ONSET_LEAD ahead so they materialise on the hit.
    const ons = tr.onsets;
    while (this.onsetIdx < ons.length && ons[this.onsetIdx].t <= st + ONSET_LEAD) {
      const o = ons[this.onsetIdx++];
      if (o.t < st - 0.05 || this.state !== 'play') continue;
      this.onsetSpawn(o, Math.max(0.3, o.t - st));
    }
    while (this.beatIdx < ons.length && ons[this.beatIdx].t <= st) this.onBeat(ons[this.beatIdx++]);

    if (this.loudNow > 0.8 && this.lastLoud <= 0.8 && this.sectionCd <= 0 && this.state === 'play') {
      this.sectionCd = 14;
      const kind: Kind = Math.random() < 0.5 ? 'hive' : 'pulsar';
      const [x, y] = this.spawnPoint(15);
      this.spawnEnemy(kind, x, y);
      this.events.message('DROP');
    }
    this.lastLoud = this.loudNow;
    if (st > tr.duration + 1.0 && this.state !== 'over') this.finish('TRACK COMPLETE');
  }

  private onsetSpawn(o: Onset, lead: number) {
    const L = this.loudNow, s = o.strength;
    const spend = (n: number) => { if (this.spawnBudget < n) return false; this.spawnBudget -= n; return true; };
    switch (o.band) {
      case 0: {
        this.bassCount++;
        if (this.bassCount % 16 === 0 && L > 0.6 && spend(8)) {
          const p = this.player, n = 10;
          for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 2;
            this.spawnEnemy('hunter', clamp(p.x + Math.cos(a) * 17, -AW + 2, AW - 2), clamp(p.y + Math.sin(a) * 17, -AH + 2, AH - 2), lead);
          }
          return;
        }
        const n = 1 + Math.round(s * 2 * (0.4 + L));
        if (!spend(n)) return;
        const [x, y] = this.spawnPoint(13);
        const kind: Kind = this.songTime < 12 ? 'drifter' : 'hunter';
        for (let i = 0; i < n; i++) this.spawnEnemy(kind, x + rand(-2.5, 2.5), y + rand(-2.5, 2.5), lead);
        return;
      }
      case 1: {
        if (!spend(2)) return;
        const [x, y] = this.spawnPoint(12);
        for (let i = 0; i < 2; i++) this.spawnEnemy('drifter', x + rand(-2, 2), y + rand(-2, 2), lead);
        return;
      }
      case 2: {
        if (L < 0.35) return;
        const kind: Kind = Math.random() < 0.6 ? 'orbiter' : 'lancer';
        if (!spend(kind === 'orbiter' ? 2 : 1.5)) return;
        const [x, y] = this.spawnPoint(14);
        this.spawnEnemy(kind, x, y, lead);
        if (kind === 'orbiter') this.spawnEnemy(kind, x + 2, y, lead);
        return;
      }
      case 3: {
        if (this.highCd > 0 || L < 0.25 || !spend(1.5)) return;
        this.highCd = 0.35;
        const [cx, cy] = this.corner();
        for (let i = 0; i < 3; i++) this.spawnEnemy('mote', cx + rand(-1.5, 1.5), cy + rand(-1.5, 1.5), Math.min(lead, 0.5));
        return;
      }
    }
  }

  private onBeat(o: Onset) {
    if (o.band === 0) {
      this.beat = Math.max(this.beat, 0.35 + 0.65 * o.strength);
      if (o.strength < 0.35) return;
      const p = this.player;
      const x = this.state === 'play' ? p.x : this.cam[0], y = this.state === 'play' ? p.y : this.cam[1];
      this.waves.push({ x, y, r: 0, speed: 55, maxR: 55, kind: 'beat', color: BEAT_COLORS[this.bassCount % BEAT_COLORS.length], hit: false });
    } else if (o.band === 3) {
      for (let i = 0; i < 6; i++) {
        const x = rand(-AW, AW), top = Math.random() < 0.5;
        this.particles.spawn(x, top ? AH : -AH, rand(-4, 4), top ? -rand(8, 20) : rand(8, 20), rand(0.3, 0.6), 0.6, 0.9, 1.0, 0.05);
      }
    }
  }

  private count(kind: Kind) { let n = 0; for (const e of this.enemies) if (e.kind === kind) n++; return n; }

  private spawnGroup(t: number, table: [string, number][], sizeMul: number) {
    let total = 0; for (const [, w] of table) total += w;
    let pick = Math.random() * total, choice = table[0][0];
    for (const [k, w] of table) { pick -= w; if (pick <= 0) { choice = k; break; } }

    if (choice === 'swarm') {
      const [cx, cy] = this.corner();
      for (let i = 0; i < 10 + Math.min(14, t / 15); i++) this.spawnEnemy('mote', cx + rand(-2, 2), cy + rand(-2, 2));
      return;
    }
    const kind = choice as Kind;
    const n = kind === 'drifter' ? 2 + Math.floor(t / 30)
      : kind === 'hunter' ? 1 + Math.floor(t / 35)
      : kind === 'orbiter' ? 2 + Math.floor(t / 90)
      : kind === 'lancer' ? 1 + Math.floor(t / 100) : 1;
    const [cx, cy] = this.spawnPoint(14);
    const count = Math.min(Math.round(n * sizeMul), 12);
    for (let i = 0; i < count; i++) this.spawnEnemy(kind, cx + rand(-3, 3), cy + rand(-3, 3));
  }

  private surge(t: number) {
    this.surgeCount++;
    this.sfx.surge();
    const p = this.player;
    const pattern = this.surgeCount % 3;
    if (pattern === 1) {
      const n = Math.min(28, 10 + Math.floor(t / 12));
      const kind: Kind = t > 60 ? 'hunter' : 'drifter';
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        this.spawnEnemy(kind, clamp(p.x + Math.cos(a) * 18, -AW + 2, AW - 2), clamp(p.y + Math.sin(a) * 18, -AH + 2, AH - 2));
      }
      this.events.message('ENCIRCLED');
    } else if (pattern === 2) {
      const per = Math.min(10, 4 + Math.floor(t / 25));
      const kind: Kind = t > 80 ? 'orbiter' : 'hunter';
      for (const [cx, cy] of [[-AW + 3, -AH + 3], [AW - 3, -AH + 3], [-AW + 3, AH - 3], [AW - 3, AH - 3]]) {
        for (let i = 0; i < per; i++) this.spawnEnemy(kind, cx + rand(-2.5, 2.5), cy + rand(-2.5, 2.5));
      }
      this.events.message('FOUR CORNERS');
    } else {
      const n = Math.min(14, 5 + Math.floor(t / 30));
      const kind: Kind = t > 50 ? 'lancer' : 'hunter';
      const side = Math.random() < 0.5 ? -1 : 1;
      for (let i = 0; i < n; i++) this.spawnEnemy(kind, side * (AW - 3), -AH + 4 + (i / Math.max(1, n - 1)) * (AH * 2 - 8));
      this.events.message('PHALANX');
    }
  }

  private corner(): [number, number] {
    const cs: [number, number][] = [[-AW + 3, -AH + 3], [AW - 3, -AH + 3], [-AW + 3, AH - 3], [AW - 3, AH - 3]];
    cs.sort((a, b) => Math.hypot(b[0] - this.player.x, b[1] - this.player.y) - Math.hypot(a[0] - this.player.x, a[1] - this.player.y));
    return cs[(Math.random() * 2) | 0];
  }

  private spawnPoint(minDist: number): [number, number] {
    let best: [number, number] = [0, 0], bestD = -1;
    for (let i = 0; i < 12; i++) {
      const x = rand(-AW + 3, AW - 3), y = rand(-AH + 3, AH - 3);
      const d = Math.hypot(x - this.player.x, y - this.player.y);
      if (d > minDist) return [x, y];
      if (d > bestD) { bestD = d; best = [x, y]; }
    }
    return best;
  }

  private spawnEnemy(kind: Kind, x: number, y: number, spawnT?: number) {
    if (this.enemies.length >= MAX_ENEMIES) return;
    const def = KINDS[kind];
    const st = spawnT ?? (kind === 'mote' ? 0.4 : 0.9);
    this.enemies.push({
      kind, def, x: clamp(x, -AW + def.r, AW - def.r), y: clamp(y, -AH + def.r, AH - def.r),
      vx: 0, vy: 0, angle: Math.random() * Math.PI * 2, aux: 0, hp: def.hp,
      spawnT: st, spawnMax: st, t: 0, state: 0, timer: rand(0.5, 1.5),
      dir: Math.random() < 0.5 ? -1 : 1, flash: 0, dead: false,
    });
    this.sfx.spawn();
  }

  // ─── Enemies ───────────────────────────────────────────────

  private updateEnemies(dt: number) {
    const p = this.player;
    const playerAlive = this.state === 'play';
    const tx = p.x, ty = p.y;

    for (const e of this.enemies) {
      if (e.dead) continue;
      e.flash = Math.max(0, e.flash - dt);
      if (e.spawnT > 0) {
        e.spawnT -= dt;
        if (e.spawnT <= 0) {
          this.grid.push(e.x, e.y, 3, 6);
          if (e.kind === 'drifter') { const a = Math.random() * Math.PI * 2; e.vx = Math.cos(a) * 6; e.vy = Math.sin(a) * 6; }
        }
        continue;
      }
      e.t += dt;
      const dx = tx - e.x, dy = ty - e.y;
      const dist = Math.hypot(dx, dy) || 1;
      const nx = dx / dist, ny = dy / dist;

      switch (e.kind) {
        case 'drifter': {
          const lean = 1.5 + this.heat * 4;
          e.vx += (nx * lean + Math.cos(e.t * 0.7 + e.dir) * 2) * dt;
          e.vy += (ny * lean + Math.sin(e.t * 0.9 + e.dir) * 2) * dt;
          const s = Math.hypot(e.vx, e.vy), max = 7 + this.heat * 3;
          if (s > max) { e.vx *= max / s; e.vy *= max / s; }
          e.angle += dt * 1.2 * e.dir; e.aux -= dt * 3 * e.dir;
          break;
        }
        case 'hunter': {
          const max = 14 + this.heat * 4;
          const k = Math.min(1, dt * 2.4);
          e.vx += (nx * max - e.vx) * k; e.vy += (ny * max - e.vy) * k;
          e.angle = Math.atan2(e.vy, e.vx); e.aux += dt * 5;
          break;
        }
        case 'orbiter': {
          const want = Math.max(3.5, 15 - e.t * 1.1);
          const radial = clamp((dist - want) * 1.4, -10, 10);
          const tang = 13;
          const wx = nx * radial - ny * tang * e.dir, wy = ny * radial + nx * tang * e.dir;
          const k = Math.min(1, dt * 3);
          e.vx += (wx - e.vx) * k; e.vy += (wy - e.vy) * k;
          e.angle += dt * 5 * e.dir;
          break;
        }
        case 'lancer': {
          e.timer -= dt;
          if (e.state === 0) {
            const target = Math.atan2(dy, dx);
            let d = target - e.angle; d = Math.atan2(Math.sin(d), Math.cos(d));
            e.angle += d * Math.min(1, dt * 6);
            e.vx *= Math.exp(-dt * 3); e.vy *= Math.exp(-dt * 3);
            e.aux = clamp(1 - e.timer / 1.3, 0, 1);
            if (e.timer <= 0) {
              e.state = 1; e.timer = 0.65; e.aux = 0;
              e.vx = Math.cos(e.angle) * 46; e.vy = Math.sin(e.angle) * 46;
              this.grid.push(e.x, e.y, 4, -12);
            }
          } else {
            this.particles.spawn(e.x, e.y, -e.vx * 0.1 + rand(-2, 2), -e.vy * 0.1 + rand(-2, 2), 0.35, 1, 0.3, 0.15, 0.06);
            this.grid.drag(e.x, e.y, 2.5, e.vx * 0.04, e.vy * 0.04);
            if (e.timer <= 0) { e.state = 0; e.timer = rand(1.1, 1.6); }
          }
          break;
        }
        case 'hive': {
          const k = Math.min(1, dt * 0.8);
          e.vx += (nx * 2.8 - e.vx) * k; e.vy += (ny * 2.8 - e.vy) * k;
          e.angle += dt * 0.6; e.aux += dt * 3;
          this.grid.push(e.x, e.y, 5, -1.2 * dt * 60);
          e.timer -= dt;
          if (e.timer <= 0) {
            e.timer = 2.6;
            for (let i = 0; i < 4; i++) {
              const a = e.angle + (i / 4) * Math.PI * 2;
              this.spawnEnemy('mote', e.x + Math.cos(a) * 2.2, e.y + Math.sin(a) * 2.2);
            }
          }
          break;
        }
        case 'mote': {
          const max = 17;
          const wob = Math.sin(e.t * 9 + e.dir * 3) * 0.7;
          const wx = (nx - ny * wob) * max, wy = (ny + nx * wob) * max;
          const k = Math.min(1, dt * 3.2);
          e.vx += (wx - e.vx) * k; e.vy += (wy - e.vy) * k;
          break;
        }
        case 'pulsar': {
          e.vx += (Math.cos(e.t * 0.3 + e.dir) * 2 - e.vx) * dt;
          e.vy += (Math.sin(e.t * 0.4) * 2 - e.vy) * dt;
          e.aux += dt * 1.5;
          e.timer -= dt;
          if (e.timer <= 0) {
            e.timer = 3.4;
            this.waves.push({ x: e.x, y: e.y, r: e.def.r, speed: 15, maxR: 17, kind: 'pulse', color: e.def.color, hit: false });
            this.sfx.pulse();
            this.particles.burst(e.x, e.y, 30, 15, e.def.color, 0.6);
          }
          break;
        }
      }

      e.x += e.vx * dt; e.y += e.vy * dt;
      const r = e.def.r;
      if (e.x < -AW + r) { e.x = -AW + r; e.vx = Math.abs(e.vx); }
      else if (e.x > AW - r) { e.x = AW - r; e.vx = -Math.abs(e.vx); }
      if (e.y < -AH + r) { e.y = -AH + r; e.vy = Math.abs(e.vy); }
      else if (e.y > AH - r) { e.y = AH - r; e.vy = -Math.abs(e.vy); }
      if (e.kind === 'lancer' && e.state === 1) e.angle = Math.atan2(e.vy, e.vx);

      if (playerAlive && p.invuln <= 0 && dist < r + 0.5) { this.killPlayer(); break; }
    }

    this.separate();
    this.enemies = this.enemies.filter(e => !e.dead);
  }

  private separate() {
    const es = this.enemies;
    for (let i = 0; i < es.length; i++) {
      const a = es[i];
      if (a.spawnT > 0 || a.dead) continue;
      for (let j = i + 1; j < es.length; j++) {
        const b = es[j];
        if (b.spawnT > 0 || b.dead) continue;
        const dx = b.x - a.x, dy = b.y - a.y;
        const rr = (a.def.r + b.def.r) * 0.9;
        const d2 = dx * dx + dy * dy;
        if (d2 >= rr * rr || d2 < 1e-6) continue;
        const d = Math.sqrt(d2), push = (rr - d) * 0.5 / d;
        const wa = a.kind === 'hive' ? 0.1 : 1, wb = b.kind === 'hive' ? 0.1 : 1;
        a.x -= dx * push * wa; a.y -= dy * push * wa;
        b.x += dx * push * wb; b.y += dy * push * wb;
      }
    }
  }

  private damage(e: Enemy, dmg: number, dx: number, dy: number) {
    if (e.dead) return;
    e.hp -= dmg; e.flash = 0.08;
    const knock = e.kind === 'hive' ? 1.5 : 4;
    e.vx += dx * knock; e.vy += dy * knock;
    if (e.hp <= 0) this.killEnemy(e, true); else this.sfx.hit();
  }

  private killEnemy(e: Enemy, scored: boolean) {
    e.dead = true;
    const d = e.def;
    const big = d.size > 1.4;
    this.particles.burst(e.x, e.y, big ? 220 : e.kind === 'mote' ? 20 : 70, big ? 45 : 32, d.color, big ? 1.5 : 1.0);
    this.grid.push(e.x, e.y, big ? 10 : 5, big ? 55 : 22);
    if (!scored) return;
    this.score += d.score * this.mult;
    for (let i = 0; i < d.shards; i++) {
      const a = Math.random() * Math.PI * 2, s = rand(3, 9);
      this.shards.push({ x: e.x, y: e.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 9, a });
    }
    this.shake = Math.min(1, this.shake + (big ? 0.5 : 0.08));
    if (big) { this.flash = Math.max(this.flash, 0.15); this.chroma = 0.02; }
    this.sfx.explode(big ? 1.8 : e.kind === 'mote' ? 0.4 : 1);
    if (this.mode !== 'blitz' && this.score >= this.nextExtra) {
      this.nextExtra += EXTRA_LIFE_EVERY;
      this.lives++;
      if (this.mode !== 'unarmed') this.bombs++;
      this.sfx.extra();
      this.events.message('EXTRA LIFE', this.mode !== 'unarmed' ? '+1 bomb' : '');
    }
  }

  // ─── Gates (Unarmed) ───────────────────────────────────────

  private gateEnds(g: Gate): [number, number, number, number] {
    const cx = Math.cos(g.a) * g.len, cy = Math.sin(g.a) * g.len;
    return [g.x + cx, g.y + cy, g.x - cx, g.y - cy];
  }

  private updateGates(dt: number) {
    if (this.gates.length === 0) return;
    const p = this.player;
    const alive = this.state === 'play';
    for (const g of this.gates) {
      if (g.dead) continue;
      if (g.spawnT > 0) { g.spawnT -= dt; continue; }
      g.x += g.vx * dt; g.y += g.vy * dt; g.a += g.spin * dt;
      const m = g.len + 0.5;
      if (g.x < -AW + m) { g.x = -AW + m; g.vx = Math.abs(g.vx); }
      else if (g.x > AW - m) { g.x = AW - m; g.vx = -Math.abs(g.vx); }
      if (g.y < -AH + m) { g.y = -AH + m; g.vy = Math.abs(g.vy); }
      else if (g.y > AH - m) { g.y = AH - m; g.vy = -Math.abs(g.vy); }
      if (!alive) continue;
      const [ax, ay, bx, by] = this.gateEnds(g);
      if (p.invuln <= 0 && (Math.hypot(p.x - ax, p.y - ay) < 0.85 || Math.hypot(p.x - bx, p.y - by) < 0.85)) {
        this.killPlayer();
        break;
      }
      const u = segCross(p.px, p.py, p.x, p.y, ax, ay, bx, by);
      if (u > 0.08 && u < 0.92) this.detonate(g);
    }
    this.gates = this.gates.filter(g => !g.dead);
  }

  private detonate(g: Gate) {
    g.dead = true;
    const R = 8.5;
    for (const e of this.enemies) {
      if (!e.dead && e.spawnT <= 0 && Math.hypot(e.x - g.x, e.y - g.y) < R) this.killEnemy(e, true);
    }
    this.score += 50 * this.mult;
    this.waves.push({ x: g.x, y: g.y, r: 0, speed: 38, maxR: R + 1, kind: 'blast', color: GATE_COLOR, hit: false });
    this.particles.burst(g.x, g.y, 260, 45, GATE_COLOR, 1.3, 0.35);
    this.grid.push(g.x, g.y, 11, 65);
    this.shake = Math.min(1, this.shake + 0.35);
    this.flash = Math.max(this.flash, 0.08);
    this.sfx.detonate();
  }

  // ─── Bullets, zaps, shards, pickups, waves ─────────────────

  private nearestEnemy(x: number, y: number, maxD: number): Enemy | null {
    let best: Enemy | null = null, bd = maxD;
    for (const e of this.enemies) {
      if (e.dead || e.spawnT > 0) continue;
      const d = Math.hypot(e.x - x, e.y - y);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  private updateBullets(dt: number) {
    const live: Bullet[] = [];
    for (const b of this.bullets) {
      b.life -= dt;
      if (b.kind === BK.Seeker) {
        b.retarget -= dt;
        if (!b.target || b.target.dead || b.retarget <= 0) { b.target = this.nearestEnemy(b.x, b.y, 45); b.retarget = 0.25; }
        const sp = Math.hypot(b.vx, b.vy) || 1;
        let wx = (b.vx / sp) * 52, wy = (b.vy / sp) * 52;
        if (b.target) {
          const dx = b.target.x - b.x, dy = b.target.y - b.y, d = Math.hypot(dx, dy) || 1;
          wx = (dx / d) * 52; wy = (dy / d) * 52;
        }
        const k = Math.min(1, dt * 4.5);
        b.vx += (wx - b.vx) * k; b.vy += (wy - b.vy) * k;
        if (Math.random() < 0.7) this.particles.spawn(b.x, b.y, -b.vx * 0.08 + rand(-1.5, 1.5), -b.vy * 0.08 + rand(-1.5, 1.5), 0.3, 1, 0.4, 0.8, 0.05);
      }
      b.x += b.vx * dt; b.y += b.vy * dt;
      let dead = b.life <= 0;
      if (Math.abs(b.x) > AW || Math.abs(b.y) > AH) {
        if (b.bounces > 0) {
          b.bounces--;
          if (Math.abs(b.x) > AW) { b.vx = -b.vx; b.x = Math.sign(b.x) * AW; }
          if (Math.abs(b.y) > AH) { b.vy = -b.vy; b.y = Math.sign(b.y) * AH; }
          this.particles.burst(b.x, b.y, 4, 10, WEAPONS.ricochet.color, 0.25, 0.3);
          this.grid.push(b.x, b.y, 2, 5);
          this.sfx.bounce();
        } else {
          dead = true;
          b.x = clamp(b.x, -AW, AW); b.y = clamp(b.y, -AH, AH);
          const nx = Math.abs(b.x) >= AW ? -Math.sign(b.x) : 0, ny = Math.abs(b.y) >= AH ? -Math.sign(b.y) : 0;
          for (let k = 0; k < 5; k++) {
            this.particles.spawn(b.x, b.y, nx * rand(5, 20) + rand(-10, 10), ny * rand(5, 20) + rand(-10, 10), rand(0.2, 0.5), 0.5, 0.7, 1, 0.05);
          }
          this.grid.push(b.x, b.y, 2, 6);
        }
      }
      if (!dead) {
        for (const e of this.enemies) {
          if (e.dead || e.spawnT > 0) continue;
          const dx = e.x - b.x, dy = e.y - b.y, r = e.def.r + 0.25;
          if (dx * dx + dy * dy < r * r) {
            dead = true;
            const s = Math.hypot(b.vx, b.vy) || 1;
            for (let k = 0; k < 4; k++) this.particles.spawn(b.x, b.y, -b.vx * rand(0.05, 0.25) + rand(-8, 8), -b.vy * rand(0.05, 0.25) + rand(-8, 8), rand(0.15, 0.35), 1, 0.9, 0.6, 0.045);
            this.damage(e, b.dmg, b.vx / s, b.vy / s);
            break;
          }
        }
      }
      if (!dead) {
        this.grid.drag(b.x, b.y, 1.4, b.vx * 0.012, b.vy * 0.012);
        live.push(b);
      }
    }
    this.bullets = live;
  }

  private updateZaps(dt: number) {
    if (this.zaps.length === 0) return;
    for (const z of this.zaps) z.life -= dt;
    this.zaps = this.zaps.filter(z => z.life > 0);
  }

  private updateShards(dt: number) {
    const p = this.player;
    const alive = this.state === 'play';
    const live: Shard[] = [];
    for (const s of this.shards) {
      s.life -= dt;
      s.a += dt * 4;
      const dx = p.x - s.x, dy = p.y - s.y, d = Math.hypot(dx, dy) || 1;
      if (alive && d < 7) {
        const pull = 70 * (1 - d / 7) + 15;
        s.vx += (dx / d) * pull * dt; s.vy += (dy / d) * pull * dt;
      }
      const k = Math.exp(-dt * 2.5);
      s.vx *= k; s.vy *= k;
      s.x = clamp(s.x + s.vx * dt, -AW + 0.5, AW - 0.5);
      s.y = clamp(s.y + s.vy * dt, -AH + 0.5, AH - 0.5);
      if (alive && d < 1.3) {
        this.mult = Math.min(this.mult + 1, 150);
        this.score += 10 * this.mult;
        this.particles.burst(s.x, s.y, 6, 10, SHARD_COLOR, 0.3, 0.5);
        this.sfx.pickup();
        continue;
      }
      if (s.life > 0) live.push(s);
    }
    this.shards = live;
  }

  private updatePickups(dt: number) {
    if (this.pickups.length === 0) return;
    const p = this.player;
    const live: Pickup[] = [];
    for (const k of this.pickups) {
      k.life -= dt; k.a += dt * 2;
      if (this.state === 'play' && Math.hypot(p.x - k.x, p.y - k.y) < 1.8) {
        const w = WEAPONS[k.id];
        this.weapon = k.id;
        this.weaponT = w.duration * (this.mode === 'blitz' ? 0.8 : 1);
        this.particles.burst(k.x, k.y, 80, 25, w.color, 0.8, 0.5);
        this.grid.push(k.x, k.y, 6, -25);
        this.sfx.powerup();
        this.events.message(w.name, w.blurb);
        continue;
      }
      if (k.life > 0) live.push(k);
    }
    this.pickups = live;
  }

  private updateWaves(dt: number) {
    const p = this.player;
    const live: Wave[] = [];
    for (const w of this.waves) {
      w.r += w.speed * dt;
      const width = w.kind === 'pulse' ? 1.6 : w.kind === 'beat' ? 1.5 : 4;
      const str = w.kind === 'pulse' ? 6 : w.kind === 'beat' ? 0.45 : 14;
      this.grid.ring(w.x, w.y, w.r, width, str * dt * 60);
      if (w.kind === 'bomb') {
        for (const e of this.enemies) {
          if (!e.dead && Math.hypot(e.x - w.x, e.y - w.y) < w.r) this.killEnemy(e, false);
        }
      }
      if (w.kind === 'pulse' && this.state === 'play') {
        const dx = p.x - w.x, dy = p.y - w.y, d = Math.hypot(dx, dy) || 1;
        if (!w.hit && Math.abs(d - w.r) < 1.0) {
          // Shockwaves don't kill; they shove you, usually into something that does.
          w.hit = true;
          p.kx += (dx / d) * 38; p.ky += (dy / d) * 38;
          this.shake = Math.min(1, this.shake + 0.35);
          this.chroma = 0.025;
        }
      }
      if (w.r < w.maxR) live.push(w);
    }
    this.waves = live;
  }

  // ─── Camera ────────────────────────────────────────────────

  setViewport(aspect: number) {
    const halfH = Math.max(23, 16 / aspect);
    this.viewHalf = [halfH * aspect, halfH];
  }

  private updateCamera(dt: number) {
    const p = this.player;
    const [vw, vh] = this.viewHalf;
    const playing = this.state === 'play' || this.state === 'respawn';
    let tx = playing ? p.x * 0.85 : 0, ty = playing ? p.y * 0.85 : 0;
    const mx = Math.max(0, AW + 2 - vw), my = Math.max(0, AH + 2 - vh);
    tx = clamp(tx, -mx, mx); ty = clamp(ty, -my, my);
    const k = 1 - Math.exp(-dt * 4);
    this.cam[0] += (tx - this.cam[0]) * k;
    this.cam[1] += (ty - this.cam[1]) * k;
  }

  // ─── Instance building ─────────────────────────────────────

  private put(x: number, y: number, angle: number, sx: number, sy: number, shape: number, p0: number, p1: number, c: V3, inten: number) {
    if (this.instanceCount >= MAX_INSTANCES) return;
    const o = this.instanceCount++ * INSTANCE_FLOATS, b = this.instances;
    b[o] = x; b[o + 1] = y; b[o + 2] = angle; b[o + 3] = sx;
    b[o + 4] = sy; b[o + 5] = shape; b[o + 6] = p0; b[o + 7] = p1;
    b[o + 8] = c[0]; b[o + 9] = c[1]; b[o + 10] = c[2]; b[o + 11] = inten;
  }

  private putSegment(x0: number, y0: number, x1: number, y1: number, r: number, c: V3, inten: number, pad = 0.5) {
    const dx = x1 - x0, dy = y1 - y0, half = Math.hypot(dx, dy) * 0.5;
    this.put((x0 + x1) * 0.5, (y0 + y1) * 0.5, Math.atan2(dy, dx), half + r + pad, r + pad, SH.capsule, half, r, c, inten);
  }

  private buildInstances() {
    this.instanceCount = 0;
    const t = this.realTime;
    const shakeAmt = this.shake * this.shake * 1.1;
    this.renderCam[0] = this.cam[0] + (Math.random() - 0.5) * shakeAmt;
    this.renderCam[1] = this.cam[1] + (Math.random() - 0.5) * shakeAmt;

    if (this.mode === 'waveform' && this.track && this.state !== 'title') this.putSpectrum();

    for (const w of this.waves) {
      const fade = 1 - w.r / w.maxR;
      const thick = w.kind === 'pulse' ? 0.12 : w.kind === 'beat' ? 0.05 : 0.25;
      const inten = w.kind === 'pulse' ? 1.0 : w.kind === 'beat' ? 0.45 : 1.6;
      const ext = w.r + 2;
      this.put(w.x, w.y, 0, ext, ext, SH.wave, w.r, thick, w.color, fade * inten);
    }

    const P = this.particles;
    const col: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < P.n; i++) {
      const vx = P.vx[i], vy = P.vy[i];
      const sp = Math.hypot(vx, vy);
      const half = Math.min(0.9, 0.04 + sp * 0.022);
      const r = P.w[i];
      const life = P.life[i] / P.maxLife[i];
      col[0] = P.r[i]; col[1] = P.g[i]; col[2] = P.b[i];
      this.put(P.x[i], P.y[i], Math.atan2(vy, vx), half + r + 0.45, r + 0.45, SH.capsule, half, r, col, life * life * 1.2);
    }

    for (const z of this.zaps) {
      const k = z.life / z.max;
      this.putSegment(z.x0, z.y0, z.x1, z.y1, z.w * (0.4 + 0.6 * k), z.color, 1.4 * k, 0.6);
    }

    for (const s of this.shards) {
      const blink = s.life < 2 ? (Math.sin(s.life * 30) > 0 ? 1 : 0.25) : 1;
      this.put(s.x, s.y, s.a, 1.0, 1.0, SH.shard, 0.34, 0, SHARD_COLOR, 0.9 * blink);
    }

    for (const k of this.pickups) {
      const w = WEAPONS[k.id];
      const blink = k.life < 3 ? (Math.sin(k.life * 25) > 0 ? 1 : 0.3) : 1;
      const pulse = 1 + Math.sin(t * 6) * 0.08;
      this.put(k.x, k.y, 0, 3, 3, SH.marker, 1.3 * pulse, -k.a, w.color, 1.1 * blink);
      this.put(k.x, k.y, 0, 2.6, 2.6, SH.ring, 1.0 * pulse, 0, w.color, 0.8 * blink);
      this.put(k.x, k.y, k.a, 2, 2, w.shape, w.p0, w.shape === SH.capsule ? 0.09 : k.a * 2, w.color, 1.2 * blink);
    }

    for (const g of this.gates) {
      const [ax, ay, bx, by] = this.gateEnds(g);
      if (g.spawnT > 0) {
        const vis = Math.sin(t * 40) > 0 ? 0.5 : 0.15;
        this.putSegment(ax, ay, bx, by, 0.04, GATE_COLOR, vis);
        continue;
      }
      const shimmer = 0.55 + 0.25 * Math.sin(t * 9 + g.x);
      this.putSegment(ax, ay, bx, by, 0.035, GATE_COLOR, shimmer);
      for (const [ex, ey] of [[ax, ay], [bx, by]]) {
        this.put(ex, ey, 0, 1.4, 1.4, SH.ring, 0.32, 0, GATE_END, 1.4);
        this.put(ex, ey, 0, 1.0, 1.0, SH.dot, 0.12, 0, GATE_END, 1.5);
      }
    }

    for (const e of this.enemies) {
      const d = e.def;
      const ext = d.size * 1.8 + 1.2;
      if (e.spawnT > 0) {
        const k = e.spawnT / e.spawnMax;
        this.put(e.x, e.y, 0, ext * 1.5, ext * 1.5, SH.marker, d.size * (1 + k * 2.2), t * 3, d.color, 0.9);
        this.put(e.x, e.y, e.angle, ext, ext, d.shape, d.size, e.aux, d.color, (1 - k) * 0.6 * (Math.sin(t * 40) > 0 ? 1 : 0.4));
        continue;
      }
      const c: V3 = e.flash > 0 ? [1, 1, 1] : d.color;
      const ex = e.kind === 'lancer' ? ext * 2.6 : ext;
      const p1 = e.kind === 'lancer' ? (e.state === 0 ? e.aux : 0) : e.aux;
      this.put(e.x, e.y, e.angle, ex, ext, d.shape, d.size, p1, c, e.flash > 0 ? 1.4 : 1.0);
    }

    for (const b of this.bullets) {
      const a = Math.atan2(b.vy, b.vx);
      if (b.kind === BK.Seeker) this.put(b.x, b.y, a, 0.9, 0.6, SH.capsule, 0.28, 0.1, WEAPONS.seeker.color, 1.4);
      else if (b.kind === BK.Ricochet) this.put(b.x, b.y, a, 1.1, 0.6, SH.capsule, 0.42, 0.07, WEAPONS.ricochet.color, 1.2);
      else this.put(b.x, b.y, a, 1.2, 0.6, SH.capsule, 0.5, 0.06, WEAPONS.twin.color, 1.1);
    }

    if (this.state === 'play') {
      const p = this.player;
      const vis = p.invuln > 0 ? (Math.sin(t * 30) > 0 ? 1 : 0.35) : 1;
      this.put(p.x, p.y, p.angle, 2.4, 2.4, SH.ship, 0.85, 0, PLAYER_COLOR, 1.3 * vis);
      if (p.invuln > 0) this.put(p.x, p.y, 0, 3.2, 3.2, SH.ring, 1.6 + Math.sin(t * 8) * 0.1, 0, [0.4, 0.7, 1.0], 0.5 * Math.min(1, p.invuln));
      if (this.weapon !== 'twin') {
        const w = WEAPONS[this.weapon];
        this.put(p.x, p.y, 0, 2.4, 2.4, SH.marker, 1.25, -t * 2, w.color, 0.45);
      }
    }
  }

  /** Mirrored spectrum bars along the top and bottom walls, bass in the middle. */
  private putSpectrum() {
    const tr = this.track!;
    const row = this.specFrame * SPEC_BINS;
    const bars = SPEC_BINS * 2;
    const bw = (AW * 2) / bars;
    const lo: V3 = [1.0, 0.15, 0.55], hi: V3 = [0.2, 0.85, 1.0];
    const c: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < bars; i++) {
      const bin = i < SPEC_BINS ? SPEC_BINS - 1 - i : i - SPEC_BINS;
      const v = tr.spec[row + bin] ?? 0;
      const h = 0.25 + v * v * 5.5;
      const f = bin / (SPEC_BINS - 1);
      c[0] = lo[0] + (hi[0] - lo[0]) * f; c[1] = lo[1] + (hi[1] - lo[1]) * f; c[2] = lo[2] + (hi[2] - lo[2]) * f;
      const x = -AW + (i + 0.5) * bw, r = bw * 0.16, inten = 0.3 + v * 0.7;
      this.put(x, -AH + h * 0.5, Math.PI / 2, h * 0.5 + r + 0.4, r + 0.4, SH.capsule, h * 0.5, r, c, inten);
      this.put(x, AH - h * 0.5, Math.PI / 2, h * 0.5 + r + 0.4, r + 0.4, SH.capsule, h * 0.5, r, c, inten);
    }
  }
}
