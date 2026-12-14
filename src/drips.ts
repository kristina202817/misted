import { config } from './config';
import { DROP_STRIDE, recenter, type Segment } from './types';

/** Loose water on the glass: beads along stroke edges and drops that run down. */

interface Bead {
  x: number; y: number; r: number;
  stretch: number; seed: number;
  age: number; life: number;
  /** Seconds since "Wipe all" dismissed it, or -1. */
  fading: number;
}

interface Drip {
  x: number; y: number; r: number; seed: number;
  /** Seconds until it starts gathering. */
  delay: number;
  gather: number; gatherFor: number;
  v: number; travelled: number; length: number;
  pause: number;
  trailX: number; trailY: number;
}

/** A point on a stroke; d is the distance along it. */
interface TrackPoint { x: number; y: number; r: number; d: number }

const CELL = 4;
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const smooth = (t: number) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

export class Drips {
  private beads: Bead[] = [];
  private drips: Drip[] = [];
  private tracks = new Map<number, TrackPoint[]>();
  private width = 1;
  private height = 1;
  private now = 0;
  /** Coarse grid of when each cell was last wiped, so beads avoid clear glass. */
  private wipedAt = new Float32Array(1);
  private cols = 1;
  private packed = new Float32Array((config.wet.maxBeads + 64) * DROP_STRIDE);

  constructor(private emitTrail: (segment: Segment) => void) {}

  resize(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    const { dx, dy } = recenter(this.width, this.height, width, height);
    for (const b of this.beads) { b.x += dx; b.y += dy; }
    for (const d of this.drips) { d.x += dx; d.y += dy; d.trailX += dx; d.trailY += dy; }
    this.tracks.clear();
    this.width = width;
    this.height = height;
    this.cols = Math.ceil(width / CELL) + 1;
    this.wipedAt = new Float32Array(this.cols * (Math.ceil(height / CELL) + 1)).fill(-1e6);
  }

  /** The finger moved along this segment. */
  wipe(id: number, s: Segment): void {
    this.sweep(s);
    const dx = s.bx - s.ax;
    const dy = s.by - s.ay;
    const length = Math.hypot(dx, dy);
    const { wet } = config;

    if (length > 0.01) {
      const expected = (length / 100) * wet.beadsPer100px;
      let count = Math.floor(expected) + (Math.random() < expected % 1 ? 1 : 0);
      while (count-- > 0) {
        const t = Math.random();
        const side = Math.random() < 0.5 ? -1 : 1;
        const off = (s.ra + (s.rb - s.ra) * t) * rand(0.84, 1.06) * side;
        const x = s.ax + dx * t - (dy / length) * off;
        const y = s.ay + dy * t + (dx / length) * off;
        if (this.recentlyWiped(x, y)) continue;
        this.addBead(x, y, wet.beadMin + (wet.beadMax - wet.beadMin) * Math.random() ** 3);
      }
    }

    let track = this.tracks.get(id);
    if (!track) this.tracks.set(id, (track = [{ x: s.ax, y: s.ay, r: s.ra, d: 0 }]));
    const d = track[track.length - 1].d + length;
    track.push({ x: s.bx, y: s.by, r: s.rb, d });
    // Long continuous handwriting starts dripping before the finger lifts.
    if (d > 520) {
      this.startDrips(track);
      this.tracks.delete(id);
    }
  }

  endStroke(id: number): void {
    const track = this.tracks.get(id);
    if (track) this.startDrips(track);
    this.tracks.delete(id);
  }

  dismissAll(): void {
    for (const d of this.drips) if (d.gather > 0) this.beads.push(this.toBead(d));
    this.drips = [];
    for (const b of this.beads) if (b.fading < 0) b.fading = 0;
    this.tracks.clear();
    this.wipedAt.fill(-1e6);
  }

  update(realDt: number): void {
    this.now += realDt;
    this.updateBeads(realDt);
    const dt = Math.min(realDt, 0.05);
    this.drips = this.drips.filter((d) => this.updateDrip(d, dt));
  }

