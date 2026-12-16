import './style.css';
import { bloomAt } from './bloom';
import { Breath, Puffs } from './breath';
import { Camera } from './camera';
import { Canvas2DRenderer } from './canvas2d';
import { config } from './config';
import { Drips } from './drips';
import { Input } from './input';
import { Mic } from './mic';
import { clearHash, encodeNote, layoutNote, openLink, shareLink } from './note';
import type { Renderer, Segment } from './types';
import { UI, type Mode } from './ui';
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

/** The note in this page's link, if any. Dropped when the recipient starts writing a reply. */
// A short link has to be fetched first; until then the page shows plain fog.
const opened = await openLink();
let note = opened.kind === 'note' ? opened.note : null;
let noteSegments: Segment[] = [];
// Opening another note in the same tab only changes the hash, so start over.
window.addEventListener('hashchange', () => location.reload());

const drips = new Drips((trail) => renderer.wipe(trail));
let reflection: HTMLVideoElement | null = null;
const camera = new Camera(() => {
  reflection = null;
  renderer.setVideo(null);
  ui.showCameraOff();
});
const mic = new Mic(() => ui.showMicOff(!!note));
const ui = new UI(document.querySelector('#ui')!, { none: 'write', note: 'read', broken: 'lost' }[opened.kind] as Mode, {
  onStart: async () => {
    if (opened.kind === 'broken') clearHash();
    mic.unlock();
    const got = await camera.start();
    if (!mic.listen(got.mic)) ui.showMicOff(!!note);
    if (got.camera) {
      reflection = camera.video;
      renderer.setVideo(reflection);
    } else {
      ui.showCameraOff();
    }
  },
  onWipeAll: () => steamUp(config.refog.wipeAllSeconds),
  onSend: send,
  onWriteAnother: () => {
    ui.showWriting();
    input.enabled = true;
  },
  onBreathe: (holding) => {
    if (!note) return; // already replying
    if (holding) breath.hold();
    else breath.release();
  },
  onReply: reply,
});
const input = new Input(canvas, {
  onSegment: (id, segment) => {
    renderer.wipe(segment);
    drips.wipe(id, segment);
  },
  onEnd: (id) => drips.endStroke(id),
  onChange: () => ui.setCanSend(input.strokes.length > 0),
});
input.enabled = !note;

const breath = new Breath({
  onSteamed: () => drips.weep(lowPoints(noteSegments, config.note.drips)),
  onLifting: () => drips.dismissAll(config.note.evaporateSeconds * 0.5),
  onClear: () => {
    placeNote(); // also dries up the trails of old drips
  },
});
/** The sender's own breath, which fogs over what it reaches. */
const puffs = new Puffs();
/** Breath that reached the glass since the strokes were last checked. */
let puffed: { from: number; to: number } | null = null;
let sinceErase = 0;
/** Rubbing and tapping the phone sounds a lot like breath, so wait until the finger is gone. */
let sinceDrawing = Infinity;

function breatheOnWriting(dt: number): void {
  sinceDrawing = input.drawing ? 0 : sinceDrawing + dt;
  const listening = input.enabled && sinceDrawing > 0.5;
  const grown = puffs.update(dt, listening ? mic.reading.intensity : 0);
  if (grown) {
    renderer.bloom(grown.from, grown.to);
    puffed = { from: puffed?.from ?? grown.from, to: grown.to };
  }
  sinceErase += dt;
  if (!puffed || (grown && sinceErase < 0.1)) return;
  // Writing that disappeared into the fog is no longer part of the note.
  const width = window.innerWidth;
  const height = window.innerHeight;
  const { from, to } = puffed;
  const fog = (x: number, y: number, level: number) => bloomAt(x, y, width, height, level);
  input.fade((x, y) => (1 - fog(x, y, to)) / Math.max(1 - fog(x, y, from), 1e-3));
  drips.fogOver((x, y) => fog(x, y, to) > 0.6);
  sinceErase = 0;
  puffed = null;
}
/** Seconds left of the change from reading to writing. */
let turning = 0;

/** Fog takes back everything on the glass. */
function steamUp(seconds: number): void {
  input.clear();
  drips.dismissAll(seconds);
  renderer.refogAll(seconds);
}

