// Waveform mode: turn any audio buffer into a level.
//
// The whole song is analysed up front (STFT → band energies → spectral-flux onsets), so the
// game can schedule spawns *ahead* of each onset and have enemies materialise on the beat.

export const SPEC_BINS = 24;
export const BAND_NAMES = ['bass', 'low', 'mid', 'high'] as const;

export interface Onset { t: number; band: number; strength: number }

export interface Track {
  name: string;
  buffer: AudioBuffer;
  duration: number;
  hop: number;            // seconds per analysis frame
  frames: number;
  bands: Float32Array[];  // per band, normalised 0..1
  loud: Float32Array;     // smoothed overall loudness 0..1
  spec: Float32Array;     // frames * SPEC_BINS, normalised 0..1, for the visualiser
  onsets: Onset[];        // sorted by t
}

// ─── FFT ─────────────────────────────────────────────────────

function fft(re: Float32Array, im: Float32Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const br = re[b] * cr - im[b] * ci;
        const bi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - br; im[b] = im[a] - bi;
        re[a] += br; im[a] += bi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

function percentile(values: Float32Array, p: number): number {
  const step = Math.max(1, Math.floor(values.length / 4000));
  const sample: number[] = [];
  for (let i = 0; i < values.length; i += step) sample.push(values[i]);
  sample.sort((a, b) => a - b);
  return sample[Math.min(sample.length - 1, Math.floor(p * sample.length))] ?? 0;
}

function normalise(v: Float32Array, lo = 0.05, hi = 0.985) {
  const a = percentile(v, lo), b = percentile(v, hi);
  const span = Math.max(1e-6, b - a);
  for (let i = 0; i < v.length; i++) v[i] = Math.min(1, Math.max(0, (v[i] - a) / span));
}

const yieldUI = () => new Promise(r => setTimeout(r, 0));

// ─── Analysis ────────────────────────────────────────────────

export async function analyzeBuffer(buffer: AudioBuffer, name: string, onProgress?: (f: number) => void): Promise<Track> {
  const ch = buffer.numberOfChannels, len = buffer.length;
  let sr = buffer.sampleRate;
  let sig = new Float32Array(len);
  for (let c = 0; c < ch; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < len; i++) sig[i] += d[i] / ch;
  }
  // Decimate to ~22 kHz: plenty for band energies, halves the work.
  if (sr >= 44000) {
    const h = new Float32Array(len >> 1);
    for (let i = 0; i < h.length; i++) h[i] = (sig[2 * i] + sig[2 * i + 1]) * 0.5;
    sig = h; sr /= 2;
  }

  const N = 1024, HOP = 512;
  const frames = Math.max(8, Math.floor((sig.length - N) / HOP));
  const hop = HOP / sr;
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
  const re = new Float32Array(N), im = new Float32Array(N);
  const binOf = (f: number) => Math.min(N / 2 - 1, Math.max(1, Math.round((f / sr) * N)));

  const bandRanges = [[30, 150], [150, 500], [500, 2500], [2500, 9000]].map(([a, b]) => [binOf(a), binOf(b)]);
  const specRanges: [number, number][] = [];
  for (let i = 0; i < SPEC_BINS; i++) {
    const a = binOf(40 * (10000 / 40) ** (i / SPEC_BINS));
    const b = Math.max(a + 1, binOf(40 * (10000 / 40) ** ((i + 1) / SPEC_BINS)));
    specRanges.push([a, b]);
  }

  const bands = bandRanges.map(() => new Float32Array(frames));
  const loud = new Float32Array(frames);
  const spec = new Float32Array(frames * SPEC_BINS);

  for (let f = 0; f < frames; f++) {
    const off = f * HOP;
    let rms = 0;
    for (let i = 0; i < N; i++) {
      const s = sig[off + i] ?? 0;
      rms += s * s;
      re[i] = s * win[i]; im[i] = 0;
    }
    fft(re, im);
    for (let i = 0; i < N / 2; i++) re[i] = re[i] * re[i] + im[i] * im[i];
    for (let b = 0; b < bandRanges.length; b++) {
      let sum = 0;
      for (let i = bandRanges[b][0]; i <= bandRanges[b][1]; i++) sum += re[i];
      bands[b][f] = Math.log10(1e-10 + sum);
    }
    for (let s = 0; s < SPEC_BINS; s++) {
      let sum = 0;
      const [a, b] = specRanges[s];
      for (let i = a; i < b; i++) sum += re[i];
      spec[f * SPEC_BINS + s] = Math.log10(1e-10 + sum / (b - a));
    }
    loud[f] = Math.log10(1e-10 + rms / N);
    if (f % 600 === 0) { onProgress?.(f / frames); await yieldUI(); }
  }

  for (const b of bands) normalise(b);
  normalise(loud, 0.1, 0.98);
  // Spectrum: normalise per bin so highs are visible next to the bass.
  const col = new Float32Array(frames);
  for (let s = 0; s < SPEC_BINS; s++) {
    for (let f = 0; f < frames; f++) col[f] = spec[f * SPEC_BINS + s];
    normalise(col, 0.1, 0.995);
    for (let f = 0; f < frames; f++) spec[f * SPEC_BINS + s] = col[f];
  }
  // Loudness: smooth with a ~0.4 s window so it reads as "section intensity".
  const smooth = new Float32Array(frames);
  const k = 1 - Math.exp(-hop / 0.4);
  let acc = loud[0];
  for (let f = 0; f < frames; f++) { acc += (loud[f] - acc) * k; smooth[f] = acc; }
  acc = smooth[frames - 1];
  for (let f = frames - 1; f >= 0; f--) { acc += (smooth[f] - acc) * k; smooth[f] = acc; }

  // Onsets: half-wave-rectified flux per band, adaptive threshold, peak picking, min gap.
  const onsets: Onset[] = [];
  const minGap = [0.16, 0.2, 0.22, 0.11];
  const W = Math.max(4, Math.round(0.35 / hop));
  for (let b = 0; b < bands.length; b++) {
    const v = bands[b];
    const flux = new Float32Array(frames);
    for (let f = 2; f < frames; f++) flux[f] = Math.max(0, v[f] - Math.max(v[f - 1], v[f - 2] * 0.98));
    // Prefix sums for O(1) local means.
    const pre = new Float64Array(frames + 1);
    for (let f = 0; f < frames; f++) pre[f + 1] = pre[f] + flux[f];
    let last = -1e9;
    for (let f = 2; f < frames - 1; f++) {
      const lo = Math.max(0, f - W), hi = Math.min(frames, f + W + 1);
      const mean = (pre[hi] - pre[lo]) / (hi - lo);
      const thr = mean * 1.7 + 0.05;
      const x = flux[f];
      if (x > thr && x >= flux[f - 1] && x >= flux[f + 1]) {
        const t = f * hop;
        if (t - last >= minGap[b]) {
          onsets.push({ t, band: b, strength: Math.min(1, x * 2.5) });
          last = t;
        }
      }
    }
  }
  onsets.sort((a, b) => a.t - b.t);
  onProgress?.(1);

  return { name, buffer, duration: buffer.duration, hop, frames, bands, loud: smooth, spec, onsets };
}

