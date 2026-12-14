import { layoutLights } from './background';
import { config } from './config';
import { hexToRgb } from './gl';
import { DROP_STRIDE, recenter, type Frame, type Renderer, type Segment } from './types';

/** Simplified Canvas 2D version of the window, for browsers without WebGL2. */

interface Layer { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }
interface LiveSegment extends Segment { age: number; rate: number; dismissed: boolean }

/** Clearness thresholds; nested strokes at each one build a soft edge. */
const LEVELS = [0.12, 0.2, 0.3, 0.45];

const rgba = ([r, g, b]: number[], a: number) =>
  `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${a})`;

function makeLayer(width: number, height: number): Layer {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return { canvas, ctx: canvas.getContext('2d')! };
}

export class Canvas2DRenderer implements Renderer {
  readonly kind = 'canvas2d';
  private ctx: CanvasRenderingContext2D;
  private width = 1;
  private height = 1;
  private dpr = 1;
  private room!: Layer;
  private tiny!: Layer;
  private droplets!: Layer;
  private steam!: Layer;
  private cut!: Layer;
  private rim!: Layer;
  private scratch!: Layer;
  private segments: LiveSegment[] = [];
  private sinceRoom = Infinity;
  private sinceMask = Infinity;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
  }

  resize(width: number, height: number, dpr: number): void {
    const { dx, dy } = recenter(this.width, this.height, width, height);
    for (const s of this.segments) { s.ax += dx; s.bx += dx; s.ay += dy; s.by += dy; }
    this.width = width;
    this.height = height;
    this.dpr = Math.min(dpr, 1.5);
    this.canvas.width = Math.round(width * this.dpr);
    this.canvas.height = Math.round(height * this.dpr);
    this.room = makeLayer(width / 2, height / 2);
    this.tiny = makeLayer(width / 22, height / 22);
    this.steam = makeLayer(width, height);
    this.cut = makeLayer(width, height);
    this.rim = makeLayer(width, height);
    this.scratch = makeLayer(width, height);
    this.droplets = this.bakeDroplets();
    this.sinceRoom = this.sinceMask = Infinity;
  }

  wipe(segment: Segment): void {
    const u = config.refog.unevenness;
    this.segments.push({ ...segment, age: 0, rate: 1 + (Math.random() * 2 - 1) * u, dismissed: false });
    if (this.segments.length > 4000) this.segments.shift();
    this.sinceMask = Infinity;
  }

  refogAll(): void {
    for (const s of this.segments) s.dismissed = true;
  }

  render({ time, dt, drops, dropCount }: Frame): void {
    const { ctx, width, height } = this;
    if ((this.sinceRoom += dt) > 0.1) {
      this.sinceRoom = 0;
      this.drawRoom(time);
    }
    const wiping = this.segments.some((s) => s.dismissed);
    for (const s of this.segments) {
      s.age += s.dismissed ? dt / config.refog.wipeAllSeconds : (dt * 0.86 * s.rate) / config.refog.seconds;
    }
    this.segments = this.segments.filter((s) => s.strength - s.age > LEVELS[0]);
    if ((this.sinceMask += dt) > (wiping ? 0 : 0.12)) {
      this.sinceMask = 0;
      this.drawMask();
    }

    const steam = this.steam.ctx;
    steam.globalCompositeOperation = 'source-over';
    steam.drawImage(this.tiny.canvas, 0, 0, width, height);
    steam.fillStyle = rgba(
      hexToRgb(config.fog.veil).map((v) => v * (config.fog.veilLight + 0.14)),
      config.fog.density * 0.85,
    );
    steam.fillRect(0, 0, width, height);
    steam.drawImage(this.droplets.canvas, 0, 0, width, height);
    steam.globalAlpha = config.wet.rimDark * 0.8;
    steam.drawImage(this.rim.canvas, 0, 0);
    steam.globalAlpha = 1;
    steam.globalCompositeOperation = 'destination-out';
    steam.drawImage(this.cut.canvas, 0, 0);

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.drawImage(this.room.canvas, 0, 0, width, height);
    ctx.drawImage(this.steam.canvas, 0, 0, width, height);
    this.drawDrops(drops, dropCount);
  }

  private drawRoom(time: number): void {
    const { ctx, canvas } = this.room;
    const { width, height } = this;
    const { top, bottom, lamp } = config.scene;
    const lights = layoutLights(width, height, time);
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    const base = ctx.createLinearGradient(0, 0, 0, height);
    base.addColorStop(0, top);
    base.addColorStop(1, bottom);
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, width, height);

    ctx.globalCompositeOperation = 'lighter';
    const glow = (x: number, y: number, radius: number, stops: [number, string][]) => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
      for (const [at, color] of stops) g.addColorStop(at, color);
      ctx.fillStyle = g;
      ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    };
    for (const { x, y, r, a, rgb } of lights.bokeh) {
      glow(x, y, r, [[0, rgba(rgb, a * 0.6)], [0.75, rgba(rgb, a * 0.65)], [0.95, rgba(rgb, a * 0.85)], [1, rgba(rgb, 0)]]);
    }
    const c = hexToRgb(lamp.color);
    const { x, y, r, a } = lights.lamp;
    glow(x, y, r * 7, [[0, rgba(c, 0.6 * a)], [0.2, rgba(c, 0.32 * a)], [0.5, rgba(c, 0.1 * a)], [1, rgba(c, 0)]]);
    glow(x, y, r * 1.05, [[0, rgba([1, 0.88, 0.68], 0.9 * a)], [0.9, rgba(c, 0.4 * a)], [1, rgba(c, 0)]]);

    this.tiny.ctx.imageSmoothingQuality = 'high';
    this.tiny.ctx.drawImage(canvas, 0, 0, this.tiny.canvas.width, this.tiny.canvas.height);
  }

  /** Ageing narrows every level, so edges fog over first. */
  private drawMask(): void {
    const { scratch, cut, rim, width, height } = this;
    cut.ctx.clearRect(0, 0, width, height);
    rim.ctx.clearRect(0, 0, width, height);
    if (!this.segments.length) return;

    const trace = (target: Layer, level: number, grow: number, alpha: number, color: string) => {
      const { ctx } = scratch;
      ctx.clearRect(0, 0, width, height);
      ctx.strokeStyle = color;
      ctx.lineCap = 'round';
      for (const s of this.segments) {
        const left = 1 - (level + s.age) / s.strength;
        if (left <= 0) continue;
        ctx.lineWidth = (s.ra + s.rb) * Math.pow(left, 1 / 2.6) + grow;
        ctx.beginPath();
        ctx.moveTo(s.ax, s.ay);
        ctx.lineTo(s.bx + 0.01, s.by);
        ctx.stroke();
      }
      target.ctx.globalAlpha = alpha;
      target.ctx.drawImage(scratch.canvas, 0, 0);
    };
    // Alphas 1/4, 1/3, 1/2, 1 stack up to even steps of opacity.
    LEVELS.forEach((level, i) => trace(cut, level, 0, 1 / (LEVELS.length - i), '#fff'));
    trace(rim, LEVELS[0], 2, 1, '#150a05');
  }

  private bakeDroplets(): Layer {
    const { width, height } = this;
    const layer = makeLayer(width * this.dpr, height * this.dpr);
    const { ctx } = layer;
    ctx.scale(this.dpr, this.dpr);
    const { droplets, dropletCount, highlight, grain } = config.fog;
    const area = width * height;
    for (let i = 0; i < Math.min(40000, area / 14); i++) {
      ctx.fillStyle = Math.random() < 0.5 ? `rgba(30,18,10,${0.22 * grain})` : `rgba(255,235,215,${0.2 * grain})`;
      ctx.fillRect(Math.random() * width, Math.random() * height, 1.2, 1.2);
    }
    for (let i = 0; i < (area / 110) * dropletCount; i++) {
      const r = 0.6 + Math.random() ** 5 * 3.4;
      const x = Math.random() * width;
      const y = Math.random() * height;
      ctx.fillStyle = `rgba(48,30,18,${0.3 * droplets})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      if (r < 1.1) continue;
      ctx.fillStyle = `rgba(255,236,212,${0.7 * highlight})`;
      ctx.beginPath();
      ctx.arc(x - r * 0.32, y - r * 0.4, r * 0.24, 0, Math.PI * 2);
      ctx.fill();
    }
    return layer;
  }

  private drawDrops(drops: Float32Array, count: number): void {
    const { ctx } = this;
    for (let i = 0; i < count; i++) {
      const o = i * DROP_STRIDE;
      const x = drops[o];
      const y = drops[o + 1];
      const r = drops[o + 2];
      const stretch = drops[o + 3];
      ctx.globalAlpha = drops[o + 4];
      ctx.fillStyle = 'rgba(36,20,11,0.72)';
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * stretch, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,186,110,0.4)';
      ctx.lineWidth = r * 0.22;
      ctx.beginPath();
      ctx.ellipse(x, y, r * 0.78, r * 0.78 * stretch, 0, 0.3, Math.PI - 0.5);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,240,222,0.85)';
      ctx.beginPath();
      ctx.arc(x - r * 0.32, y - r * stretch * 0.42, r * 0.22, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}
