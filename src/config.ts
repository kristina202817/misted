/**
 * Every tweakable value lives here. Lengths are CSS pixels unless noted,
 * times are seconds, colours are hex. The page reloads when you save.
 */
export const config = {
  render: {
    /** devicePixelRatio cap. */
    maxDpr: 2,
    /** Lower the resolution automatically if frames get slow, but never below minDpr. */
    adaptive: true,
    minDpr: 1.25,
    /** Size of the blurred camera image relative to CSS resolution. */
    blurScale: 0.5,
  },

  camera: {
    width: 1280,
    height: 720,
    /** Fade from blank glass to the camera. */
    fadeSeconds: 1.2,
    /** Soft gradient shown when there is no camera. */
    offTop: '#9fb0bb',
    offBottom: '#566873',
  },

  fog: {
    /** Share of the off-white veil over the blurred camera, 0–1. */
    opacity: 0.62,
    color: '#e8ecee',
    /** Gaussian sigma of the camera behind the fog. */
    blur: 20,
    /** Camera colour and contrast left inside the fog, 0–1. */
    saturation: 0.42,
    contrast: 0.7,
    /** Slow, large-scale variation in fog thickness, 0–1. */
    unevenness: 0.16,
  },

  condensation: {
    /** Pitch of the finest droplets. Smaller = denser and finer. */
    microSize: 1.5,
    /** Strength of their highlights / dark edges, 0–1. */
    microHighlight: 0.3,
    microShadow: 0.16,
    /** Share of slightly coarser droplets mixed in, 0–1. */
    coarse: 0.4,
    /** How many large lens droplets there are, 0–1. */
    largeDensity: 0.45,
    /** Their smallest / largest diameter. */
    largeMin: 2,
    largeMax: 7,
    /** How much the large droplets magnify the camera image. */
    magnify: 1.6,
    largeHighlight: 0.75,
  },

  brush: {
    /** Visible stroke width. */
    sizeTouch: 28,
    sizeMouse: 30,
    /** Raggedness of the edge, 0–1. */
    irregularity: 0.09,
    /** Slow strokes get up to this much wider, fast ones thinner. */
    speedResponse: 0.15,
  },

  glass: {
    /** Tint over the clear mirror; white = none. */
    tint: '#f0f5f7',
    /** Extra brightness of the condensation pushed to the stroke's rim, 0–1. */
    rimLight: 0.5,
    /** Small beads left along each 100 px of stroke. */
    beadsPer100px: 20,
    /** Smallest / largest bead radius. */
    beadMin: 0.6,
    beadMax: 2,
    maxBeads: 900,
  },

  refog: {
    /** Time for a wiped line to mist over completely. */
    seconds: 40,
    /** 0 = everything mists at the same rate, 1 = very patchy. */
    unevenness: 0.2,
    /** Duration of the "Wipe all" animation. */
    wipeAllSeconds: 1.4,
    /** How much the whole mirror whitens for a moment during it, 0–1. */
    steamBurst: 0.5,
  },

  drips: {
    maxPerStroke: 3,
    maxActive: 12,
    /** A finger resting this long leaves enough water for a drip. */
    pauseSeconds: 0.35,
    /** Strokes this much wider than the brush count as wide… */
    wideFrom: 1.06,
    /** …and drip about this often per 100 px. */
    widePer100px: 0.45,
    /** Drop radius. */
    sizeMin: 2.2,
    sizeMax: 3.6,
    /** Time a drop takes to gather before it runs. */
    gatherMin: 0.8,
    gatherMax: 2.6,
    /** Top sliding speed, px/s. */
    speed: 80,
    /** Run length as a fraction of screen height. */
    lengthMin: 0.06,
    lengthMax: 0.3,
    /** Trail width relative to the drop, and how long it stays clear (0–1). */
    trailWidth: 0.85,
    trailClarity: 0.8,
  },

  ui: {
    intro: 'A fogged mirror. Wipe it to see yourself.',
    start: 'Turn on mirror',
    starting: 'Turning on…',
    cameraOff: 'Camera off',
  },
};

export type Config = typeof config;
