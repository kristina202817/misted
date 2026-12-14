/** Draws the link preview and the icons, then hands them to images.mjs. Uses the real fog. */
import { config } from '../src/config';
import { Drips } from '../src/drips';
import { layoutNote, type Note } from '../src/note';
import { WebGLRenderer } from '../src/webgl';

type Point = { x: number; y: number };

// Always the same drops, so running the script again gives the same picture.
let state = 20;
Math.random = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

function heart(cx: number, cy: number, size: number): Point[] {
  return Array.from({ length: 41 }, (_, i) => {
    const t = (i / 40) * Math.PI * 2;
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    return { x: cx + ((16 * Math.sin(t) ** 3) / 32) * size, y: cy - ((y + 2.5) / 32) * size };
  });
}

const line = (...p: [number, number][]): Point[] => p.map(([x, y]) => ({ x, y }));

const HI: Note = {
  width: 0.15, w: 2.2, h: 1.06,
  strokes: [
    line([0.06, 0], [0.05, 0.3], [0.03, 0.66], [0, 1.02]),
    line([0.02, 0.74], [0.1, 0.57], [0.24, 0.48], [0.37, 0.54], [0.4, 0.7], [0.39, 0.86], [0.41, 1.01]),
    line([0.73, 0.5], [0.72, 0.75], [0.74, 1.01]),
    line([0.75, 0.2]),
    heart(1.68, 0.57, 1.02),
  ],
};

/** A neutral, out-of-focus room: a window to the left, a wall, something darker to the right. */
function room(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const c = canvas.getContext('2d')!;
  const wall = c.createLinearGradient(0, 0, width, height);
  wall.addColorStop(0, '#7f888a');
  wall.addColorStop(0.5, '#5f686b');
  wall.addColorStop(1, '#434b4f');
  c.fillStyle = wall;
  c.fillRect(0, 0, width, height);
  c.filter = `blur(${height * 0.09}px)`;
  const shape = (colour: string, x: number, y: number, w: number, h: number) => {
    c.fillStyle = colour;
    c.fillRect(x * width, y * height, w * width, h * height);
  };
  shape('#b9bfbd', 0.0, -0.1, 0.12, 0.75);
  shape('#8c8a82', 0.2, 0.78, 0.6, 0.4);
  shape('#343c40', 0.82, 0.1, 0.12, 1);
  shape('#767c7b', 0.48, -0.1, 0.16, 0.6);
  return canvas;
}

function preview(): string {
  const width = 800;
  const height = 420;
  const canvas = document.createElement('canvas');
  const renderer = new WebGLRenderer(canvas, canvas.getContext('webgl2', { alpha: false, antialias: false })!);
  const drips = new Drips((trail) => renderer.wipe(trail));
  config.camera.fadeSeconds = 0.01;
  renderer.resize(width, height, 1.5);
  drips.resize(width, height);
  // A painted room in place of the camera. The mirror flips it.
  const scene = room(width, height);
  renderer.setVideo(Object.assign(scene, { readyState: 4, videoWidth: width, videoHeight: height, currentTime: 1 }) as unknown as HTMLVideoElement);

  const render = (dt: number) => renderer.render({ dt, ...drips.pack() });
  render(0.1);
  const segments = layoutNote(HI, { x: 120, y: 62, width: 560, height: 280 }, 2000);
  let id = 0;
  let previous = segments[0];
  for (const s of segments) {
    if (s !== previous && (s.ax !== previous.bx || s.ay !== previous.by)) drips.endStroke(id++);
    renderer.wipe(s);
    drips.wipe(id, s);
    previous = s;
  }
  drips.endStroke(id);
  for (let t = 0; t < 4.6; t += 0.04) {
    drips.update(0.04);
    render(0.04);
  }
  return canvas.toDataURL('image/jpeg', 0.9);
}

const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${body}</svg>\n`;

/** A fogged round mirror with a heart wiped into it. */
const MIRROR = `<defs>
<linearGradient id="f" x2=".6" y2="1"><stop stop-color="#f6f9fa"/><stop offset="1" stop-color="#b9c5cc"/></linearGradient>
<linearGradient id="g" x2=".4" y2="1"><stop stop-color="#5d717d"/><stop offset="1" stop-color="#2f3f49"/></linearGradient>
</defs>
<circle cx="32" cy="32" r="30" fill="url(#f)" stroke="#8c9ca5" stroke-width="2"/>
<path d="M32 48C20 38 15 32 15 25.5C15 20 19 17 23.2 17C27 17 30.4 19.2 32 22.6C33.6 19.2 37 17 40.8 17C45 17 49 20 49 25.5C49 32 44 38 32 48Z" fill="url(#g)" stroke="url(#g)" stroke-width="3" stroke-linejoin="round"/>`;

async function png(source: string, size: number): Promise<string> {
  const image = new Image(size, size);
  image.src = `data:image/svg+xml,${encodeURIComponent(source)}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  canvas.getContext('2d')!.drawImage(image, 0, 0, size, size);
  return canvas.toDataURL('image/png');
}

try {
  const icon = svg(MIRROR);
  // iOS fills transparent corners with black, so this one has its own background.
  const tile = svg(`<rect width="64" height="64" fill="#dfe5e8"/><g transform="translate(5.5 5.5) scale(.828)">${MIRROR}</g>`);
  await fetch('/save', {
    method: 'POST',
    body: JSON.stringify({
      'og.jpg': preview(),
      'favicon.svg': `data:image/svg+xml;base64,${btoa(icon)}`,
      'favicon.png': await png(icon, 48),
      'apple-touch-icon.png': await png(tile, 180),
    }),
  });
} catch (error) {
  await fetch('/save', { method: 'POST', body: JSON.stringify({ error: String(error) }) });
}
