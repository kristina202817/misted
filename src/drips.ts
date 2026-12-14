import { config } from './config';
import { DROP_STRIDE, recenter, type Segment } from './types';

/**
 * Loose water on the glass. The finger turns fog into water and carries it along;
 * some is left behind and runs down the clean glass until it meets the fog below,
 * where it pools. A pool that gets heavy enough becomes a running drop.
 */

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

/** Water resting on the rim, measured in px² of wiped fog. */
interface Pool { x: number; y: number; amount: number; needed: number }

interface Track {
  /** Water the finger is pushing along. */
  carried: number;
  lastMove: number;
  /** Drips already started by this stroke. */
  drips: number;
  path: Segment[];
}

const CELL = 4;
/** Distance over which the finger loses most of the water it carries. */
const CARRY_DISTANCE = 60;
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (t: number) => Math.min(1, Math.max(0, t));
const smooth = (t: number) => { const c = clamp(t); return c * c * (3 - 2 * c); };
/** Turns an average like 2.3 into 2 or 3. */
const roughly = (n: number) => Math.floor(n) + (Math.random() < n % 1 ? 1 : 0);

export class Drips {
  private beads: Bead[] = [];
  private drips: Drip[] = [];
  private pools: Pool[] = [];
  private tracks = new Map<number, Track>();
  private width = 1;
  private height = 1;
  private now = 0;
  private fadeSeconds = 1;
  /** When each coarse cell was last wiped; tells how much fog is there to turn into water. */
  private wipedAt = new Float32Array(1);
  private cols = 1;
  private packed = new Float32Array(1200 * DROP_STRIDE);

  constructor(private emitTrail: (segment: Segment) => void) {}

  resize(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    const { dx, dy } = recenter(this.width, this.height, width, height);
    for (const b of this.beads) { b.x += dx; b.y += dy; }
    for (const d of this.drips) { d.x += dx; d.y += dy; d.trailX += dx; d.trailY += dy; }
    this.tracks.clear();
    this.pools = [];
    this.width = width;
    this.height = height;
    this.cols = Math.ceil(width / CELL) + 1;
    this.wipedAt = new Float32Array(this.cols * (Math.ceil(height / CELL) + 1)).fill(-1e6);
  }

  /** The finger moved along this segment. */
  wipe(id: number, s: Segment): void {
    const t = performance.now() / 1000;
    let track = this.tracks.get(id);
    if (!track) this.tracks.set(id, (track = { carried: 0, lastMove: t, drips: 0, path: [] }));

    // Resting lets go of the water before the finger moves on.
    if (t - track.lastMove > config.drips.pauseSeconds) this.deposit(track, s.ax, s.ay, track.carried * 0.8);
    track.lastMove = t;
    track.path.push(s);

    track.carried += this.sweep(s);
    const length = Math.hypot(s.bx - s.ax, s.by - s.ay);
    this.deposit(track, s.bx, s.by, track.carried * (1 - Math.exp(-length / CARRY_DISTANCE)));
    this.beadRim(s, length);
  }

  endStroke(id: number): void {
    const track = this.tracks.get(id);
    this.tracks.delete(id);
    if (!track?.path.length) return;
    const end = track.path[track.path.length - 1];
    this.deposit(track, end.bx, end.by, track.carried);

    // A finger never dries glass completely: specks of water stay on the clean surface.
    for (const s of track.path) {
      const length = Math.hypot(s.bx - s.ax, s.by - s.ay);
      for (let n = roughly((length / 100) * config.water.residuePer100px); n > 0; n--) {
        const a = rand(0, Math.PI * 2);
        const off = s.ra * 0.7 * Math.sqrt(Math.random());
        this.addBead(s.ax + Math.cos(a) * off, s.ay + Math.sin(a) * off, rand(0.5, 1.1));
      }
    }
  }

  /** Lets a few drops go from these spots, e.g. the low points of a note. */
  weep(spots: { x: number; y: number }[]): void {
    const { drips } = config;
    for (const { x, y } of spots) {
      this.drips.push({
        x, y, seed: Math.random(), r: rand(drips.sizeMin, drips.sizeMax),
        delay: rand(0, 1.2), gather: 0, gatherFor: rand(drips.gatherMin, drips.gatherMax),
        v: 0, travelled: 0, pause: 0, length: this.height * rand(drips.lengthMin, drips.lengthMax) * 0.8,
        trailX: x, trailY: y - 4,
      });
    }
  }