export async function decodeFile(ctx: BaseAudioContext, file: File): Promise<AudioBuffer> {
  return ctx.decodeAudioData(await file.arrayBuffer());
}

// ─── Demo track ──────────────────────────────────────────────
// A two-minute procedural 128 bpm track in A minor, rendered offline, so Waveform mode
// works with zero assets. It runs through exactly the same analysis as an uploaded file.

const BPM = 128, BEAT = 60 / BPM, BAR = BEAT * 4, BARS = 64, CHUNK_BARS = 4, TAIL = 2.5;

// Rendered in independent 4-bar chunks and summed: one OfflineAudioContext holding every
// scheduled node walks all of them each render quantum, which took over a minute.
export async function generateDemo(sampleRate = 44100): Promise<AudioBuffer> {
  const total = Math.ceil((BARS * BAR + TAIL) * sampleRate);
  const out = new AudioBuffer({ length: total, numberOfChannels: 2, sampleRate });
  const jobs: Promise<void>[] = [];
  for (let b0 = 0; b0 < BARS; b0 += CHUNK_BARS) {
    jobs.push(renderBars(b0, Math.min(BARS, b0 + CHUNK_BARS), sampleRate).then(buf => {
      const off = Math.round(b0 * BAR * sampleRate);
      for (let c = 0; c < 2; c++) {
        const src = buf.getChannelData(c), dst = out.getChannelData(c);
        const n = Math.min(src.length, total - off);
        for (let i = 0; i < n; i++) dst[off + i] += src[i];
      }
    }));
  }
  await Promise.all(jobs);
  return out;
}

