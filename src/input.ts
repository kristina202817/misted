import { config } from './config';
import { recenter, type Segment, type Stroke, type StrokePoint } from './types';

interface Handlers {
  onSegment(pointerId: number, segment: Segment): void;
  onEnd(pointerId: number): void;
  /** Strokes were added or cleared. */
  onChange(): void;
}

interface Active {
  stroke: Stroke;
  size: number;
  /** Last raw point (CSS px) and its time. */
  px: number;
  py: number;
  pt: number;
  /** Where the drawn curve currently ends, and how wide it is there. */
  cx: number;
  cy: number;
  radius: number;
}

/** The visible edge sits a little inside the mask's dome, so widen to compensate. */
const VISIBLE_EDGE = 1;
const MIN_STEP = 1.2;

/** Turns pointers into smoothed segments, and records every stroke as normalized points. */
export class Input {
  readonly strokes: Stroke[] = [];
  /** False while the mirror is only for looking. */
  enabled = true;
  private active = new Map<number, Active>();
  /** How clear breathed-on points still are, 0–1. Points without an entry are untouched. */
  private clearness = new WeakMap<StrokePoint, number>();
  private startedAt = 0;
  private width = window.innerWidth;
  private height = window.innerHeight;

  constructor(private canvas: HTMLCanvasElement, private handlers: Handlers) {
    canvas.addEventListener('pointerdown', this.down);
    canvas.addEventListener('pointermove', this.move);
    canvas.addEventListener('pointerup', this.up);
    canvas.addEventListener('pointercancel', this.up);
    // iOS Safari ignores user-scalable=no; these keep pinch and long-press out of the way.
    for (const type of ['gesturestart', 'contextmenu', 'dblclick']) {
      document.addEventListener(type, (e) => e.preventDefault());
    }
    for (const type of ['touchstart', 'touchmove']) {
      canvas.addEventListener(type, (e) => e.preventDefault(), { passive: false });
    }
  }

  /** Re-normalizes the note for the new viewport. Points may fall outside 0–1 until it turns back. */
  resize(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    const { dx, dy } = recenter(this.width, this.height, width, height);
    for (const stroke of this.strokes) {
      for (const p of stroke.points) {
        p.x = (p.x * this.width + dx) / width;
        p.y = (p.y * this.height + dy) / height;
      }
    }
    this.active.clear();
    this.width = width;
    this.height = height;
  }

  get drawing(): boolean { return this.active.size > 0; }

  /**
   * Breath reached the writing. left(x, y) is the share of clear glass that remains there.
   * What can no longer be seen leaves the note, so a line may fall apart into pieces.
   */
  fade(left: (x: number, y: number) => number): void {
    const covered = (p: StrokePoint) => {
      const clear = (this.clearness.get(p) ?? 1) * left(p.x * this.width, p.y * this.height);
      this.clearness.set(p, clear);
      return clear < 0.2;
    };
    const busy = new Set([...this.active.values()].map((a) => a.stroke));
    const kept: Stroke[] = [];
    let changed = false;
    for (const stroke of this.strokes) {
      const gone = busy.has(stroke) ? [] : stroke.points.map(covered);
      if (!gone.includes(true)) {
        kept.push(stroke);
        continue;
      }
      changed = true;
      let piece: Stroke | null = null;
      stroke.points.forEach((p, i) => {
        if (gone[i]) { piece = null; return; }
        if (!piece) kept.push((piece = { size: stroke.size, points: [] }));
        piece.points.push(p);
      });
    }
    if (!changed) return;
    this.strokes.splice(0, this.strokes.length, ...kept);
    this.handlers.onChange();
  }

  /** Forgets the note, including strokes still being drawn. */
  clear(): void {
    this.strokes.length = 0;
    this.active.clear();
    this.handlers.onChange();
  }

  private down = (e: PointerEvent): void => {
    if (e.button !== 0 || !this.enabled) return;
    this.canvas.setPointerCapture(e.pointerId);
    if (!this.strokes.length) this.startedAt = e.timeStamp;
    const size = e.pointerType === 'mouse' ? config.brush.sizeMouse : config.brush.sizeTouch;
    const radius = size / 2 / VISIBLE_EDGE;
    const x = e.clientX;
    const y = e.clientY;
    const stroke: Stroke = { size, points: [] };
    this.strokes.push(stroke);
    this.active.set(e.pointerId, { stroke, size, px: x, py: y, pt: e.timeStamp, cx: x, cy: y, radius });
    this.record(stroke, x, y, e.timeStamp);
    this.handlers.onSegment(e.pointerId, { ax: x, ay: y, bx: x, by: y, ra: radius, rb: radius, strength: 1 });
    this.handlers.onChange();
  };

  private move = (e: PointerEvent): void => {
    const a = this.active.get(e.pointerId);
    if (!a) return;
    const coalesced = e.getCoalescedEvents?.() ?? [];
    for (const p of coalesced.length ? coalesced : [e]) {
      this.extend(e.pointerId, a, p.clientX, p.clientY, p.timeStamp);
    }
  };

  private up = (e: PointerEvent): void => {
    const a = this.active.get(e.pointerId);
    if (!a) return;
    // The curve trails half a sample behind the finger; close the gap.
    this.drawTo(e.pointerId, a, a.px, a.py, a.radius);
    this.active.delete(e.pointerId);
    this.handlers.onEnd(e.pointerId);
  };

  private extend(id: number, a: Active, x: number, y: number, t: number): void {
    const dist = Math.hypot(x - a.px, y - a.py);
    if (dist < MIN_STEP) return;
    this.record(a.stroke, x, y, t);

    const speed = dist / Math.max(1, t - a.pt); // px per ms
    const width = a.size * (1 + config.brush.speedResponse * (1 - Math.min(2, speed / 0.55)));
    const r0 = a.radius;
    const r1 = r0 + (width / 2 / VISIBLE_EDGE - r0) * Math.min(1, dist / 40);

    // Quadratic curve from the previous midpoint to the new one, bending at the last raw point.
    const { cx, cy, px, py } = a;
    const mx = (px + x) / 2;
    const my = (py + y) / 2;
    const steps = Math.max(1, Math.ceil((Math.hypot(px - cx, py - cy) + Math.hypot(mx - px, my - py)) / 6));
    for (let i = 1; i <= steps; i++) {
      const s = i / steps;
      const q = 1 - s;
      this.drawTo(
        id, a,
        q * q * cx + 2 * q * s * px + s * s * mx,
        q * q * cy + 2 * q * s * py + s * s * my,
        r0 + (r1 - r0) * s,
      );
    }
    a.px = x;
    a.py = y;
    a.pt = t;
  }

  private drawTo(id: number, a: Active, x: number, y: number, r: number): void {
    this.handlers.onSegment(id, { ax: a.cx, ay: a.cy, bx: x, by: y, ra: a.radius, rb: r, strength: 1 });
    a.cx = x;
    a.cy = y;
    a.radius = r;
  }

  private record(stroke: Stroke, x: number, y: number, t: number): void {
    stroke.points.push({
      x: x / this.width,
      y: y / this.height,
      t: Math.round(t - this.startedAt),
    });
  }
}