  /** Fog has come back where covered() says so: loose water there fades into it. */
  fogOver(covered: (x: number, y: number) => boolean): void {
    this.fadeSeconds = 1;
    this.drips = this.drips.filter((d) => {
      if (!covered(d.x, d.y)) return true;
      if (d.gather > 0) this.beads.push(this.toBead(d));
      return false;
    });
    this.pools = this.pools.filter((p) => !covered(p.x, p.y));
    for (const b of this.beads) if (b.fading < 0 && covered(b.x, b.y)) b.fading = 0;
    const since = this.now - config.refog.seconds;
    for (let i = 0; i < this.wipedAt.length; i++) {
      if (this.wipedAt[i] > since && covered((i % this.cols) * CELL, Math.floor(i / this.cols) * CELL)) this.wipedAt[i] = -1e6;
    }
  }

  /** Everything loose fades within this time. */
  dismissAll(seconds: number): void {
    this.fadeSeconds = seconds;
    for (const d of this.drips) if (d.gather > 0) this.beads.push(this.toBead(d));
    this.drips = [];
    this.pools = [];
    for (const b of this.beads) if (b.fading < 0) b.fading = 0;
    this.tracks.clear();
    this.wipedAt.fill(-1e6);
  }

  update(realDt: number): void {
    this.now += realDt;
    this.beads = this.beads.filter((b) => {
      b.age += realDt;
      if (b.fading >= 0) b.fading += realDt;
      return b.age < b.life && b.fading < this.fadeSeconds;
    });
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
      const out = b.fading >= 0 ? 1 - smooth(b.fading / this.fadeSeconds) : 1;
      const alive = smooth(b.age / 0.35) * (1 - smooth((b.age / b.life - 0.7) / 0.3)) * out;
      if (alive > 0.02) push(b.x, b.y, b.r * (0.5 + 0.5 * alive), b.stretch, Math.min(1, alive * 1.5), b.seed);
    }
    for (const d of this.drips) {
      if (d.delay > 0) continue;
      const g = smooth(d.gather / d.gatherFor);
      const stretch = 1 + 0.16 * g + Math.min(0.6, d.v / 130);
      push(d.x, d.y + d.r * 0.5 * g, this.dripRadius(d) * (0.25 + 0.75 * g), stretch, Math.min(1, g * 3), d.seed);
    }
    return { drops: packed, dropCount: n };
  }

  private addBead(x: number, y: number, r: number, stretch = rand(0.95, 1.2)): void {
    if (this.beads.length >= config.water.maxBeads) this.beads.shift();
    const life = config.refog.seconds * rand(0.55, 1);
    this.beads.push({ x, y, r, stretch, seed: Math.random(), age: 0, life, fading: -1 });
  }

  /** Surface tension gathers the wet edge into beads, mostly on the lower side. */
  private beadRim(s: Segment, length: number): void {
    if (length < 0.01) return;
    const { water } = config;
    const nx = -(s.by - s.ay) / length;
    const ny = (s.bx - s.ax) / length;
    for (let n = roughly((length / 100) * water.beadsPer100px); n > 0; n--) {
      const lower = ny >= 0 ? 1 : -1;
      const side = Math.random() < 0.5 + 0.3 * Math.abs(ny) ? lower : -lower;
      const t = Math.random();
      const off = (s.ra + (s.rb - s.ra) * t + rand(0, 4)) * side;
      const x = s.ax + (s.bx - s.ax) * t + nx * off;
      const y = s.ay + (s.by - s.ay) * t + ny * off;
      if (this.fogAt(x, y) < 0.6) continue;
      this.addBead(x, y, water.beadMin + (water.beadMax - water.beadMin) * Math.random() ** 2.4);
    }
  }

  /** 0 = just wiped, 1 = fogged. Mirrors the density texture closely enough to count water. */
  private fogAt(x: number, y: number): number {
    const i = Math.floor(y / CELL) * this.cols + Math.floor(x / CELL);
    return clamp((this.now - (this.wipedAt[i] ?? -1e6)) / config.refog.seconds);
  }

  /** Clears loose water and fog under the finger; returns how much water that makes. */
  private sweep(s: Segment): number {
    const reach = Math.max(s.ra, s.rb) * 0.85;
    const hit = (x: number, y: number) => distanceToSegment(x, y, s) < reach;
    let amount = 0;
    this.beads = this.beads.filter((b) => !hit(b.x, b.y));
    this.drips = this.drips.filter((d) => !hit(d.x, d.y));
    this.pools = this.pools.filter((p) => {
      if (!hit(p.x, p.y)) return true;
      amount += p.amount;
      return false;
    });

    const rows = this.wipedAt.length / this.cols;
    const x0 = Math.max(0, Math.floor((Math.min(s.ax, s.bx) - reach) / CELL));
    const x1 = Math.min(this.cols - 1, Math.ceil((Math.max(s.ax, s.bx) + reach) / CELL));
    const y0 = Math.max(0, Math.floor((Math.min(s.ay, s.by) - reach) / CELL));
    const y1 = Math.min(rows - 1, Math.ceil((Math.max(s.ay, s.by) + reach) / CELL));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const cx = (x + 0.5) * CELL;
        const cy = (y + 0.5) * CELL;
        if (!hit(cx, cy)) continue;
        amount += CELL * CELL * this.fogAt(cx, cy);
        this.wipedAt[y * this.cols + x] = this.now;
      }
    }
    return amount;
  }

  /** Leaves water at a spot; it runs down the clean glass and pools where the fog begins. */
  private deposit(track: Track, x: number, y: number, amount: number): void {
    if (amount < 1) return;
    track.carried -= amount;
    while (y < this.height && this.fogAt(x, y) < 0.3) y += CELL;
    if (y >= this.height) return;

    let pool = this.pools.find((p) => Math.abs(p.x - x) < 13 && Math.abs(p.y - y) < 14);
    if (pool) {
      const share = amount / (pool.amount + amount);
      pool.x += (x - pool.x) * share;
      pool.y = Math.max(pool.y, y);
      pool.amount += amount;
    } else {
      pool = { x, y, amount, needed: config.drips.waterNeeded * rand(0.75, 1.35) };
      this.pools.push(pool);
      if (this.pools.length > 200) this.pools.shift();
    }
    if (pool.amount >= pool.needed) this.startDrip(track, pool);
  }

  private startDrip(track: Track, pool: Pool): void {
    const { drips } = config;
    if (track.drips >= drips.maxPerStroke || this.drips.length >= drips.maxActive) return;
    if (this.drips.some((d) => Math.abs(d.x - pool.x) < 16 && Math.abs(d.y - pool.y) < 50)) return;
    track.drips++;
    this.pools = this.pools.filter((p) => p !== pool);
    const weight = clamp(pool.amount / pool.needed - 1 + rand(0, 0.7));
    this.drips.push({
      x: pool.x + rand(-2, 2), y: pool.y - 2, seed: Math.random(),
      r: drips.sizeMin + (drips.sizeMax - drips.sizeMin) * weight,
      delay: rand(0, 0.5), gather: 0, gatherFor: rand(drips.gatherMin, drips.gatherMax),
      v: 0, travelled: 0, pause: 0,
      length: this.height * (drips.lengthMin + (drips.lengthMax - drips.lengthMin) * clamp(weight * 0.6 + rand(0, 0.5))),
      trailX: pool.x, trailY: pool.y - 6,
    });
  }

  private toBead(d: Drip): Bead {
    return {
      x: d.x, y: d.y + d.r * 0.5, r: this.dripRadius(d) * smooth(d.gather / d.gatherFor), stretch: 1.16,
      seed: d.seed, age: 1, life: config.refog.seconds * rand(0.7, 1), fading: -1,
    };
  }

  private dripRadius(d: Drip): number {
    return d.r * (1 - 0.35 * Math.min(1, d.travelled / d.length));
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
      // The trail swells and narrows a little as the drop sticks and slips.
      const w = r * drips.trailWidth * (0.85 + 0.2 * Math.sin(d.y * 0.11 + d.seed * 20));
      this.emitTrail({ ax: d.trailX, ay: d.trailY, bx: d.x, by: d.y, ra: w, rb: w, strength: drips.trailClarity });
      if (d.travelled > 10 && Math.random() < gap * 0.03) {
        this.addBead(d.trailX + rand(-1.2, 1.2), d.trailY - r, rand(0.6, 1.4), rand(1, 1.6));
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
  const t = len2 ? clamp(((x - s.ax) * dx + (y - s.ay) * dy) / len2) : 0;
  return Math.hypot(x - s.ax - dx * t, y - s.ay - dy * t);
}
