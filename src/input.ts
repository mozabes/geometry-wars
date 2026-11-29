import type { Input } from './game.js';

export interface Polled extends Input {
  start: boolean;    // confirm: enter / space / click / pad A or Start
  pause: boolean;    // p / escape / pad Start
  back: boolean;     // escape / backspace / q / pad B
  quit: boolean;     // backspace / q / pad B (not escape, which unpauses)
  menuDir: number;   // -1 up, +1 down, edge-triggered
  mute: boolean;
  blur: boolean;
}

// Keyboard + mouse + gamepad, merged into one twin-stick Input each frame.
export class Controls {
  private keys = new Set<string>();
  private pressed = new Set<string>();
  private mouseDown = false;
  private mouseX = 0;
  private mouseY = 0;
  private mouseActive = false;
  private padPrev: boolean[] = [];
  private padStickY = 0;

  constructor(canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', e => {
      if (e.target instanceof HTMLInputElement) return;
      const k = e.key.toLowerCase();
      if (!this.keys.has(k)) this.pressed.add(k);
      this.keys.add(k);
      if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'backspace'].includes(k)) e.preventDefault();
    });
    window.addEventListener('keyup', e => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => { this.keys.clear(); this.mouseDown = false; this.pressed.add('blur'); });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('pointerdown', e => {
      if (e.button === 0) { this.mouseDown = true; this.pressed.add('click'); }
      if (e.button === 2) this.pressed.add('rclick');
      this.mouseActive = true;
    });
    window.addEventListener('pointerup', e => { if (e.button === 0) this.mouseDown = false; });
    window.addEventListener('pointermove', e => { this.mouseX = e.clientX; this.mouseY = e.clientY; this.mouseActive = true; });
  }

  poll(toWorld: (sx: number, sy: number) => [number, number], player: { x: number; y: number }): Polled {
    const down = (...ks: string[]) => ks.some(k => this.keys.has(k));
    const hit = (...ks: string[]) => ks.some(k => this.pressed.has(k));

    let moveX = (down('d') ? 1 : 0) - (down('a') ? 1 : 0);
    let moveY = (down('w') ? 1 : 0) - (down('s') ? 1 : 0);

    // Arrow keys / IJKL fire in eight directions, for keyboard-only twin-stick.
    let ax = (down('arrowright', 'l') ? 1 : 0) - (down('arrowleft', 'j') ? 1 : 0);
    let ay = (down('arrowup', 'i') ? 1 : 0) - (down('arrowdown', 'k') ? 1 : 0);
    let firing = ax !== 0 || ay !== 0;
    if (firing) this.mouseActive = false;
    if (!firing && this.mouseActive) {
      const [wx, wy] = toWorld(this.mouseX, this.mouseY);
      ax = wx - player.x; ay = wy - player.y;
      firing = this.mouseDown;
    }

    const out: Polled = {
      moveX, moveY, aimX: 0, aimY: 0, firing,
      bomb: hit(' ', 'rclick', 'shift'),
      start: hit('enter', ' ', 'click'),
      pause: hit('p', 'escape'),
      back: hit('escape', 'backspace', 'q'),
      quit: hit('backspace', 'q'),
      menuDir: (hit('arrowdown', 's') ? 1 : 0) - (hit('arrowup', 'w') ? 1 : 0),
      mute: hit('m'),
      blur: hit('blur'),
    };

    const pad = navigator.getGamepads?.().find(g => g && g.connected);
    if (pad) {
      const dz = (v: number) => (Math.abs(v) < 0.18 ? 0 : v);
      const lx = dz(pad.axes[0] ?? 0), ly = dz(pad.axes[1] ?? 0);
      const rx = pad.axes[2] ?? 0, ry = pad.axes[3] ?? 0;
      if (lx || ly) { out.moveX = lx; out.moveY = -ly; }
      if (Math.hypot(rx, ry) > 0.35) { ax = rx; ay = -ry; out.firing = true; this.mouseActive = false; }
      const btn = (i: number) => !!pad.buttons[i]?.pressed;
      const edge = (i: number) => { const now = btn(i), was = this.padPrev[i] ?? false; this.padPrev[i] = now; return now && !was; };
      const a = edge(0), b = edge(1), start = edge(9), up = edge(12), dn = edge(13);
      if (edge(4) || edge(5) || edge(6) || edge(7)) out.bomb = true;
      if (a || start) out.start = true;
      if (start) out.pause = true;
      if (b) { out.back = true; out.quit = true; }
      // Left stick flicks navigate menus too.
      const sy = ly > 0.6 ? 1 : ly < -0.6 ? -1 : 0;
      if (sy !== this.padStickY && sy !== 0) out.menuDir = sy;
      this.padStickY = sy;
      if (up) out.menuDir = -1;
      if (dn) out.menuDir = 1;
    }

    const al = Math.hypot(ax, ay);
    out.aimX = al > 1e-4 ? ax / al : 0;
    out.aimY = al > 1e-4 ? ay / al : 0;
    this.pressed.clear();
    return out;
  }
}
