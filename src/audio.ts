// Tiny synthesized SFX bank. No assets; everything is oscillators and a noise
// buffer, on ygg-engine/audio's synth.
import { createSynth } from 'ygg-engine/audio';

export class Sfx {
  private synth = createSynth({ buses: { sfx: 0.5 } });

  get muted() { return this.synth.muted; }
  set muted(v: boolean) { this.synth.muted = v; }
  get context(): AudioContext | null { return this.synth.context; }
  suspend() { this.synth.suspend(); }
  resume() { this.synth.resume(); }
  unlock() { this.synth.unlock(); }

  private gate(name: string, minGap: number) { return this.synth.gate(name, minGap); }
  private tone(type: OscillatorType, f0: number, f1: number, dur: number, gain: number) {
    this.synth.tone('sfx', type, f0, f1, dur, gain);
  }
  private hiss(f0: number, f1: number, dur: number, gain: number) {
    this.synth.noise('sfx', { f0, f1, dur, gain, rate: 0.6 + Math.random() * 0.8 });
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
