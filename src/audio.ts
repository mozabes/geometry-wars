// Tiny synthesized SFX bank. No assets; everything is oscillators and a noise buffer.
export class Sfx {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private last = new Map<string, number>();
  muted = false;

  get context(): AudioContext | null { return this.ctx; }
  suspend() { void this.ctx?.suspend(); }
  resume() { void this.ctx?.resume(); }

  unlock() {
    if (this.ctx) { void this.ctx.resume(); return; }
    try {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      const comp = this.ctx.createDynamicsCompressor();
      this.master.connect(comp).connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    } catch { this.ctx = null; }
  }

  private gate(name: string, minGap: number): AudioContext | null {
    const ctx = this.ctx;
    if (!ctx || this.muted) return null;
    const t = ctx.currentTime;
    if (t - (this.last.get(name) ?? -1) < minGap) return null;
    this.last.set(name, t);
    return ctx;
  }

  private tone(type: OscillatorType, f0: number, f1: number, dur: number, gain: number) {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  private hiss(f0: number, f1: number, dur: number, gain: number) {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    s.playbackRate.value = 0.6 + Math.random() * 0.8;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(f0, t);
    lp.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(lp).connect(g).connect(this.master);
    s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
  }

  shoot() { if (this.gate('shoot', 0.07)) this.tone('square', 1100 + Math.random() * 200, 380, 0.06, 0.025); }
  hit() { if (this.gate('hit', 0.03)) this.tone('triangle', 520, 300, 0.05, 0.04); }
  explode(size = 1) {
    if (!this.gate('explode', 0.025)) return;
    this.hiss(3500 * size, 120, 0.25 + 0.3 * size, 0.22 * Math.min(size, 2));
    this.tone('sine', 140 * (1.5 - size * 0.3), 35, 0.25 + 0.2 * size, 0.18 * Math.min(size, 2));
  }
  pickup() { if (this.gate('pickup', 0.03)) this.tone('sine', 1500 + Math.random() * 400, 2600, 0.07, 0.035); }
  spawn() { if (this.gate('spawn', 0.12)) this.tone('triangle', 220, 440, 0.15, 0.03); }
  pulse() { if (this.gate('pulse', 0.1)) { this.tone('sine', 90, 40, 0.5, 0.25); this.hiss(600, 80, 0.4, 0.08); } }
  bomb() { if (this.gate('bomb', 0.2)) { this.tone('sine', 70, 25, 1.4, 0.5); this.hiss(5000, 60, 1.6, 0.4); } }
  death() { if (this.gate('death', 0.5)) { this.tone('sawtooth', 600, 30, 1.6, 0.18); this.hiss(8000, 50, 2.0, 0.45); } }
  surge() { if (this.gate('surge', 1)) { this.tone('square', 110, 220, 0.6, 0.06); this.tone('square', 165, 330, 0.6, 0.04); } }
  rail() { if (this.gate('rail', 0.1)) { this.tone('sawtooth', 2600, 60, 0.3, 0.06); this.hiss(9000, 400, 0.25, 0.1); } }
  zap() { if (this.gate('zap', 0.06)) { this.tone('square', 1700 + Math.random() * 700, 260, 0.07, 0.025); this.hiss(12000, 2500, 0.07, 0.06); } }
  missile() { if (this.gate('missile', 0.12)) this.tone('triangle', 260, 900, 0.12, 0.03); }
  bounce() { if (this.gate('bounce', 0.05)) this.tone('sine', 1000, 650, 0.04, 0.02); }
  powerup() { if (this.gate('powerup', 0.3)) { this.tone('triangle', 440, 1760, 0.3, 0.08); this.tone('sine', 660, 2640, 0.3, 0.05); } }
  detonate() { if (this.gate('detonate', 0.05)) { this.tone('sine', 220, 45, 0.6, 0.3); this.hiss(6000, 90, 0.6, 0.28); this.tone('triangle', 880, 1760, 0.15, 0.05); } }
  extra() { if (this.gate('extra', 0.5)) { this.tone('triangle', 660, 1320, 0.25, 0.08); } }
}
