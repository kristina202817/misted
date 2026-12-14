import './debug.css';
import { copyText } from './clipboard';
import { config } from './config';
import type { MicReading } from './mic';

/** Tuning panel for ?debug=1: a live control for every visual value in config.ts. */

type Value = number | string | boolean;
type Group = Record<string, Value>;

/** [min, max, step] for every number. Anything missing gets a range around its default. */
const RANGES: Record<string, [number, number, number]> = {
  'render.maxDpr': [1, 3, 0.25],
  'render.minDpr': [0.75, 3, 0.05],
  'camera.width': [320, 1280, 80],
  'camera.height': [240, 720, 40],
  'camera.fadeSeconds': [0.1, 5, 0.1],
  'fog.blur': [2, 60, 1],
  'fog.milk': [0, 0.8, 0.01],
  'fog.brightness': [1, 1.5, 0.01],
  'fog.contrast': [0.3, 1, 0.01],
  'fog.saturation': [0, 1.5, 0.01],
  'droplets.microMin': [0.3, 3, 0.1],
  'droplets.microMax': [1, 6, 0.1],
  'droplets.microCoverage': [0, 1.5, 0.01],
  'droplets.microOpacity': [0, 1, 0.01],
  'droplets.largeMin': [1, 10, 0.1],
  'droplets.largeMax': [3, 20, 0.5],
  'droplets.largeCoverage': [0, 1.5, 0.01],
  'droplets.largeTopFade': [0, 1, 0.01],
  'droplets.refraction': [0, 120, 1],
  'droplets.highlight': [0, 1.5, 0.01],
  'droplets.rimShade': [0, 1, 0.01],
  'brush.sizeTouch': [8, 80, 1],
  'brush.sizeMouse': [8, 80, 1],
  'brush.feather': [1, 24, 0.5],
  'brush.irregularity': [0, 6, 0.1],
  'brush.speedResponse': [0, 0.6, 0.01],
  'water.edge': [0, 1, 0.01],
  'water.dryingSeconds': [1, 60, 1],
  'water.beadsPer100px': [0, 40, 1],
  'water.beadMin': [0.3, 4, 0.1],
  'water.beadMax': [0.5, 8, 0.1],
  'water.residuePer100px': [0, 20, 0.5],
  'water.maxBeads': [0, 1100, 50],
  'refog.seconds': [3, 180, 1],
  'refog.holdSeconds': [0, 30, 0.5],
  'refog.unevenness': [0, 0.9, 0.01],
  'refog.wipeAllSeconds': [0.2, 5, 0.1],
  'drips.waterNeeded': [200, 8000, 100],
  'drips.maxPerStroke': [0, 12, 1],
  'drips.maxActive': [0, 40, 1],
  'drips.pauseSeconds': [0.1, 2, 0.05],
  'drips.sizeMin': [0.5, 8, 0.1],
  'drips.sizeMax': [0.5, 10, 0.1],
  'drips.gatherMin': [0, 5, 0.1],
  'drips.gatherMax': [0, 8, 0.1],
  'drips.speed': [5, 300, 5],
  'drips.lengthMin': [0, 1, 0.01],
  'drips.lengthMax': [0, 1, 0.01],
  'drips.trailWidth': [0.2, 2, 0.05],
  'drips.trailClarity': [0, 1, 0.01],
  'breath.threshold': [2, 40, 0.5],
  'breath.sensitivity': [0.2, 4, 0.1],
  'breath.flatness': [0, 0.9, 0.01],
  'breath.lowShare': [0, 1, 0.01],
  'breath.pitch': [0, 1, 0.01],
  'breath.sustainSeconds': [0, 1, 0.01],
  'breath.calibrateSeconds': [0.2, 5, 0.1],
  'breath.bloomSpeed': [0.2, 4, 0.1],
  'breath.bloomSize': [0.2, 2, 0.05],
  'breath.bloomSoftness': [0.1, 2, 0.05],
  'breath.originY': [0, 1, 0.01],
  'note.maxChars': [500, 12000, 100],
  'note.simplify': [0.0005, 0.01, 0.0005],
  'note.hideSeconds': [0.3, 5, 0.1],
  'note.breatheSeconds': [0.3, 5, 0.1],
  'note.lingerSeconds': [0, 30, 0.5],
  'note.evaporateSeconds': [0.5, 20, 0.5],
  'note.drips': [0, 10, 1],
};

/** The groups worth reaching first. The rest follow in config order. */
const FIRST = ['breath', 'fog', 'droplets', 'brush', 'water', 'refog', 'drips'];

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

const words = (key: string) => key.replace(/([a-z])([A-Z0-9])/g, '$1 $2').toLowerCase();

