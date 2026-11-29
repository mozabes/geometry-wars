import { AW, AH, MAX_PARTICLES } from './config.js';

// Struct-of-arrays particle pool. Dead particles are swap-removed; when full, new
// sparks overwrite a random live one so big explosions never stall.
export class Particles {
  n = 0;
  readonly x = new Float32Array(MAX_PARTICLES);
  readonly y = new Float32Array(MAX_PARTICLES);
  readonly vx = new Float32Array(MAX_PARTICLES);
  readonly vy = new Float32Array(MAX_PARTICLES);
  readonly life = new Float32Array(MAX_PARTICLES);
  readonly maxLife = new Float32Array(MAX_PARTICLES);
  readonly r = new Float32Array(MAX_PARTICLES);
  readonly g = new Float32Array(MAX_PARTICLES);
  readonly b = new Float32Array(MAX_PARTICLES);
  readonly w = new Float32Array(MAX_PARTICLES);
  readonly drag = new Float32Array(MAX_PARTICLES);

  spawn(x: number, y: number, vx: number, vy: number, life: number, r: number, g: number, b: number, w = 0.07, drag = 2.4) {
    const i = this.n < MAX_PARTICLES ? this.n++ : (Math.random() * MAX_PARTICLES) | 0;
    this.x[i] = x; this.y[i] = y; this.vx[i] = vx; this.vy[i] = vy;
    this.life[i] = life; this.maxLife[i] = life;
    this.r[i] = r; this.g[i] = g; this.b[i] = b; this.w[i] = w; this.drag[i] = drag;
  }

  burst(x: number, y: number, count: number, speed: number, col: readonly number[], life = 1.0, whiteFrac = 0.25) {
    for (let k = 0; k < count; k++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.15 + Math.random() ** 0.6 * 0.85);
      const white = Math.random() < whiteFrac;
      const l = life * (0.5 + Math.random() * 0.7);
      if (white) this.spawn(x, y, Math.cos(a) * s * 1.2, Math.sin(a) * s * 1.2, l * 0.7, 1, 1, 1, 0.05);
      else this.spawn(x, y, Math.cos(a) * s, Math.sin(a) * s, l, col[0], col[1], col[2]);
    }
  }

  update(dt: number) {
    const { x, y, vx, vy, life } = this;
    for (let i = 0; i < this.n; i++) {
      life[i] -= dt;
      if (life[i] <= 0) { this.kill(i); i--; continue; }
      const k = Math.exp(-this.drag[i] * dt);
      vx[i] *= k; vy[i] *= k;
      x[i] += vx[i] * dt; y[i] += vy[i] * dt;
      if (x[i] < -AW) { x[i] = -AW; vx[i] = Math.abs(vx[i]) * 0.6; }
      else if (x[i] > AW) { x[i] = AW; vx[i] = -Math.abs(vx[i]) * 0.6; }
      if (y[i] < -AH) { y[i] = -AH; vy[i] = Math.abs(vy[i]) * 0.6; }
      else if (y[i] > AH) { y[i] = AH; vy[i] = -Math.abs(vy[i]) * 0.6; }
    }
  }

  /** Radial velocity kick, used by shockwaves and gravity of big explosions. */
  impulse(cx: number, cy: number, r: number, strength: number) {
    for (let i = 0; i < this.n; i++) {
      const dx = this.x[i] - cx, dy = this.y[i] - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 > r * r || d2 < 1e-6) continue;
      const d = Math.sqrt(d2);
      const f = (1 - d / r) * strength / d;
      this.vx[i] += dx * f; this.vy[i] += dy * f;
    }
  }

  private kill(i: number) {
    const j = --this.n;
    if (i === j) return;
    this.x[i] = this.x[j]; this.y[i] = this.y[j]; this.vx[i] = this.vx[j]; this.vy[i] = this.vy[j];
    this.life[i] = this.life[j]; this.maxLife[i] = this.maxLife[j];
    this.r[i] = this.r[j]; this.g[i] = this.g[j]; this.b[i] = this.b[j]; this.w[i] = this.w[j]; this.drag[i] = this.drag[j];
  }
}
