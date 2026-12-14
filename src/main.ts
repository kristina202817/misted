import './style.css';
import { Camera } from './camera';
import { Canvas2DRenderer } from './canvas2d';
import { config } from './config';
import { Drips } from './drips';
import { Input } from './input';
import type { Renderer } from './types';
import { UI } from './ui';
import { WebGLRenderer } from './webgl';

let canvas = document.querySelector<HTMLCanvasElement>('#glass')!;

function createRenderer(): Renderer {
  // ?renderer=2d forces the fallback, for testing.
  if (new URLSearchParams(location.search).get('renderer') !== '2d') {
    const gl = canvas.getContext('webgl2', {
      alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance',
    });
    if (gl) {
      try {
        return new WebGLRenderer(canvas, gl);
      } catch (error) {
        console.warn('WebGL2 setup failed, using Canvas 2D.', error);
        // A canvas keeps its first context type for life, so start from a fresh one.
        const fresh = canvas.cloneNode() as HTMLCanvasElement;
        canvas.replaceWith(fresh);
        canvas = fresh;
      }
    }
  }
  return new Canvas2DRenderer(canvas);
}

let renderer = createRenderer();

const drips = new Drips((trail) => renderer.wipe(trail));
let reflection: HTMLVideoElement | null = null;
const camera = new Camera(() => {
  reflection = null;
  renderer.setVideo(null);
  ui.showCameraOff();
});
const ui = new UI(document.querySelector('#ui')!, {
  onStart: async () => {
    if (await camera.start()) {
      reflection = camera.video;
      renderer.setVideo(reflection);
    } else {
      ui.showCameraOff();
    }
  },
  onWipeAll: wipeAll,
});
const input = new Input(canvas, {
  onSegment: (id, segment) => {
    renderer.wipe(segment);
    drips.wipe(id, segment);
  },
  onEnd: (id) => drips.endStroke(id),
});

function wipeAll(): void {
  input.clear();
  drips.dismissAll();
  renderer.refogAll();
}

/** Drops below 1 on devices that can't keep up. */
let quality = 1;

function currentDpr(): number {
  const { maxDpr, minDpr } = config.render;
  const full = Math.min(window.devicePixelRatio || 1, maxDpr);
  return Math.min(full, Math.max(minDpr, full * quality));
}

function resize(): void {
  const width = window.innerWidth;
  const height = window.innerHeight;
  input.resize(width, height);
  drips.resize(width, height);
  renderer.resize(width, height, currentDpr());
}
window.addEventListener('resize', resize);
resize();

// Phones may drop the GPU context in the background; come back with a freshly fogged mirror.
let contextLost = false;
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  contextLost = true;
});
canvas.addEventListener('webglcontextrestored', () => {
  contextLost = false;
  input.clear();
  drips.dismissAll();
  renderer = createRenderer();
  renderer.setVideo(reflection);
  resize();
});

let last = performance.now();
let frameMs = 16.7;
/** How long frames have been slow without a break; a hiccup (camera starting) resets it. */
let slowFor = 0;
let adaptive = config.render.adaptive;
let msBefore = 0;

function frame(now: number): void {
  requestAnimationFrame(frame);
  const dt = Math.max(0, (now - last) / 1000);
  last = now;
  if (contextLost) return;

  drips.update(dt);
  renderer.render({ dt, ...drips.pack() });

  // Trade a little sharpness for smoothness on slower phones.
  if (dt < 0.1) frameMs += (dt * 1000 - frameMs) * 0.1;
  slowFor = frameMs > 21 ? slowFor + Math.min(dt, 0.1) : 0;
  if (adaptive && slowFor > 2.5) {
    const before = currentDpr();
    // If the last step didn't help, the display itself is capped (e.g. low-power mode): undo and stop.
    const useless = msBefore > 0 && frameMs > msBefore * 0.92;
    if (useless) adaptive = false;
    quality *= useless ? 1 / 0.82 : 0.82;
    msBefore = frameMs;
    slowFor = 0;
    if (currentDpr() !== before) resize();
    else adaptive = false;
  }
}
requestAnimationFrame(frame);

if (new URLSearchParams(location.search).get('debug') === '1') {
  let queued = false;
  void import('./debug').then(({ openDebugPanel }) => openDebugPanel((path) => {
    if (path === '*' || path.startsWith('render.')) {
      quality = 1;
      msBefore = slowFor = 0;
      adaptive = config.render.adaptive;
    }
    if (path === 'camera.width' || path === 'camera.height' || path === '*') camera.applySize();
    if (queued) return;
    queued = true;
    // Sliders fire faster than frames; droplets only need baking once per frame.
    requestAnimationFrame(() => {
      queued = false;
      resize();
      renderer.refresh();
    });
  }));
}

if (import.meta.env.DEV) {
  // Handy in the console: misted.strokes, misted.stats()
  Object.assign(window, {
    misted: {
      config,
      strokes: input.strokes,
      stats: () => ({ renderer: renderer.kind, fps: Math.round(1000 / frameMs), dpr: currentDpr() }),
    },
  });
}
