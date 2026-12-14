import { config } from './config';

export interface MicReading {
  state: 'off' | 'calibrating' | 'listening';
  /** Smoothed breath intensity, 0–1. This is all the rest of the app uses. */
  intensity: number;
  /** Loudness of the low band above the room's noise floor, dB. */
  loudness: number;
  /** 0 = pure tones, towards 1 = noise. */
  flatness: number;
  /** Share of the energy below 1.5 kHz. */
  lowShare: number;
  /** How clear a pitch there is, or was a moment ago: 0 = none, 1 = a steady note. */
  pitch: number;
}

const LOW = [90, 1500] as const;
const ALL = [90, 8000] as const;
/** Where flatness is judged: voices and instruments show their harmonics here. */
const TONAL = [150, 3000] as const;
/** Quieter than this is digital silence, not a room. */
const QUIETEST = -85;
/** The floor creeps up this fast (dB/s), so a fan that starts later stops counting as breath. */
const FLOOR_RISE = 1.2;

const clamp = (t: number) => Math.min(1, Math.max(0, t));
const ramp = (a: number, b: number, t: number) => { const k = clamp((t - a) / (b - a)); return k * k * (3 - 2 * k); };

/**
 * Listens for breath. Each frame looks at the spectrum of the last 20 ms, right here in the
 * page, keeps a few numbers and forgets the sound. Nothing is recorded or sent.
 *
 * Breath is noise: loud, low and without pitch. Speech and music have harmonics, which show
 * up as peaks in the spectrum and make it less flat, and a pitch that repeats in the wave.
 */
export class Mic {
  readonly reading: MicReading = { state: 'off', intensity: 0, loudness: 0, flatness: 0, lowShare: 0, pitch: 0 };
  private context: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private bins = new Float32Array(0);
  private wave = new Float32Array(0);
  private voiced = 0;
  /** Shape of the spectrum, averaged over a few frames regardless of their loudness. */
  private power = new Float64Array(0);
  private heard = 0;
  private samples: number[] = [];
  private floor = -60;
  private sustained = 0;

  constructor(private onLost: () => void) {
    const wake = () => {
      if (!document.hidden && this.analyser && this.context?.state !== 'running') void this.context?.resume().catch(() => {});
    };
    document.addEventListener('visibilitychange', wake);
    document.addEventListener('pointerdown', wake);
  }

  /** Call inside the tap: iOS only lets audio start from a user gesture. */
  unlock(): void {
    if (this.context || typeof AudioContext === 'undefined') return;
    this.context = new AudioContext();
    void this.context.resume().catch(() => {});
  }

  /** Starts listening. Without a track, the mic stays off. */
  listen(track: MediaStreamTrack | null): boolean {
    if (!track || !this.context) {
      void this.context?.close().catch(() => {});
      this.context = null;
      return false;
    }
    const { context } = this;
    this.analyser = context.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0; // averaged below, independent of frame rate
    this.bins = new Float32Array(this.analyser.frequencyBinCount);
    this.wave = new Float32Array(this.analyser.fftSize);
    this.power = new Float64Array(this.analyser.frequencyBinCount);
    this.source = context.createMediaStreamSource(new MediaStream([track]));
    this.source.connect(this.analyser); // and nowhere else: never to the speakers
    track.addEventListener('ended', () => this.stop());
    void context.resume().catch(() => {});
    this.reading.state = 'calibrating';
    this.heard = 0;
    this.samples = [];
    return true;
  }

  private stop(): void {
    this.source?.disconnect();
    this.source = this.analyser = null;
    void this.context?.close().catch(() => {});
    this.context = null;
    Object.assign(this.reading, { state: 'off', intensity: 0, loudness: 0 });
    this.onLost();
  }