  /** Packs every visible drop for the renderer. */
  pack(): { drops: Float32Array; dropCount: number } {
    const { packed } = this;
    let n = 0;
    const push = (x: number, y: number, r: number, stretch: number, alpha: number, seed: number) => {
      const o = n * DROP_STRIDE;
      if (o + DROP_STRIDE > packed.length) return;
      packed[o] = x; packed[o + 1] = y; packed[o + 2] = r;
      packed[o + 3] = stretch; packed[o + 4] = alpha; packed[o + 5] = seed;
      n++;
    };
    for (const b of this.beads) {
      const out = b.fading >= 0 ? 1 - smooth(b.fading / config.refog.wipeAllSeconds) : 1;
      const alive = smooth(b.age / 0.35) * (1 - smooth((b.age / b.life - 0.7) / 0.3)) * out;
      if (alive > 0.02) push(b.x, b.y, b.r * (0.35 + 0.65 * alive), b.stretch, Math.min(1, alive * 2), b.seed);
    }
    for (const d of this.drips) {
      if (d.delay > 0) continue;
      const g = smooth(d.gather / d.gatherFor);
      const stretch = 1 + 0.16 * g + Math.min(0.6, d.v / 130);
      push(d.x, d.y + d.r * 0.5 * g, this.dripRadius(d) * (0.25 + 0.75 * g), stretch, Math.min(1, g * 3), d.seed);
    }
    return { drops: packed, dropCount: n };
  }

  private addBead(x: number, y: number, r: number, stretch = rand(0.95, 1.15)): void {
    if (this.beads.length >= config.wet.maxBeads) this.beads.shift();
    const life = config.refog.seconds * rand(0.6, 1.1);
    this.beads.push({ x, y, r, stretch, seed: Math.random(), age: 0, life, fading: -1 });
  }

  private toBead(d: Drip): Bead {
    return {
      x: d.x, y: d.y + d.r * 0.5, r: this.dripRadius(d) * smooth(d.gather / d.gatherFor), stretch: 1.16,
      seed: d.seed, age: 1, life: config.refog.seconds * rand(0.8, 1.2), fading: -1,
    };
  }

  private updateBeads(dt: number): void {
    this.beads = this.beads.filter((b) => {
      b.age += dt;
      if (b.fading >= 0) b.fading += dt;
      return b.age < b.life && b.fading < config.refog.wipeAllSeconds;
    });
  }

