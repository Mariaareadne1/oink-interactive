import type { SoundEvent, SoundKind } from '../pig/events';

/**
 * Procedural farmyard sounds, all made on the spot with Web Audio: oinks and
 * snorts are pitched buzz and breath through two formant filters (piglets
 * higher and squeakier), squelches are filtered noise sweeping down with a
 * low gloop, plops are a falling sine. Quiet by design, with a voice limit,
 * a little random delay so a herd never speaks in unison, and stereo
 * placement from where the pig is on screen. Nothing plays until the first
 * gesture; mute is remembered.
 */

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

  /** Builds one sound into `out`; returns its length in seconds. */
  private voice(kind: SoundKind, pitch: number, at: number, out: AudioNode): number {
    const v = 0.92 + Math.random() * 0.16;
    switch (kind) {
      case 'oink': return this.grunt(at, out, 118 * pitch * v, 0.26, 1, 0.35);
      case 'squeal': return this.grunt(at, out, 300 * pitch * v, 0.32, 1.6, 0.12);
      case 'snort': return this.snort(at, out, pitch * v);
      case 'squelch': return this.squelch(at, out, v);
      case 'plop': return this.plop(at, out, v);
      case 'snuffle': return this.snuffle(at, out, pitch * v);
      case 'sigh': return this.sigh(at, out, pitch * v);
      case 'splash': return this.splash(at, out);
      case 'pop': return this.blip(at, out, v);
    }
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

  /** An oink: a nasal buzz with a little pitch dip, breath mixed in. */
  private grunt(at: number, out: AudioNode, f0: number, len: number, squeak: number, breath: number): number {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(f0 * 0.92, at);
    osc.frequency.linearRampToValueAtTime(f0 * 1.08, at + len * 0.3);
    osc.frequency.exponentialRampToValueAtTime(f0 * 0.75, at + len);
    // a rough flutter
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 28 + Math.random() * 10;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = f0 * 0.06;
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);
    const g = ctx.createGain();
    this.env(g, at, 0.02, len * 0.45, len * 0.55, 0.5);
    osc.connect(g);
    const nz = this.noiseSource(at, len);
    const ng = ctx.createGain();
    this.env(ng, at, 0.01, len * 0.3, len * 0.6, breath);
    nz.connect(ng);
    const mix = ctx.createGain();
    g.connect(mix);
    ng.connect(mix);
    this.formants(mix, out, 520 * squeak, 1250 * squeak, 4);
    osc.start(at);
    lfo.start(at);
    osc.stop(at + len + 0.05);
    lfo.stop(at + len + 0.05);
    return len;
  }

  /** A snort: two short wet bursts of breath through the nose. */
  private snort(at: number, out: AudioNode, pitch: number): number {
    const ctx = this.ctx!;
    for (let i = 0; i < 2; i++) {
      const t = at + i * 0.13;
      const nz = this.noiseSource(t, 0.12);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(380 * pitch, t);
      bp.frequency.linearRampToValueAtTime(620 * pitch, t + 0.1);
      bp.Q.value = 3;
      const g = ctx.createGain();
      this.env(g, t, 0.008, 0.03, 0.08, i === 0 ? 1.4 : 1);
      nz.connect(bp);
      bp.connect(g);
      g.connect(out);
    }
    return 0.32;
  }

  /** A squelch: mud letting go of a trotter. */
  private squelch(at: number, out: AudioNode, v: number): number {
    const ctx = this.ctx!;
    const len = 0.22 * v;
    const nz = this.noiseSource(at, len);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 6;
    bp.frequency.setValueAtTime(950 * v, at);
    bp.frequency.exponentialRampToValueAtTime(220, at + len);
    const g = ctx.createGain();
    this.env(g, at, 0.01, len * 0.3, len * 0.7, 1.5);
    nz.connect(bp);
    bp.connect(g);
    g.connect(out);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(260 * v, at);
    osc.frequency.exponentialRampToValueAtTime(90, at + len);
    const og = ctx.createGain();
    this.env(og, at + 0.02, 0.01, 0.03, len * 0.6, 0.35);
    osc.connect(og);
    og.connect(out);
    osc.start(at);
    osc.stop(at + len + 0.1);
    return len + 0.1;
  }

  private plop(at: number, out: AudioNode, v: number): number {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(320 * v, at);
    osc.frequency.exponentialRampToValueAtTime(70, at + 0.18);
    const g = ctx.createGain();
    this.env(g, at, 0.004, 0.02, 0.2, 0.9);
    osc.connect(g);
    g.connect(out);
    osc.start(at);
    osc.stop(at + 0.3);
    this.squelch(at + 0.03, out, 0.8 * v);
    return 0.4;
  }

  private snuffle(at: number, out: AudioNode, pitch: number): number {
    const ctx = this.ctx!;
    for (let i = 0; i < 3; i++) {
      const t = at + i * 0.09 + Math.random() * 0.02;
      const nz = this.noiseSource(t, 0.06);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1400 * pitch;
      bp.Q.value = 2.5;
      const g = ctx.createGain();
      this.env(g, t, 0.005, 0.015, 0.05, 0.8);
      nz.connect(bp);
      bp.connect(g);
      g.connect(out);
    }
    return 0.35;
  }

  /** A contented sigh (settling down for a nap). */
  private sigh(at: number, out: AudioNode, pitch: number): number {
    const ctx = this.ctx!;
    const len = 0.9;
    const nz = this.noiseSource(at, len);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900 * pitch, at);
    lp.frequency.linearRampToValueAtTime(350 * pitch, at + len);
    const g = ctx.createGain();
    this.env(g, at, 0.25, 0.15, 0.5, 0.7);
    nz.connect(lp);
    lp.connect(g);
    g.connect(out);
    return len;
  }

  private splash(at: number, out: AudioNode): number {
    const ctx = this.ctx!;
    const nz = this.noiseSource(at, 0.3);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1800;
    const g = ctx.createGain();
    this.env(g, at, 0.005, 0.04, 0.25, 0.6);
    nz.connect(hp);
    hp.connect(g);
    g.connect(out);
    return 0.32;
  }

  private blip(at: number, out: AudioNode, v: number): number {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520 * v, at);
    osc.frequency.exponentialRampToValueAtTime(880 * v, at + 0.08);
    const g = ctx.createGain();
    this.env(g, at, 0.004, 0.03, 0.1, 0.4);
    osc.connect(g);
    g.connect(out);
    osc.start(at);
    osc.stop(at + 0.2);
    return 0.2;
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
