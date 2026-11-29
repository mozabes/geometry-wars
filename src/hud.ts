import { MODES, type ModeId } from './modes.js';
import type { HudInfo } from './game.js';

// DOM overlay. Values only touch the DOM when they change.
const $ = (id: string) => document.getElementById(id)!;

export class Hud {
  private els = {
    score: $('score'), mult: $('mult'), lives: $('lives'), bombs: $('bombs'), best: $('best'),
    modeTag: $('mode-tag'), timer: $('timer'), weapon: $('weapon'), weaponName: $('weapon-name'), weaponBar: $('weapon-bar'),
    progress: $('progress'), progressFill: $('progress-fill'),
    title: $('title'), over: $('over'), overTitle: $('over-title'), overScore: $('over-score'), overBest: $('over-best'),
    paused: $('paused'), banner: $('banner'), bannerMain: $('banner-main'), bannerSub: $('banner-sub'),
    loading: $('loading'), loadingText: $('loading-text'), loadingBar: $('loading-bar'),
    modes: $('modes'), trackRow: $('track-row'), trackName: $('track-name'),
  };
  private cache = new Map<HTMLElement, string>();
  private bannerT = 0;
  private buttons: HTMLButtonElement[] = [];
  selected = 0;
  onPick: (mode: ModeId) => void = () => {};

  constructor() {
    for (const [i, m] of MODES.entries()) {
      const b = document.createElement('button');
      b.className = 'mode';
      b.innerHTML = `<span class="mname">${m.name}</span><span class="mdesc">${m.desc}</span>`;
      b.addEventListener('pointerenter', () => this.select(i));
      b.addEventListener('click', e => { e.stopPropagation(); this.select(i); this.onPick(m.id); });
      this.els.modes.appendChild(b);
      this.buttons.push(b);
    }
    try { this.selected = Math.max(0, MODES.findIndex(m => m.id === localStorage.getItem('ygg-gw-mode'))); } catch { /* ignore */ }
    this.select(this.selected);
  }

  select(i: number) {
    this.selected = (i + MODES.length) % MODES.length;
    this.buttons.forEach((b, j) => b.classList.toggle('sel', j === this.selected));
    this.els.trackRow.classList.toggle('show', MODES[this.selected].id === 'waveform');
    try { localStorage.setItem('ygg-gw-mode', MODES[this.selected].id); } catch { /* ignore */ }
  }
  move(dir: number) { this.select(this.selected + dir); }
  selectMode(id: ModeId) { this.select(MODES.findIndex(m => m.id === id)); }
  get selectedMode(): ModeId { return MODES[this.selected].id; }

  setTrack(name: string) { this.els.trackName.textContent = name; }

  loading(text: string | null, frac = 0) {
    this.els.loading.classList.toggle('show', text !== null);
    if (text !== null) {
      this.els.loadingText.textContent = text;
      this.els.loadingBar.style.transform = `scaleX(${frac})`;
    }
  }

  private set(el: HTMLElement, v: string) {
    if (this.cache.get(el) === v) return;
    this.cache.set(el, v);
    el.textContent = v;
  }

  update(dt: number, s: HudInfo) {
    const e = this.els;
    this.set(e.score, s.score.toLocaleString());
    this.set(e.mult, `×${s.mult}`);
    this.set(e.lives, s.livesInfinite ? '∞' : '▲'.repeat(Math.min(s.lives, 9)) || '—');
    this.set(e.bombs, s.showBombs ? '●'.repeat(Math.min(s.bombs, 9)) || '—' : '');
    this.set(e.best, `best ${s.best.toLocaleString()}`);
    this.set(e.modeTag, s.modeName);
    this.set(e.timer, s.timer);
    e.weapon.classList.toggle('show', s.weapon !== null);
    if (s.weapon) {
      this.set(e.weaponName, s.weapon);
      e.weaponName.style.color = s.weaponColor;
      e.weaponBar.style.background = s.weaponColor;
      e.weaponBar.style.transform = `scaleX(${Math.max(0, s.weaponFrac)})`;
    }
    e.progress.classList.toggle('show', s.progress >= 0 && s.state !== 'title');
    if (s.progress >= 0) e.progressFill.style.transform = `scaleX(${s.progress})`;
    e.title.classList.toggle('show', s.state === 'title');
    e.over.classList.toggle('show', s.state === 'over');
    e.paused.classList.toggle('show', s.paused);
    document.body.classList.toggle('in-play', s.state === 'play' || s.state === 'respawn');
    if (this.bannerT > 0) {
      this.bannerT -= dt;
      if (this.bannerT <= 0) e.banner.classList.remove('show');
    }
  }

  message(text: string, sub = '') {
    const e = this.els;
    e.bannerMain.textContent = text;
    e.bannerSub.textContent = sub;
    e.banner.classList.remove('show');
    void e.banner.offsetWidth; // restart the CSS animation
    e.banner.classList.add('show');
    this.bannerT = 2.2;
  }

  gameOver(title: string, score: number, best: number, isBest: boolean) {
    const e = this.els;
    e.overTitle.textContent = title;
    e.overScore.textContent = score.toLocaleString();
    e.overBest.textContent = isBest && score > 0 ? 'new best' : `best ${best.toLocaleString()}`;
  }
}
