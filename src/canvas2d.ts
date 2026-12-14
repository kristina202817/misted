import { coverFit } from './background';
import { bloomAt } from './bloom';
import { config } from './config';
import { hexToRgb } from './gl';
import { DROP_STRIDE, recenter, type Frame, type Renderer, type Segment } from './types';

/** Simplified Canvas 2D version of the mirror, for browsers without WebGL2. */

interface Layer { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }
interface LiveSegment extends Segment { age: number; dismissed: boolean }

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
  private video: HTMLVideoElement | null = null;
  private room!: Layer;
  private small!: Layer;
  private blurred!: Layer;
  private droplets!: Layer;
  private steam!: Layer;
  private cut!: Layer;
  private scratch!: Layer;
  private segments: LiveSegment[] = [];
  private sinceRoom = Infinity;
  private sinceMask = Infinity;
  private burst = 0;
  private breathSeconds = 1;
  private reading = false;
  private vapour = 1;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
  }

  setVideo(video: HTMLVideoElement | null): void {
    this.video = video;
    this.sinceRoom = Infinity;
  }

  resize(width: number, height: number, dpr: number): void {
    const { dx, dy } = recenter(this.width, this.height, width, height);
    for (const s of this.segments) { s.ax += dx; s.bx += dx; s.ay += dy; s.by += dy; }
    this.width = width;
    this.height = height;
    this.dpr = Math.min(dpr, 1.5);
    this.canvas.width = Math.round(width * this.dpr);
    this.canvas.height = Math.round(height * this.dpr);
    this.room = makeLayer(width, height);
    this.small = makeLayer(width / 8, height / 8);
    this.blurred = makeLayer(width / 8, height / 8);
    this.steam = makeLayer(width * this.dpr, height * this.dpr);
    this.cut = makeLayer(width, height);
    this.scratch = makeLayer(width, height);
    this.droplets = this.bakeDroplets();
    this.sinceRoom = this.sinceMask = Infinity;
  }

  wipe(segment: Segment): void {
    this.segments.push({ ...segment, age: 0, dismissed: false });
    if (this.segments.length > 4000 && !this.reading) this.segments.shift();
    this.sinceMask = Infinity;
  }

  refresh(): void { this.resize(this.width, this.height, this.dpr); }

  setNote(segments: Segment[] | null): void {
    this.reading = segments !== null;
    this.segments = (segments ?? []).map((s) => ({ ...s, age: 0, dismissed: false }));
    this.sinceMask = Infinity;
  }

  setVapour(level: number): void { this.vapour = level; }

  bloom(_from: number, to: number): void {
    const { width, height } = this;
    this.breathSeconds = 0.6;
    for (const s of this.segments) {
      if (!s.dismissed && bloomAt(s.bx, s.by, width, height, to) > 0.5) s.dismissed = true;
    }
  }

  refogAll(seconds: number): void {
    this.breathSeconds = seconds;
    for (const s of this.segments) s.dismissed = true;
    this.burst = 1;
  }

  render({ dt, drops, dropCount }: Frame): void {
    const { ctx, width, height } = this;
    const { fog, refog } = config;
    if ((this.sinceRoom += dt) > 0.03) {
      this.sinceRoom = 0;
      this.drawRoom();
    }
    const wiping = this.segments.some((s) => s.dismissed);
    for (const s of this.segments) {
      s.age += s.dismissed ? dt / this.breathSeconds : this.reading ? 0 : dt / refog.seconds;
    }
    this.segments = this.segments.filter((s) => s.age < 1);
    if ((this.sinceMask += dt) > (wiping ? 0 : 0.12)) {
      this.sinceMask = 0;
      this.drawMask();
    }
    this.burst = Math.max(0, this.burst - dt / (this.breathSeconds * 1.7));

    const steam = this.steam.ctx;
    steam.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    steam.globalCompositeOperation = 'source-over';
    steam.imageSmoothingQuality = 'high';
    steam.drawImage(this.blurred.canvas, 0, 0, width, height);
    const veil = Math.min(1, 1 - fog.contrast * (1 - fog.milk) + 0.16 * Math.sin(this.burst * Math.PI));
    steam.fillStyle = rgba(hexToRgb(fog.color), veil);
    steam.fillRect(0, 0, width, height);
    steam.drawImage(this.droplets.canvas, 0, 0, width, height);
    steam.globalCompositeOperation = 'destination-out';
    steam.drawImage(this.cut.canvas, 0, 0);

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.drawImage(this.room.canvas, 0, 0);
    if (this.reading) this.shapeBreath();
    ctx.drawImage(this.steam.canvas, 0, 0, width, height);
    this.drawDrops(drops, dropCount);
  }

  /** Keeps only the steam the recipient has breathed onto the glass. */
  private shapeBreath(): void {
    const { width, height, vapour, steam: { ctx } } = this;
    const x = width / 2;
    const y = height * config.breath.originY;
    const far = Math.hypot(x, Math.max(y, height - y));
    const g = ctx.createRadialGradient(x, y, 0, x, y, far);
    const up = y > height / 2 ? -1 : 1;
    for (let i = 0; i <= 10; i++) {
      // Along a line long enough to reach the farthest distance, even off screen.
      g.addColorStop(i / 10, `rgba(0,0,0,${vapour >= 1 ? 1 : bloomAt(x, y + (up * far * i) / 10, width, height, vapour, false)})`);
    }
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
  }

  private drawRoom(): void {
    const { width, height, video, small, blurred } = this;
    const { ctx, canvas } = this.room;
    if (video && video.readyState >= 2 && video.videoWidth) {
      const [fx, fy] = coverFit(video, width, height);
      const sw = video.videoWidth * fx;
      const sh = video.videoHeight * fy;
      ctx.setTransform(-1, 0, 0, 1, width, 0);
      ctx.drawImage(video, (video.videoWidth - sw) / 2, (video.videoHeight - sh) / 2, sw, sh, 0, 0, width, height);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    } else {
      const g = ctx.createLinearGradient(0, 0, 0, height);
      g.addColorStop(0, config.camera.offTop);
      g.addColorStop(1, config.camera.offBottom);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, width, height);
    }

    const { canvas: sc, ctx: s } = small;
    s.imageSmoothingQuality = 'high';
    s.drawImage(canvas, 0, 0, sc.width, sc.height);
    const b = blurred.ctx;
    if ('filter' in b) {
      b.filter = `blur(${config.fog.blur / 8}px)`;
      // Overdraw slightly so the blur doesn't fade out at the borders.
      b.drawImage(sc, -4, -4, sc.width + 8, sc.height + 8);
    } else {
      blurred.canvas.width = Math.max(2, Math.round(width / 40));
      blurred.canvas.height = Math.max(2, Math.round(height / 40));
      blurred.ctx.drawImage(sc, 0, 0, blurred.canvas.width, blurred.canvas.height);
    }
  }

  /** Strokes of the same age share one opacity, so a line fades as a whole. */
  private drawMask(): void {
    const { scratch, cut, width, height } = this;
    cut.ctx.clearRect(0, 0, width, height);
    const hold = Math.min(0.9, config.refog.holdSeconds / config.refog.seconds);
    const groups = new Map<number, LiveSegment[]>();
    for (const s of this.segments) {
      const age = s.dismissed ? s.age : Math.max(0, (s.age - hold) / (1 - hold));
      const key = Math.round(Math.cos((age * Math.PI) / 2) * s.strength * 20) / 20;
      groups.set(key, [...(groups.get(key) ?? []), s]);
    }
    for (const [alpha, segments] of [...groups].sort((a, b) => a[0] - b[0])) {
      const { ctx } = scratch;
      ctx.clearRect(0, 0, width, height);
      ctx.strokeStyle = '#fff';
      ctx.lineCap = 'round';
      for (const s of segments) {
        ctx.lineWidth = s.ra + s.rb;
        ctx.beginPath();
        ctx.moveTo(s.ax, s.ay);
        ctx.lineTo(s.bx + 0.01, s.by);
        ctx.stroke();
      }
      cut.ctx.globalAlpha = alpha;
      if ('filter' in cut.ctx) cut.ctx.filter = `blur(${config.brush.feather / 4}px)`;
      cut.ctx.drawImage(scratch.canvas, 0, 0);
    }
  }

  private bakeDroplets(): Layer {
    const { width, height, dpr } = this;
    const layer = makeLayer(width * dpr, height * dpr);
    const { ctx } = layer;
    const { droplets: k } = config;
    ctx.scale(dpr, dpr);
    const drop = (r: number, opacity: number, topFade = 0) => {
      const x = Math.random() * width;
      const y = Math.random() * height;
      if (Math.random() < topFade * (1 - y / height)) return;
      ctx.fillStyle = `rgba(255,255,255,${0.22 * opacity})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(255,255,255,${k.highlight * opacity})`;
      ctx.beginPath();
      ctx.arc(x - r * 0.3, y - r * 0.4, r * 0.3, 0, Math.PI * 2);
      ctx.fill();
    };
    const area = width * height;
    for (let i = 0; i < Math.min(20000, (area / 22) * k.microCoverage); i++) {
      drop((k.microMin + Math.random() * (k.microMax - k.microMin)) / 2, k.microOpacity * 0.6);
    }
    for (let i = 0; i < (area / 500) * k.largeCoverage; i++) {
      drop((k.largeMin + Math.random() ** 3 * (k.largeMax - k.largeMin)) / 2, 1, k.largeTopFade);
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
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * stretch, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = r * 0.22;
      ctx.beginPath();
      ctx.ellipse(x, y, r * 0.78, r * 0.78 * stretch, 0, 0.3, Math.PI - 0.5);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath();
      ctx.arc(x - r * 0.32, y - r * stretch * 0.42, r * 0.24, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}
