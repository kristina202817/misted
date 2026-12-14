import { config } from './config';

interface Handlers {
  /** The glass is (nearly) steamed up. Once per visit from clean glass. */
  onSteamed(): void;
  /** Fog starts to lift. */
  onLifting(): void;
  /** The glass is completely clear again. */
  onClear(): void;
}

/** How much breath is on the recipient's mirror: 0 = clean glass, 1 = fully steamed. */
export class Breath {
  level = 0;
  private holding = false;
  private sinceRelease = 0;
  private steamed = false;
  private lifting = false;

  constructor(private handlers: Handlers) {}

  hold(): void {
    this.holding = true;
    this.lifting = false;
  }

  release(): void {
    if (!this.holding) return;
    this.holding = false;
    this.sinceRelease = 0;
  }

  update(dt: number): void {
    const { breatheSeconds, lingerSeconds, evaporateSeconds } = config.note;
    if (this.holding) {
      this.level = Math.min(1, this.level + dt / breatheSeconds);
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
