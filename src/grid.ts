import { AW, AH, CELL, GRID_NX, GRID_NY } from './config.js';

// Spring-mass lattice stored as displacement from rest. Each node is pulled toward its
// neighbours' displacement (a discrete wave equation) and weakly anchored to rest.
// The GPU reads `disp` and domain-warps the grid-line SDF by it.
const K_NEIGHBOUR = 240;
const K_ANCHOR = 7;
const DAMPING = 3.2;
const MAX_DISP = 1.9;

export class Grid {
  readonly nx = GRID_NX;
  readonly ny = GRID_NY;
  readonly disp = new Float32Array(GRID_NX * GRID_NY * 2);
  private vel = new Float32Array(GRID_NX * GRID_NY * 2);

  step(dt: number) {
    const sub = 2;
    const h = dt / sub;
    const { nx, ny, disp, vel } = this;
    for (let s = 0; s < sub; s++) {
      for (let y = 1; y < ny - 1; y++) {
        for (let x = 1; x < nx - 1; x++) {
          const i = (y * nx + x) * 2;
          for (let c = 0; c < 2; c++) {
            const d = disp[i + c];
            const lap = disp[i + c - 2] + disp[i + c + 2] + disp[i + c - nx * 2] + disp[i + c + nx * 2] - 4 * d;
            vel[i + c] += (K_NEIGHBOUR * lap - K_ANCHOR * d - DAMPING * vel[i + c]) * h;
          }
        }
      }
      for (let i = 0; i < disp.length; i += 2) {
        let dx = disp[i] + vel[i] * h;
        let dy = disp[i + 1] + vel[i + 1] * h;
        const m = Math.hypot(dx, dy);
        if (m > MAX_DISP) { dx *= MAX_DISP / m; dy *= MAX_DISP / m; vel[i] *= 0.5; vel[i + 1] *= 0.5; }
        disp[i] = dx; disp[i + 1] = dy;
      }
    }
  }

  private forEachNode(cx: number, cy: number, r: number, fn: (i: number, dx: number, dy: number, d: number) => void) {
    const x0 = Math.max(1, Math.floor((cx - r + AW) / CELL));
    const x1 = Math.min(this.nx - 2, Math.ceil((cx + r + AW) / CELL));
    const y0 = Math.max(1, Math.floor((cy - r + AH) / CELL));
    const y1 = Math.min(this.ny - 2, Math.ceil((cy + r + AH) / CELL));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = (y * this.nx + x) * 2;
        const dx = -AW + x * CELL + this.disp[i] - cx;
        const dy = -AH + y * CELL + this.disp[i + 1] - cy;
        const d = Math.hypot(dx, dy);
        fn(i, dx, dy, d);
      }
    }
  }

  /** Radial impulse; negative strength pulls inward. */
  push(cx: number, cy: number, r: number, strength: number) {
    this.forEachNode(cx, cy, r, (i, dx, dy, d) => {
      if (d >= r || d < 1e-4) return;
      const f = (1 - d / r) ** 2 * strength / d;
      this.vel[i] += dx * f;
      this.vel[i + 1] += dy * f;
    });
  }

  /** Impulse along a direction, e.g. the wake of a bullet. */
  drag(cx: number, cy: number, r: number, fx: number, fy: number) {
    this.forEachNode(cx, cy, r, (i, _dx, _dy, d) => {
      if (d >= r) return;
      const f = 1 - d / r;
      this.vel[i] += fx * f;
      this.vel[i + 1] += fy * f;
    });
  }

  /** Push nodes sitting in an annulus outward: an expanding shockwave front. */
  ring(cx: number, cy: number, radius: number, width: number, strength: number) {
    this.forEachNode(cx, cy, radius + width, (i, dx, dy, d) => {
      const off = Math.abs(d - radius);
      if (off >= width || d < 1e-4) return;
      const f = (1 - off / width) * strength / d;
      this.vel[i] += dx * f;
      this.vel[i + 1] += dy * f;
    });
  }
}
