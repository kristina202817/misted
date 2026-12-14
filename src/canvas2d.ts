import { coverFit } from './background';
import { config } from './config';
import { hexToRgb } from './gl';
import { DROP_STRIDE, recenter, type Frame, type Renderer, type Segment } from './types';

/** Simplified Canvas 2D version of the mirror, for browsers without WebGL2. */

interface Layer { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }
interface LiveSegment extends Segment { age: number; rate: number; dismissed: boolean }

/** Clearness thresholds; nested strokes at each one build a soft edge. */
const LEVELS = [0.1, 0.16, 0.24, 0.34];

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
  private rim!: Layer;
  private scratch!: Layer;
  private segments: LiveSegment[] = [];
  private sinceRoom = Infinity;
  private sinceMask = Infinity;
  private burst = 0;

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
      s.age += s.dismissed ? dt / refog.wipeAllSeconds : (dt * 0.9 * s.rate) / refog.seconds;
    }
    this.segments = this.segments.filter((s) => s.strength - s.age > LEVELS[0]);
    if ((this.sinceMask += dt) > (wiping ? 0 : 0.12)) {
      this.sinceMask = 0;
      this.drawMask();
    }
    this.burst = Math.max(0, this.burst - dt / (refog.wipeAllSeconds * 1.7));

    const steam = this.steam.ctx;
    steam.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    steam.globalCompositeOperation = 'source-over';
    steam.imageSmoothingQuality = 'high';
    steam.drawImage(this.blurred.canvas, 0, 0, width, height);
    const veil = fog.opacity + (1 - fog.opacity) * refog.steamBurst * Math.sin(this.burst * Math.PI);
    steam.fillStyle = rgba(hexToRgb(fog.color), veil);
    steam.fillRect(0, 0, width, height);
    steam.drawImage(this.droplets.canvas, 0, 0, width, height);
    steam.globalAlpha = config.glass.rimLight;
    steam.drawImage(this.rim.canvas, 0, 0);
    steam.globalAlpha = 1;
    steam.globalCompositeOperation = 'destination-out';
    steam.drawImage(this.cut.canvas, 0, 0);

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.drawImage(this.room.canvas, 0, 0);
    ctx.fillStyle = 'rgba(20,32,40,0.05)';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(this.steam.canvas, 0, 0, width, height);
    this.drawDrops(drops, dropCount);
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

  /** Ageing narrows every level, so edges mist over first. */
  private drawMask(): void {
    const { scratch, cut, rim, width, height } = this;
    cut.ctx.clearRect(0, 0, width, height);
    rim.ctx.clearRect(0, 0, width, height);
    if (!this.segments.length) return;

    const trace = (target: Layer, level: number, grow: number, alpha: number) => {
      const { ctx } = scratch;
      ctx.clearRect(0, 0, width, height);
      ctx.strokeStyle = '#fff';
      ctx.lineCap = 'round';
      for (const s of this.segments) {
        const left = 1 - (level + s.age) / s.strength;
        if (left <= 0) continue;
        ctx.lineWidth = (s.ra + s.rb) * Math.pow(left, 0.4) + grow;
        ctx.beginPath();
        ctx.moveTo(s.ax, s.ay);
        ctx.lineTo(s.bx + 0.01, s.by);
        ctx.stroke();
      }
      target.ctx.globalAlpha = alpha;
      target.ctx.drawImage(scratch.canvas, 0, 0);
    };
    // Alphas 1/4, 1/3, 1/2, 1 stack up to even steps of opacity.
    LEVELS.forEach((level, i) => trace(cut, level, 0, 1 / (LEVELS.length - i)));
    trace(rim, LEVELS[0], 4, 1);
  }

  private bakeDroplets(): Layer {
    const { width, height, dpr } = this;
    const layer = makeLayer(width * dpr, height * dpr);
    const { ctx } = layer;
    const { condensation: k } = config;

    const image = ctx.createImageData(layer.canvas.width, layer.canvas.height);
    for (let i = 0; i < image.data.length; i += 4) {
      const v = Math.random();
      image.data[i] = image.data[i + 1] = image.data[i + 2] = v > 0.5 ? 255 : 70;
      image.data[i + 3] = Math.abs(v - 0.5) * 190 * (v > 0.5 ? k.microHighlight : k.microShadow);
    }
    ctx.putImageData(image, 0, 0);

    ctx.scale(dpr, dpr);
    for (let i = 0; i < ((width * height) / 420) * k.largeDensity; i++) {
      const r = (k.largeMin + Math.random() ** 3 * (k.largeMax - k.largeMin)) / 2;
      const x = Math.random() * width;
      const y = Math.random() * height;
      ctx.fillStyle = 'rgba(70,84,94,0.3)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(255,255,255,${k.largeHighlight})`;
      ctx.beginPath();
      ctx.arc(x - r * 0.32, y - r * 0.4, r * 0.3, 0, Math.PI * 2);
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
      ctx.fillStyle = 'rgba(88,102,112,0.45)';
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
