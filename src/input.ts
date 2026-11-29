import { type Input, PAD, createInput } from 'ygg-engine/input';
import type { Input as GameInput } from './game.js';

export interface Polled extends GameInput {
  start: boolean;    // confirm: enter / space / click / pad A or Start
  pause: boolean;    // p / escape / pad Start
  back: boolean;     // escape / backspace / q / pad B
  quit: boolean;     // backspace / q / pad B (not escape, which unpauses)
  menuDir: number;   // -1 up, +1 down, edge-triggered
  mute: boolean;
  blur: boolean;
}

// Keyboard + mouse + gamepad, merged into one twin-stick Input each frame, over
// the engine device layer (ygg-engine/input).
export class Controls {
  private raw: Input;
  private mouseActive = false;
  private lastMouse = [NaN, NaN];
  private padStickY = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.raw = createInput({
      target: canvas,
      preventKeys: ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace'],
    });
  }

  poll(toWorld: (sx: number, sy: number) => [number, number], player: { x: number; y: number }): Polled {
    const raw = this.raw;
    raw.update(0);
    const down = (...ks: string[]) => raw.held(...ks);
    const hit = (...ks: string[]) => raw.pressed(...ks);
    const click = raw.takeClick(0), rclick = raw.takeClick(2);
    if (click || rclick || raw.mouseX !== this.lastMouse[0] || raw.mouseY !== this.lastMouse[1]) {
      if (!Number.isNaN(this.lastMouse[0]) || click || rclick) this.mouseActive = true;
      this.lastMouse = [raw.mouseX, raw.mouseY];
    }

    const moveX = (down('KeyD') ? 1 : 0) - (down('KeyA') ? 1 : 0);
    const moveY = (down('KeyW') ? 1 : 0) - (down('KeyS') ? 1 : 0);

    // Arrow keys / IJKL fire in eight directions, for keyboard-only twin-stick.
    let ax = (down('ArrowRight', 'KeyL') ? 1 : 0) - (down('ArrowLeft', 'KeyJ') ? 1 : 0);
    let ay = (down('ArrowUp', 'KeyI') ? 1 : 0) - (down('ArrowDown', 'KeyK') ? 1 : 0);
    let firing = ax !== 0 || ay !== 0;
    if (firing) this.mouseActive = false;
    if (!firing && this.mouseActive) {
      const [wx, wy] = toWorld(raw.mouseX, raw.mouseY);
      ax = wx - player.x; ay = wy - player.y;
      firing = raw.mouseHeld(0);
    }

    const out: Polled = {
      moveX, moveY, aimX: 0, aimY: 0, firing,
      bomb: hit('Space', 'ShiftLeft', 'ShiftRight') || rclick,
      start: hit('Enter', 'Space') || click,
      pause: hit('KeyP', 'Escape'),
      back: hit('Escape', 'Backspace', 'KeyQ'),
      quit: hit('Backspace', 'KeyQ'),
      menuDir: (hit('ArrowDown', 'KeyS') ? 1 : 0) - (hit('ArrowUp', 'KeyW') ? 1 : 0),
      mute: hit('KeyM'),
      blur: raw.takeBlur(),
    };

    if (raw.gamepadConnected) {
      const dz = (v: number) => (Math.abs(v) < 0.18 ? 0 : v);
      const [rlx, rly] = raw.stick('left');
      const lx = dz(rlx), ly = dz(rly);
      const [rx, ry] = raw.stick('right');
      if (lx || ly) { out.moveX = lx; out.moveY = ly; }
      if (Math.hypot(rx, ry) > 0.35) { ax = rx; ay = ry; out.firing = true; this.mouseActive = false; }
      const edge = (i: number) => raw.buttonPressed(i);
      const a = edge(PAD.A), b = edge(PAD.B), start = edge(PAD.Start);
      if (edge(PAD.LB) || edge(PAD.RB) || edge(PAD.LT) || edge(PAD.RT)) out.bomb = true;
      if (a || start) out.start = true;
      if (start) out.pause = true;
      if (b) { out.back = true; out.quit = true; }
      // Left stick flicks navigate menus too.
      const sy = ly < -0.6 ? 1 : ly > 0.6 ? -1 : 0;
      if (sy !== this.padStickY && sy !== 0) out.menuDir = sy;
      this.padStickY = sy;
      if (edge(PAD.Up)) out.menuDir = -1;
      if (edge(PAD.Down)) out.menuDir = 1;
    }

    const al = Math.hypot(ax, ay);
    out.aimX = al > 1e-4 ? ax / al : 0;
    out.aimY = al > 1e-4 ? ay / al : 0;
    raw.clearPresses();
    return out;
  }
}