/** Bars for what the microphone hears right now; the marks are the limits set below them. */
function breathMeter(reading: MicReading): HTMLElement {
  const { breath } = config;
  const root = element('div', 'meter');
  const state = element('p', 'meter-state');
  root.append(state);
  const rows = ([
    ['breath', () => reading.intensity, () => null, () => reading.intensity.toFixed(2)],
    ['loudness', () => reading.loudness / 40, () => breath.threshold / 40, () => `${reading.loudness.toFixed(0)} dB`],
    ['flatness', () => reading.flatness, () => breath.flatness, () => reading.flatness.toFixed(2)],
    ['low share', () => reading.lowShare, () => breath.lowShare, () => reading.lowShare.toFixed(2)],
    ['pitch', () => reading.pitch, () => breath.pitch, () => reading.pitch.toFixed(2)],
  ] as [string, () => number, () => number | null, () => string][]).map(([name, value, limit, text]) => {
    const row = element('div', 'meter-row');
    const bar = element('div', 'meter-bar');
    const fill = element('i');
    const mark = element('b');
    const output = element('span');
    bar.append(fill, mark);
    row.append(element('span', '', name), bar, output);
    root.append(row);
    return () => {
      const at = limit();
      fill.style.transform = `scaleX(${Math.min(1, Math.max(0, value()))})`;
      mark.hidden = at === null;
      mark.style.left = `${(at ?? 0) * 100}%`;
      // Green = speaks for breath. Pitch is the one that speaks against it.
      row.classList.toggle('is-over', at === null ? value() > 0 : (value() >= at) !== (name === 'pitch'));
      output.textContent = text();
    };
  });
  const tick = () => {
    requestAnimationFrame(tick);
    if (!root.offsetParent) return; // panel or section closed
    state.textContent = { off: 'Mic is off', calibrating: 'Learning the room…', listening: 'Listening' }[reading.state];
    for (const row of rows) row();
  };
  tick();
  return root;
}

export function openDebugPanel(onChange: (path: string) => void, reading: MicReading): void {
  // Interface texts are copy, not tuning, so they get no control (they are still in the JSON).
  const { ui: _texts, ...tunable } = config;
  const groups = tunable as unknown as Record<string, Group>;
  const defaults = structuredClone(groups);
  const syncs: (() => void)[] = [];

  const control = (group: string, key: string): HTMLElement => {
    const path = `${group}.${key}`;
    const initial = groups[group][key];
    const row = element('label', 'tune-row');
    const input = element('input');
    const output = element('output');
    row.append(element('span', '', words(key)), output, input);

    if (typeof initial === 'number') {
      const [min, max, step] = RANGES[path] ?? [0, initial * 3 || 1, 0.01];
      input.type = 'range';
      Object.assign(input, { min: `${min}`, max: `${max}`, step: `${step}` });
    } else {
      input.type = typeof initial === 'boolean' ? 'checkbox' : 'color';
    }
    const sync = () => {
      const value = groups[group][key];
      if (typeof value === 'boolean') input.checked = value;
      else input.value = String(value);
      output.textContent = typeof value === 'boolean' ? (value ? 'on' : 'off') : String(value);
      row.classList.toggle('is-changed', value !== defaults[group][key]);
    };
    input.addEventListener('input', () => {
      groups[group][key] =
        typeof initial === 'number' ? Number(input.value) : typeof initial === 'boolean' ? input.checked : input.value;
      sync();
      onChange(path);
    });
    syncs.push(sync);
    sync();
    return row;
  };

  const panel = element('section', 'tune');
  panel.setAttribute('aria-label', 'Tuning');
  const toggle = element('button', 'tune-button', 'Tune');
  const copy = element('button', 'tune-button', 'Copy config');
  const reset = element('button', 'tune-button', 'Reset');
  toggle.type = copy.type = reset.type = 'button';
  copy.setAttribute('aria-live', 'polite');

  const body = element('div', 'tune-body');
  const names = [...FIRST, ...Object.keys(groups).filter((g) => !FIRST.includes(g))];
  for (const name of names) {
    const section = element('details');
    section.open = name === 'breath';
    section.append(element('summary', '', name));
    if (name === 'breath') section.append(breathMeter(reading));
    section.append(...Object.keys(groups[name]).map((key) => control(name, key)));
    body.append(section);
  }

  const setOpen = (open: boolean) => {
    panel.classList.toggle('is-open', open);
    toggle.textContent = open ? 'Hide' : 'Tune';
    toggle.setAttribute('aria-expanded', String(open));
  };
  toggle.addEventListener('click', () => setOpen(!panel.classList.contains('is-open')));
  setOpen(false);

  let restore = 0;
  copy.addEventListener('click', async () => {
    const ok = await copyText(JSON.stringify(config, null, 2));
    copy.textContent = ok ? 'Copied' : 'Copy failed';
    clearTimeout(restore);
    restore = window.setTimeout(() => { copy.textContent = 'Copy config'; }, 1600);
  });
  reset.addEventListener('click', () => {
    for (const name of names) Object.assign(groups[name], defaults[name]);
    for (const sync of syncs) sync();
    onChange('*');
  });

  const bar = element('div', 'tune-bar');
  bar.append(copy, reset, toggle);
  panel.append(bar, body);
  document.body.append(panel);
}