function send(): void {
  const encoded = encodeNote(input.strokes, window.innerWidth, window.innerHeight);
  if (!encoded) return;
  if (encoded.length > config.note.maxChars) {
    ui.say(config.ui.tooLong);
    return;
  }
  input.enabled = false;
  ui.showWriting(false);
  steamUp(config.note.hideSeconds);
  // Saving runs while the mirror steams up, so a short link is usually ready in time.
  const link = shareLink(encoded);
  setTimeout(async () => ui.showSheet(await link), config.note.hideSeconds * 1000);
}

function reply(): void {
  clearHash();
  note = null;
  noteSegments = [];
  turning = config.note.breatheSeconds;
  breath.hold();
  steamUp(turning * 0.8);
  ui.showWriting();
  if (mic.reading.state === 'off') ui.showMicOff(false);
}

/** Lays the note out for this screen, clear of the wordmark and the controls. */
function placeNote(): void {
  if (!note) return;
  const width = window.innerWidth;
  const height = window.innerHeight;
  // Matches the .reader layout in style.css: controls below, or beside it on low screens.
  const low = height <= 500;
  const inset = (edge: string) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(`--safe-${edge}`)) || 0;
  const side = low ? 184 + Math.max(16, inset('left'), inset('right')) : 24;
  const top = (low ? 24 : 72) + inset('top');
  const bottom = (low ? 24 : 250) + inset('bottom');
  const area = { x: side, y: top, width: Math.max(40, width - side * 2), height: Math.max(40, height - top - bottom) };
  noteSegments = layoutNote(note, area, Math.min(width, height));
  renderer.setNote(noteSegments);
}

/** Where water would gather: low spots of the writing, well apart from each other. */
function lowPoints(segments: Segment[], count: number): { x: number; y: number }[] {
  const ends = segments
    .filter((s, i) => {
      const next = segments[i + 1];
      const joined = next && next.ax === s.bx && next.ay === s.by;
      return s.by >= s.ay && (!joined || next.by < next.ay);
    })
    .map((s) => ({ x: s.bx, y: s.by + s.rb * 0.8 }))
    .sort(() => Math.random() - 0.5);
  const spots: { x: number; y: number }[] = [];
  for (const p of ends) {
    if (spots.length < count && spots.every((q) => Math.abs(q.x - p.x) > 24)) spots.push(p);
  }
  return spots;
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
  if (width !== laidOut.width || height !== laidOut.height) placeNote();
  laidOut = { width, height };
}
let laidOut = { width: 0, height: 0 };
window.addEventListener('resize', resize);
resize();

// The mirror is the whole page: pulling down must never reload it and lose the note.
// Only panels that really scroll may be dragged.
document.addEventListener('touchmove', (e) => {
  if (e.target instanceof Element && e.target.closest('.tune-body, .about')) return;
  if (e.cancelable) e.preventDefault();
}, { passive: false });

// Phones may drop the GPU context in the background; come back with a freshly fogged mirror.
let contextLost = false;
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  contextLost = true;
});
canvas.addEventListener('webglcontextrestored', () => {
  contextLost = false;
  input.clear();
  drips.dismissAll(0);
  renderer = createRenderer();
  renderer.setVideo(reflection);
  laidOut.width = 0;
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

  mic.update(dt);
  if (note || turning > 0) {
    breath.update(dt, note ? mic.reading.intensity : 0);
    renderer.setVapour(breath.level, !note);
    ui.showHint(!breath.level);
    ui.pulse(mic.reading.intensity);
    if (!note && (turning -= dt) <= 0) {
      renderer.setNote(null);
      input.enabled = true;
    }
  } else {
    breatheOnWriting(dt);
  }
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
  }, mic.reading));
}

if (import.meta.env.DEV) {
  // Handy in the console: misted.strokes, misted.stats()
  Object.assign(window, {
    misted: {
      config,
      strokes: input.strokes,
      mic: mic.reading,
      stats: () => ({ renderer: renderer.kind, fps: Math.round(1000 / frameMs), dpr: currentDpr() }),
    },
  });
}