async function renderBars(b0: number, b1: number, sampleRate: number): Promise<AudioBuffer> {
  const beat = BEAT, barLen = BAR, s16 = beat / 4;
  const T0 = b0 * barLen;
  const ctx = new OfflineAudioContext(2, Math.ceil(((b1 - b0) * barLen + TAIL) * sampleRate), sampleRate);

  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16; comp.ratio.value = 4; comp.attack.value = 0.005; comp.release.value = 0.12;
  const master = ctx.createGain();
  master.gain.value = 0.7;
  master.connect(comp).connect(ctx.destination);

  const delay = ctx.createDelay(1);
  delay.delayTime.value = beat * 0.75;
  const fb = ctx.createGain(); fb.gain.value = 0.32;
  const wet = ctx.createGain(); wet.gain.value = 0.28;
  delay.connect(fb).connect(delay);
  delay.connect(wet).connect(master);

  const noise = ctx.createBuffer(1, sampleRate, sampleRate);
  const nd = noise.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

  const mtof = (m: number) => 440 * 2 ** ((m - 69) / 12);

  const env = (g: GainNode, t: number, peak: number, attack: number, decay: number) => {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  };

  const kick = (t: number, v = 1) => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(160, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    env(g, t, 1.0 * v, 0.002, 0.38);
    o.connect(g).connect(master);
    o.start(t); o.stop(t + 0.45);
  };

  const noiseHit = (t: number, type: BiquadFilterType, freq: number, q: number, peak: number, decay: number, send = 0) => {
    const s = ctx.createBufferSource(); s.buffer = noise;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    env(g, t, peak, 0.002, decay);
    s.connect(f).connect(g).connect(master);
    if (send) { const sg = ctx.createGain(); sg.gain.value = send; g.connect(sg).connect(delay); }
    s.start(t, Math.random() * 0.5); s.stop(t + decay + 0.05);
  };

  const synth = (t: number, midi: number, len: number, type: OscillatorType, peak: number, cutoff: number, send = 0, detune = 0) => {
    const g = ctx.createGain();
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass'; f.Q.value = 6;
    f.frequency.setValueAtTime(cutoff, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(120, cutoff * 0.25), t + len);
    env(g, t, peak, 0.005, len);
    f.connect(g).connect(master);
    if (send) { const sg = ctx.createGain(); sg.gain.value = send; g.connect(sg).connect(delay); }
    for (const d of detune ? [-detune, detune] : [0]) {
      const o = ctx.createOscillator();
      o.type = type; o.frequency.value = mtof(midi); o.detune.value = d;
      o.connect(f); o.start(t); o.stop(t + len + 0.05);
    }
  };

  const pad = (t: number, notes: number[], len: number, peak: number) => {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + len * 0.4);
    g.gain.linearRampToValueAtTime(0.0001, t + len);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1400;
    f.connect(g).connect(master);
    for (const n of notes) for (const d of [-9, 9]) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = mtof(n); o.detune.value = d;
      o.connect(f); o.start(t); o.stop(t + len + 0.05);
    }
  };

  const riser = (t: number, len: number) => {
    const s = ctx.createBufferSource(); s.buffer = noise; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 3;
    f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(9000, t + len);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35, t + len);
    s.connect(f).connect(g).connect(master);
    s.start(t); s.stop(t + len);
  };

  // i – VI – III – VII in A minor, two bars each.
  const prog: { root: number; third: number }[] = [
    { root: 45, third: 3 }, { root: 41, third: 4 }, { root: 48, third: 4 }, { root: 43, third: 4 },
  ];

  for (let bar = b0; bar < b1; bar++) {
    const t0 = bar * barLen - T0;
    const chord = prog[Math.floor(bar / 2) % 4];
    const tones = [0, chord.third, 7, 12];
    const sec =
      bar < 8 ? 'intro' : bar < 16 ? 'build' : bar < 24 ? 'groove' : bar < 32 ? 'break'
      : bar < 48 ? 'drop' : bar < 52 ? 'break2' : bar < 62 ? 'drop2' : 'outro';
    const drop = sec === 'drop' || sec === 'drop2';
    const hasKick = sec !== 'break' && sec !== 'break2' && !(sec === 'outro' && bar > 62);

    if (sec === 'intro' || sec === 'break' || sec === 'break2') {
      if (bar % 2 === 0) pad(t0, tones.slice(0, 3).map(x => chord.root + 12 + x), barLen * 2, sec === 'intro' ? 0.05 : 0.09);
    }
    if (bar === 30 || bar === 50) riser(t0, barLen * 2);
    if (bar === 32 || bar === 52 || bar === 16) noiseHit(t0, 'highpass', 5000, 0.7, 0.4, 1.8);

    for (let s = 0; s < 16; s++) {
      const t = t0 + s * s16;
      if (hasKick && s % 4 === 0) kick(t, drop ? 1 : 0.85);
      if ((sec === 'groove' || drop) && (s === 4 || s === 12)) noiseHit(t, 'bandpass', 1600, 0.9, 0.55, 0.16, 0.15);
      if (sec !== 'intro' && sec !== 'break' && s % 4 === 2) noiseHit(t, 'highpass', 8500, 0.8, 0.22, 0.12);
      if (drop && s % 2 === 1) noiseHit(t, 'highpass', 10000, 0.8, 0.08, 0.035);
      if (sec === 'intro' && bar >= 4 && s % 4 === 2) noiseHit(t, 'highpass', 9000, 0.8, 0.1, 0.05);

      if ((sec === 'build' || sec === 'groove' || drop) && s % 4 === 2) synth(t, chord.root - 12, s16 * 1.8, 'sawtooth', 0.28, 900);
      if (drop && s % 4 === 3) synth(t, chord.root, s16 * 0.9, 'sawtooth', 0.18, 1400);

      if (sec === 'groove' || drop) {
        const step = s % 4 + (s >= 8 ? 1 : 0);
        const note = chord.root + 24 + tones[step % 4] + (step >= 4 ? 12 : 0);
        synth(t, note, s16 * 0.9, 'square', drop ? 0.06 : 0.035, drop ? 3200 : 2000, 0.6, 7);
      }
      if (sec === 'break2' && s % 2 === 0) synth(t, chord.root + 24 + tones[(s / 2) % 4], s16 * 1.6, 'triangle', 0.08, 2500, 0.7);
    }
  }
  if (b1 === BARS) {
    kick(BARS * barLen - T0, 1);
    noiseHit(BARS * barLen - T0, 'highpass', 4000, 0.7, 0.5, 2.2);
  }

  return ctx.startRendering();
}

// ─── Playback ────────────────────────────────────────────────

export class MusicPlayer {
  private src: AudioBufferSourceNode | null = null;
  private gain: GainNode | null = null;
  private startAt = 0;

  constructor(private getCtx: () => AudioContext | null) {}

  play(track: Track) {
    this.stop();
    const ctx = this.getCtx();
    if (!ctx) return;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0.85;
    this.gain.connect(ctx.destination);
    this.src = ctx.createBufferSource();
    this.src.buffer = track.buffer;
    this.src.connect(this.gain);
    this.startAt = ctx.currentTime + 0.2;
    this.src.start(this.startAt);
  }

  stop() {
    try { this.src?.stop(); } catch { /* not started */ }
    this.src?.disconnect();
    this.gain?.disconnect();
    this.src = null; this.gain = null;
  }

  /** Song position in seconds; driven by the audio clock so it stays in sync through pauses. */
  time(): number {
    const ctx = this.getCtx();
    return ctx && this.src ? ctx.currentTime - this.startAt : 0;
  }
}