  /** The finger takes loose water with it, and marks the glass as wiped. */
  private sweep(s: Segment): void {
    const reach = Math.max(s.ra, s.rb) * 0.78;
    const hit = (x: number, y: number) => distanceToSegment(x, y, s) < reach;
    this.beads = this.beads.filter((b) => !hit(b.x, b.y));
    this.drips = this.drips.filter((d) => !hit(d.x, d.y));

    const rows = this.wipedAt.length / this.cols;
    const x0 = Math.max(0, Math.floor((Math.min(s.ax, s.bx) - reach) / CELL));
    const x1 = Math.min(this.cols - 1, Math.ceil((Math.max(s.ax, s.bx) + reach) / CELL));
    const y0 = Math.max(0, Math.floor((Math.min(s.ay, s.by) - reach) / CELL));
    const y1 = Math.min(rows - 1, Math.ceil((Math.max(s.ay, s.by) + reach) / CELL));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (hit((x + 0.5) * CELL, (y + 0.5) * CELL)) this.wipedAt[y * this.cols + x] = this.now;
      }
    }
  }

  private recentlyWiped(x: number, y: number): boolean {
    const i = Math.floor(y / CELL) * this.cols + Math.floor(x / CELL);
    return this.now - (this.wipedAt[i] ?? -1e6) < config.refog.seconds * 0.6;
  }

  /** Picks the spots where water would collect: low points, slow (thick) parts. */
  private startDrips(track: TrackPoint[]): void {
    const { drips } = config;
    const length = track[track.length - 1].d;
    const expected = (length / 100) * drips.per100px * rand(0.6, 1.4);
    const want = Math.min(drips.maxPerStroke, Math.floor(expected) + (Math.random() < expected % 1 ? 1 : 0));
    if (want < 1) return;

    const meanRadius = track.reduce((sum, p) => sum + p.r, 0) / track.length;
    const scored = track
      .map((p, i) => {
        let low = 0;
        for (const dir of [-1, 1]) {
          let j = i;
          while (track[j + dir] && Math.abs(track[j].d - p.d) < 14) j += dir;
          low += Math.max(-1, Math.min(1, (p.y - track[j].y) / 8));
        }
        return { p, score: low * 0.6 + (p.r / meanRadius - 1) * 3 + Math.random() * 0.8 };
      })
      .sort((a, b) => b.score - a.score);

    const chosen: TrackPoint[] = [];
    for (const { p } of scored) {
      if (chosen.length >= want || this.drips.length >= drips.maxActive) break;
      if (chosen.some((c) => Math.hypot(c.x - p.x, c.y - p.y) < 30)) continue;
      if (this.drips.some((d) => Math.abs(d.x - p.x) < 12 && Math.abs(d.y - p.y) < 40)) continue;
      chosen.push(p);
      this.drips.push({
        x: p.x + rand(-2, 2), y: p.y + p.r * 0.8, r: rand(drips.sizeMin, drips.sizeMax), seed: Math.random(),
        delay: rand(0.05, 0.5) + (chosen.length - 1) * rand(0.2, 0.9),
        gather: 0, gatherFor: rand(drips.gatherMin, drips.gatherMax),
        v: 0, travelled: 0, length: this.height * rand(drips.lengthMin, drips.lengthMax), pause: 0,
        trailX: p.x, trailY: p.y,
      });
    }
  }

  private dripRadius(d: Drip): number {
    return d.r * (1 - 0.4 * Math.min(1, d.travelled / d.length));
  }

  /** Returns false once the drop has come to rest or left the screen. */
  private updateDrip(d: Drip, dt: number): boolean {
    if (d.delay > 0) { d.delay -= dt; return true; }
    if (d.gather < d.gatherFor) { d.gather += dt; return true; }

    const { drips } = config;
    const progress = d.travelled / d.length;
    // Drops hesitate on real glass: they stick, swell, then let go again.
    if (d.pause > 0) d.pause -= dt;
    else if (d.travelled > 12 && Math.random() < dt * 0.55) d.pause = rand(0.15, 0.8);
    const target = d.pause > 0
      ? 2
      : drips.speed * (d.r / drips.sizeMax) * Math.pow(Math.max(0, 1 - progress), 0.75) + 1.5;
    d.v += (target - d.v) * Math.min(1, dt * (d.pause > 0 ? 9 : 2.6));
    const step = d.v * dt;
    d.y += step;
    d.travelled += step;
    d.x += (Math.sin(d.y * 0.045 + d.seed * 40) * 0.09 + Math.sin(d.y * 0.013 + d.seed * 90) * 0.07) * step;

    const r = this.dripRadius(d);
    const gap = d.y - d.trailY;
    if (gap > 1.2) {
      const w = r * drips.trailWidth;
      this.emitTrail({ ax: d.trailX, ay: d.trailY, bx: d.x, by: d.y, ra: w, rb: w, strength: drips.trailClarity });
      if (d.travelled > 10 && Math.random() < gap * 0.022) {
        this.addBead(d.trailX + rand(-1, 1), d.trailY - r, rand(0.6, 1.3), rand(1, 1.5));
      }
      d.trailX = d.x;
      d.trailY = d.y;
    }
    // It swallows beads in its path, and each one carries it a little further.
    this.beads = this.beads.filter((b) => {
      const eaten = b.y > d.y && b.y < d.y + r * 2.2 && Math.abs(b.x - d.x) < r + b.r * 0.5;
      if (eaten) d.length += b.r * 2;
      return !eaten;
    });

    if (d.y > this.height + 20) return false;
    if (progress < 0.985) return true;
    this.beads.push(this.toBead(d));
    return false;
  }
}

function distanceToSegment(x: number, y: number, s: Segment): number {
  const dx = s.bx - s.ax;
  const dy = s.by - s.ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.min(1, Math.max(0, ((x - s.ax) * dx + (y - s.ay) * dy) / len2)) : 0;
  return Math.hypot(x - s.ax - dx * t, y - s.ay - dy * t);
}
