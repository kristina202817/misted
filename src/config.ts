/**
 * Every tweakable value lives here. Lengths are CSS pixels unless noted,
 * times are seconds, colours are hex. Vite hot-reloads on save.
 */

export interface BokehLight {
  /** Position, 0–1 from the left / top of the screen. */
  x: number;
  y: number;
  /** Radius as a fraction of the screen's shorter side. */
  r: number;
  color: string;
  /** Brightness, 0–1. */
  a: number;
}

const bokeh: BokehLight[] = [
  // Large, soft, far out of focus.
  { x: 0.14, y: 0.12, r: 0.17, color: '#f07a2c', a: 0.6 },
  { x: 0.46, y: 0.06, r: 0.1, color: '#d9738a', a: 0.6 },
  { x: 0.84, y: 0.16, r: 0.2, color: '#e2762f', a: 0.46 },
  { x: 0.62, y: 0.3, r: 0.12, color: '#ff8c3c', a: 0.62 },
  { x: 0.08, y: 0.4, r: 0.14, color: '#cf6a80', a: 0.6 },
  { x: 0.95, y: 0.46, r: 0.12, color: '#d8728a', a: 0.55 },
  { x: 0.26, y: 0.63, r: 0.17, color: '#e06a2a', a: 0.42 },
  { x: 0.04, y: 0.83, r: 0.11, color: '#f08a3e', a: 0.5 },
  { x: 0.46, y: 0.87, r: 0.09, color: '#cc6c80', a: 0.5 },
  // Small ones: they give clear glass something to sparkle with.
  { x: 0.3, y: 0.29, r: 0.045, color: '#ff9440', a: 0.85 },
  { x: 0.41, y: 0.385, r: 0.036, color: '#ff9c50', a: 0.8 },
  { x: 0.54, y: 0.43, r: 0.042, color: '#ff9440', a: 0.85 },
  { x: 0.7, y: 0.42, r: 0.034, color: '#f08ba0', a: 0.75 },
  { x: 0.36, y: 0.5, r: 0.05, color: '#ff8f40', a: 0.6 },
  { x: 0.58, y: 0.57, r: 0.03, color: '#ffa050', a: 0.8 },
  { x: 0.2, y: 0.49, r: 0.026, color: '#ffa050', a: 0.8 },
];

export const config = {
  render: {
    /** devicePixelRatio cap. */
    maxDpr: 2,
    /** Lower the resolution automatically if frames get slow, but never below minDpr. */
    adaptive: true,
    minDpr: 1.25,
    /** Fogged scene is rendered at this fraction of CSS resolution (it's blurred anyway). */
    blurScale: 1 / 6,
    /** Redraw the drifting room every N frames. */
    sceneEveryFrames: 4,
  },

  scene: {
    top: '#1c0d08',
    bottom: '#33170b',
    /** Max 24 lights. */
    bokeh,
    lamp: { x: 0.8, y: 0.76, size: 0.13, color: '#ff7433', intensity: 1 },
    /** Vertical light streaks, 0–1. */
    streaks: 0.3,
    /** 1 = as mixed, higher = richer light. */
    saturation: 1.35,
    /** How far lights wander (fraction of the shorter side) and how fast. */
    driftAmount: 0.014,
    driftSpeed: 1,
  },

  fog: {
    /** 0 = clean glass, 1 = opaque milk. */
    density: 0.66,
    veil: '#cbb5a8',
    /** Base brightness of the veil where no light falls on it. */
    veilLight: 0.5,
    /** How strongly the room's lights glow through the veil. */
    glow: 0.78,
    blur: 26,
    /** Fine condensation grain, 0–1. */
    grain: 0.3,
    /** Overall visibility of the tiny droplets, 0–1. */
    droplets: 0.75,
    /** Share of the larger droplets that exist at all, 0–1. */
    dropletCount: 0.5,
    highlight: 0.6,
  },

  brush: {
    /** Visible stroke width. */
    sizeTouch: 22,
    sizeMouse: 24,
    /** Raggedness of the edge, 0–1. */
    irregularity: 0.15,
    /** Slow strokes get up to this much wider, fast ones thinner. */
    speedResponse: 0.15,
  },

  wet: {
    /** Darkness of the wet edge, 0–1. */
    rimDark: 0.42,
    /** Faint light caught by that edge, 0–1. */
    rimLight: 0.3,
    /** Average number of beads per 100 px of stroke. */
    beadsPer100px: 15,
    /** Smallest / largest bead radius. */
    beadMin: 0.7,
    beadMax: 3.2,
    maxBeads: 900,
  },

  refog: {
    /** Average time for a wiped line to fog over completely. */
    seconds: 26,
    /** 0 = everything fogs at the same rate, 1 = very patchy. */
    unevenness: 0.24,
    /** Duration of the "Wipe all" animation. */
    wipeAllSeconds: 1.8,
  },

  drips: {
    /** Average drips per 100 px of stroke. */
    per100px: 0.55,
    maxPerStroke: 3,
    maxActive: 16,
    /** Drop radius. */
    sizeMin: 2.6,
    sizeMax: 4.4,
    /** Time a drop takes to gather before it runs. */
    gatherMin: 0.7,
    gatherMax: 2.6,
    /** Top sliding speed, px/s. */
    speed: 95,
    /** Run length as a fraction of screen height. */
    lengthMin: 0.05,
    lengthMax: 0.28,
    /** Trail width relative to the drop, and how clear it is (0–1). */
    trailWidth: 0.72,
    trailClarity: 0.7,
  },

  ui: {
    hint: 'Write something on the glass',
    hintFadeSeconds: 0.9,
  },
};

export type Config = typeof config;
