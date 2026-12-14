import { config } from './config';

interface Handlers {
  /** The glass is (nearly) steamed up. Once per visit from clean glass. */
  onSteamed(): void;
  /** Fog starts to lift. */
  onLifting(): void;
  /** The glass is completely clear again. */
  onClear(): void;
}

/** How fast breath of this strength spreads, in full blooms per second. */
const speed = (air: number) => (air * config.breath.bloomSpeed) / config.note.breatheSeconds;

/**
 * How much breath is on the recipient's mirror: 0 = clean glass, 1 = fully steamed.
 * It comes from the button (always full strength) or from the microphone.
 */
export class Breath {
  level = 0;
  private holding = false;
  private sinceRelease = 0;
  private steamed = false;
  private lifting = false;

  constructor(private handlers: Handlers) {}

  hold(): void { this.holding = true; }

  release(): void { this.holding = false; }

  /** air: breath heard by the microphone, 0–1. */
  update(dt: number, air: number): void {
    const { breatheSeconds, lingerSeconds, evaporateSeconds } = config.note;
    const rise = Math.max(this.holding ? 1 / breatheSeconds : 0, speed(air));
    if (rise > 0) {
      this.sinceRelease = 0;
      this.lifting = false;
      this.level = Math.min(1, this.level + dt * rise);
      if (this.level > 0.85 && !this.steamed) {
        this.steamed = true;
        this.handlers.onSteamed();
      }
      return;
    }
    if (!this.level) return;
    this.sinceRelease += dt;
    if (this.sinceRelease < lingerSeconds) return;
    if (!this.lifting) {
      this.lifting = true;
      this.handlers.onLifting();
    }
    this.level = Math.max(0, this.level - dt / evaporateSeconds);
    if (!this.level) {
      this.steamed = this.lifting = false;
      this.handlers.onClear();
    }
  }
}

/** One breath after another on the sender's mirror. Each grows from nothing and stays as fog. */
export class Puffs {
  private level = 0;
  private quiet = 0;

  /** Returns how far the current breath grew this frame, or null. */
  update(dt: number, air: number): { from: number; to: number } | null {
    if (!air) {
      if ((this.quiet += dt) > 0.4) this.level = 0;
      return null;
    }
    this.quiet = 0;
    const from = this.level;
    this.level = Math.min(1, from + dt * speed(air));
    return this.level > from ? { from, to: this.level } : null;
  }
}
