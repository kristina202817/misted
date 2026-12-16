/**
 * Every tweakable value lives here. Lengths are CSS pixels unless noted,
 * times are seconds, colours are hex. The page reloads when you save.
 *
 * Open the page with ?debug=1 to try values live and copy them as JSON.
 * Fog too dense? Lower fog.milk first, then fog.blur, then droplets.microOpacity.
 */
export const config = {
  render: {
    /** devicePixelRatio cap. */
    maxDpr: 2,
    /** Lower the resolution automatically if frames get slow, but never below minDpr. */
    adaptive: true,
    minDpr: 1.6,
  },

  camera: {
    width: 1280,
    height: 720,
    /** Fade from blank glass to the camera. */
    fadeSeconds: 1.2,
    /** Soft gradient shown when there is no camera. */
    offTop: '#a3b1ba',
    offBottom: '#5b6b75',
  },

  /** How the reflection looks through full fog. Everything scales with local fog density. */
  fog: {
    /** Blur radius (gaussian sigma) of the camera. */
    blur: 9,
    /** Share of cool white mixed in, 0–1. This is the "opacity" of the fog. */
    milk: 0.21,
    color: '#eef1f3',
    /** 1 = unchanged. Lower contrast lifts the darks towards the fog colour; it never dims the lights. */
    brightness: 1.34,
    contrast: 0.87,
    saturation: 0.81,
  },

  /** Droplets are clear water: they show a displaced, brightened piece of the camera. */
  droplets: {
    /** Micro-condensation: diameter range, how much of the glass it covers, how visible it is. */
    microMin: 0.5,
    microMax: 2,
    microCoverage: 0.85,
    microOpacity: 0.42,
    /** Larger drops: diameter range and how many there are. */
    largeMin: 3,
    largeMax: 8,
    largeCoverage: 0.35,
    /** How much rarer large drops get towards the top, 0–1. */
    largeTopFade: 0.85,
    /** How far a droplet bends the view. Higher = more inverted, more contrast. */
    refraction: 34,
    /** Specular glint from the top-left, and the thin dark rim opposite it, 0–1. */
    highlight: 0.8,
    rimShade: 0.3,
  },

  brush: {
    /** Visible stroke width. */
    sizeTouch: 28,
    sizeMouse: 30,
    /** Width of the soft transition from clean to fogged. */
    feather: 8,
    /** Wobble of the edge in px. */
    irregularity: 1.6,
    /** Slow strokes get up to this much wider, fast ones thinner. */
    speedResponse: 0.15,
  },

  /** Water the finger pushes aside. */
  water: {
    /** Brightness of the thin wet edge along strokes, 0–1, and how long it lasts. */
    edge: 0.53,
    dryingSeconds: 44,
    /** Beads gathered along each 100 px of stroke, and their radius range. */
    beadsPer100px: 13,
    beadMin: 0.8,
    beadMax: 5.5,
    /** Tiny drops the finger leaves behind on the clean glass, per 100 px. */
    residuePer100px: 5,
    maxBeads: 300,
  },

  refog: {
    /** Time for clean glass to fog over completely. */
    seconds: 40,
    /** Wiped glass stays perfectly clear this long before fog starts returning. */
    holdSeconds: 6,
    /** Gentle low-frequency variation in that speed, 0–1. */
    unevenness: 0.22,
    /** Duration of the "Wipe all" breath. */
    wipeAllSeconds: 1.2,
  },

  drips: {
    /** Water (in px² of wiped fog) that must collect in one spot before it runs. */
    waterNeeded: 2000,
    maxPerStroke: 4,
    maxActive: 12,
    /** A finger resting this long lets go of the water it carries. */
    pauseSeconds: 0.35,
    /** Drop radius. */
    sizeMin: 2.2,
    sizeMax: 3.8,
    /** Time a drop takes to gather before it runs. */
    gatherMin: 0.8,
    gatherMax: 2.4,
    /** Top sliding speed, px/s. */
    speed: 75,
    /** Run length as a fraction of screen height. */
    lengthMin: 0.07,
    lengthMax: 0.32,
    /** Trail width relative to the drop, and how clean it wipes the glass (0–1). */
    trailWidth: 0.95,
    trailClarity: 1,
  },

  /** Notes sent as a link. */
  note: {
    /** Longest link content, in characters. Very long links break in some chat apps. */
    maxChars: 6000,
    /** Detail dropped when simplifying strokes, as a fraction of the screen's shorter side. */
    simplify: 0.002,
    /** Sending: how long the mirror takes to steam up over the writing. */
    hideSeconds: 1.5,
    /** Reading: holding the button until the glass is fully steamed. */
    breatheSeconds: 1.5,
    /** Fog stays this long after letting go, then takes this long to lift. */
    lingerSeconds: 6,
    evaporateSeconds: 5,
    /** Drips that start from the letters. */
    drips: 3,
  },

  /** Breathing on the mirror, heard by the microphone. ?debug=1 shows a live meter. */
  breath: {
    /** How much louder than the room a breath must be, in dB. Lower = reacts to softer breath. */
    threshold: 10,
    /** Multiplies the strength of every breath. */
    sensitivity: 1,
    /** How noise-like a sound must be, 0–1. Higher = better at ignoring voices and music. */
    flatness: 0.45,
    /** How much of it must be below 1.5 kHz, 0–1. Higher = ignores hisses and "s" sounds. */
    lowShare: 0.5,
    /** A sound with a clearer pitch than this counts as a voice, 0–1. Lower = stricter. */
    pitch: 0.72,
    /** Shorter sounds don't count. */
    sustainSeconds: 0.15,
    /** Time spent learning the room's noise after the mic turns on. */
    calibrateSeconds: 1,
    /** How fast a full breath spreads; 1 = as fast as holding the button. */
    bloomSpeed: 0.9,
    /** How far it can spread; 1 = just reaches the farthest corner. */
    bloomSize: 1.1,
    /** Width of the soft front, as a share of that distance. */
    bloomSoftness: 0.6,
    /** Where breath lands, as a fraction of the height from the top. */
    originY: 0.7,
  },

  ui: {
    intro: 'A fogged mirror. Wipe it to see yourself.',
    start: 'Turn on mirror',
    starting: 'Turning on…',
    cameraOff: 'Camera off',
    micOff: 'Mic off',
    micOffReading: 'Mic off — hold the button instead',
    wipeAll: 'Wipe all',
    send: 'Send',
    tooLong: 'Keep it short — the mirror is small',
    hidden: 'Your note is hidden in the mist.',
    copyLink: 'Copy link',
    copied: 'Copied',
    copyFailed: 'Copy failed',
    share: 'Share',
    shareTitle: 'Someone left you a note on a misted mirror',
    writeAnother: 'Write another',
    introNote: 'Someone left you a note on this mirror.',
    breatheHint: 'Breathe on the mirror',
    breathe: 'Hold to breathe',
    reply: 'Reply with a note',
    introLost: 'This note has evaporated.',
    writeOwn: 'Write your own',
    about: 'Write a note on a fogged mirror. It stays hidden until someone breathes on the glass.',
    privacy: 'Camera and microphone stay on your device. Nothing is recorded.',
    /** Must match DAYS in api/notes.ts. */
    storage: 'A note you send is stored online so its link can stay short. Notes evaporate after 30 days.',
    madeBy: 'Made by',
    author: 'Kristina',
    /** TODO: your portfolio, e.g. 'https://…'. While it's empty the name isn't clickable. */
    portfolio: '',
    close: 'Close',
  },

  /** What screen readers say. Each starts with the visible text, so voice control works too. */
  labels: {
    start: 'Turn on mirror. Uses the camera and microphone.',
    wipeAll: 'Wipe all writing away',
    send: 'Send this note as a link',
    copyLink: 'Copy link to your note',
    share: 'Share your note',
    writeAnother: 'Write another note',
    breathe: 'Hold to breathe on the mirror',
    reply: 'Reply with a note of your own',
    writeOwn: 'Write your own note. Uses the camera and microphone.',
    about: 'About Misted',
  },
};

/** For people who asked their device for less motion: nothing runs down the glass, fades are brief. */
if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
  config.camera.fadeSeconds = 0.3;
  config.refog.wipeAllSeconds = 0.5;
  config.drips.maxPerStroke = 0;
  config.note.drips = 0;
  config.note.hideSeconds = 0.6;
  config.note.evaporateSeconds = 2;
}

export type Config = typeof config;
