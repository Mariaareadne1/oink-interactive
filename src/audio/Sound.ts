import type { SoundEvent, SoundKind } from '../pig/events';

/**
 * The only sound in OINK is a pig saying oink. It is made on the spot with
 * Web Audio: a soft, nasal buzz with a quick rise and fall in pitch, shaped
 * by two filters so it sounds like a snout. Piglets oink higher and shorter.
 * Every other thing the pigs do (squelching, splashing, snorting) is silent.
 * Quiet by design, with a voice limit, a little random delay so a herd never
 * oinks in unison, and stereo placement from where the pig is on screen.
 * Nothing plays until the first gesture; mute is remembered.
 */

/** Grown-up oinks and piglet squeaks are heard; nothing else is. */
export function isAudible(kind: SoundKind): boolean {
  return kind === 'oink' || kind === 'squeal';
}

const MUTE_KEY = 'oink.muted';
const MAX_VOICES = 6;
const MASTER_GAIN = 0.38;

export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private voices = 0;
  private recordDest: MediaStreamAudioDestinationNode | null = null;
  private lastAt = new Map<SoundKind, number>();
  muted: boolean;
  /** Maps a world position to -1..1 across the screen. */
  panAt: (x: number, z: number) => number = () => 0;

  constructor() {
    this.muted = readMuted();
  }

  /** Call from a user gesture: browsers only let audio start after one. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      this.ctx = new Ctor();
    } catch {
      this.ctx = null;
      return;
    }
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 6;
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : MASTER_GAIN;
    this.master.connect(comp);
    comp.connect(this.ctx.destination);
    this.noise = makeNoise(this.ctx);
  }

  get unlocked(): boolean {
    return this.ctx !== null;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    try {
      localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
    } catch {
      // private mode: the preference just isn't remembered
    }
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(muted ? 0 : MASTER_GAIN, this.ctx.currentTime, 0.05);
  }

  /** An audio track for the recorder (silent when muted). */
  recordStream(): MediaStream | null {
    if (!this.ctx || !this.master) return null;
    if (!this.recordDest) {
      this.recordDest = this.ctx.createMediaStreamDestination();
      this.master.connect(this.recordDest);
    }
    return this.recordDest.stream;
  }

  play(e: SoundEvent): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || this.muted || ctx.state !== 'running') return;
    if (!isAudible(e.sound)) return;
    if (this.voices >= MAX_VOICES) return;
    // the same kind of sound from several pigs at once: thin it out
    const now = ctx.currentTime;
    const last = this.lastAt.get(e.sound) ?? -1;
    if (now - last < 0.06) return;
    this.lastAt.set(e.sound, now);
    const at = now + 0.01 + Math.random() * 0.09;
    const out = ctx.createGain();
    out.gain.value = Math.min(1, e.gain);
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.max(-0.8, Math.min(0.8, this.panAt(e.x, e.z) * 0.8));
    out.connect(pan);
    pan.connect(this.master);
    const len = this.voice(e.sound, e.pitch, at, out);
    this.voices++;
    window.setTimeout(() => {
      this.voices--;
      out.disconnect();
      pan.disconnect();
    }, (at - now + len) * 1000 + 100);
  }

  /** Builds one oink into `out`; returns its length in seconds. */
  private voice(kind: SoundKind, pitch: number, at: number, out: AudioNode): number {
    const v = 0.94 + Math.random() * 0.12;
    const piglet = kind === 'squeal';
    return this.oink(at, out, (piglet ? 1.25 : 1) * 150 * pitch * v, piglet ? 0.16 : 0.2, piglet ? 1.35 : 1.1);
  }

  private env(g: GainNode, at: number, attack: number, hold: number, release: number, peak = 1): void {
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(peak, at + attack);
    g.gain.setValueAtTime(peak, at + attack + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, at + attack + hold + release);
  }

  private noiseSource(at: number, len: number): AudioBufferSourceNode {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    src.start(at, Math.random() * 1.5);
    src.stop(at + len + 0.05);
    return src;
  }

  private formants(input: AudioNode, out: AudioNode, f1: number, f2: number, q: number): void {
    const ctx = this.ctx!;
    for (const [f, g] of [[f1, 1], [f2, 0.55]] as const) {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = f;
      bp.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = g * 2.2;
      input.connect(bp);
      bp.connect(gain);
      gain.connect(out);
    }
  }

  /** A cute oink: a soft nasal buzz that rises then drops, with a whisper of breath. */
  private oink(at: number, out: AudioNode, f0: number, len: number, squeak: number): number {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(f0 * 0.9, at);
    osc.frequency.linearRampToValueAtTime(f0 * 1.15, at + len * 0.35);
    osc.frequency.exponentialRampToValueAtTime(f0 * 0.8, at + len);
    // a gentle flutter in the throat
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 24 + Math.random() * 6;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = f0 * 0.035;
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);
    const g = ctx.createGain();
    this.env(g, at, 0.02, len * 0.4, len * 0.6, 0.5);
    osc.connect(g);
    const nz = this.noiseSource(at, len);
    const ng = ctx.createGain();
    this.env(ng, at, 0.01, len * 0.25, len * 0.5, 0.12);
    nz.connect(ng);
    const mix = ctx.createGain();
    g.connect(mix);
    ng.connect(mix);
    // soften the buzz before the snout filters
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2400 * squeak;
    mix.connect(lp);
    this.formants(lp, out, 560 * squeak, 1350 * squeak, 4);
    osc.start(at);
    lfo.start(at);
    osc.stop(at + len + 0.05);
    lfo.stop(at + len + 0.05);
    return len;
  }

  dispose(): void {
    void this.ctx?.close();
    this.ctx = null;
  }
}

function makeNoise(ctx: AudioContext): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * 2);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let b = 0;
  for (let i = 0; i < len; i++) {
    // slightly pink: softer than white noise
    b = 0.85 * b + 0.15 * (Math.random() * 2 - 1);
    d[i] = b * 2.2;
  }
  return buf;
}

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}