  update(dt: number): void {
    const { analyser, context, reading, bins, power } = this;
    if (!analyser || !context || context.state !== 'running' || dt <= 0) {
      reading.intensity = 0;
      return;
    }
    const { breath } = config;
    analyser.getFloatFrequencyData(bins);
    analyser.getFloatTimeDomainData(this.wave);
    const now = (i: number) => 10 ** (Math.max(-160, bins[i]) / 10);
    const loud = this.energy(LOW, now);
    const db = 10 * Math.log10(loud + 1e-16);
    if (db < -120) return; // the stream hasn't really started yet
    const blend = this.heard ? 1 - Math.exp(-dt / 0.06) : 1;
    const total = this.energy(ALL, now) + 1e-16;
    for (let i = 0; i < bins.length; i++) power[i] += (now(i) / total - power[i]) * blend;
    this.heard += dt;
    reading.flatness = this.flatness();
    reading.lowShare = this.energy(LOW) / (this.energy(ALL) + 1e-16);
    // Consonants between voiced sounds are noise too, so a pitch is remembered for a moment.
    this.voiced += (this.pitch() - this.voiced) * blend;
    reading.pitch = Math.max(this.voiced, reading.pitch - dt * 0.8);

    if (reading.state === 'calibrating') {
      this.samples.push(db);
      if (this.heard < breath.calibrateSeconds) return;
      this.samples.sort((a, b) => a - b);
      this.floor = Math.max(QUIETEST, this.samples[Math.floor(this.samples.length * 0.6)]);
      reading.state = 'listening';
    }
    if (db < this.floor) this.floor = Math.max(QUIETEST, this.floor + (db - this.floor) * Math.min(1, dt * 1.5));
    else this.floor += FLOOR_RISE * Math.min(dt, 0.1);
    reading.loudness = db - this.floor;

    const over = reading.loudness - breath.threshold;
    const noisy = ramp(breath.flatness - 0.08, breath.flatness + 0.08, reading.flatness);
    const deep = ramp(breath.lowShare - 0.12, breath.lowShare + 0.12, reading.lowShare);
    const unvoiced = 1 - ramp(breath.pitch - 0.06, breath.pitch + 0.06, reading.pitch);
    const likely = over > 0 ? noisy * deep * unvoiced : 0;
    // Short dips are part of breathing; short bursts (a knock, a "p") are not breath.
    if (likely > 0.5) this.sustained = Math.min(breath.sustainSeconds + 0.08, this.sustained + dt);
    else this.sustained = Math.max(0, this.sustained - dt * 2);
    const goal = this.sustained >= breath.sustainSeconds
      ? clamp((0.25 + (0.75 * over) / 28) * breath.sensitivity) * likely
      : 0;
    reading.intensity += (goal - reading.intensity) * (1 - Math.exp(-dt / (goal > reading.intensity ? 0.12 : 0.22)));
    if (reading.intensity < 0.01) reading.intensity = 0;
  }

  private range([from, to]: readonly [number, number]): [number, number] {
    const hz = this.context!.sampleRate / 1024;
    return [Math.max(1, Math.round(from / hz)), Math.min(this.power.length - 1, Math.round(to / hz))];
  }

  private energy(band: readonly [number, number], at = (i: number) => this.power[i]): number {
    const [a, b] = this.range(band);
    let sum = 0;
    for (let i = a; i <= b; i++) sum += at(i);
    return sum;
  }

  /** Strongest repetition of the wave between 85 and 400 Hz, the range of voices. */
  private pitch(): number {
    const { wave } = this;
    const every = 4;
    const n = Math.floor(wave.length / every);
    const x = new Float32Array(n);
    let mean = 0;
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < every; k++) x[i] += wave[i * every + k];
      mean += x[i] / n;
    }
    for (let i = 0; i < n; i++) x[i] -= mean;
    const rate = this.context!.sampleRate / every;
    let best = 0;
    for (let lag = Math.round(rate / 400); lag <= Math.min(n * 0.6, rate / 85); lag++) {
      let ab = 0, aa = 0, bb = 0;
      for (let i = 0; i + lag < n; i++) {
        ab += x[i] * x[i + lag];
        aa += x[i] * x[i];
        bb += x[i + lag] * x[i + lag];
      }
      best = Math.max(best, ab / Math.sqrt(aa * bb + 1e-20));
    }
    return best;
  }

  /**
   * Spectral flatness after removing the overall slope. Breath fades towards high
   * frequencies, which plain flatness would mistake for a tone.
   */
  private flatness(): number {
    const [a, b] = this.range(TONAL);
    const n = b - a + 1;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = a; i <= b; i++) {
      const x = Math.log(i);
      const y = Math.log(this.power[i] + 1e-16);
      sx += x; sy += y; sxx += x * x; sxy += x * y;
    }
    const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx || 1);
    const base = (sy - slope * sx) / n;
    let mean = 0;
    for (let i = a; i <= b; i++) mean += Math.exp(Math.log(this.power[i] + 1e-16) - base - slope * Math.log(i));
    return n / mean; // the logs average to zero around the line, so the geometric mean is 1
  }
}
