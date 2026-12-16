import { compressToEncodedURIComponent, decompressFromEncodedURIComponent } from 'lz-string';
import { config } from './config';
import type { Segment, Stroke } from './types';

/**
 * A note that travels in the URL hash, so it never touches a server.
 *
 * Coordinates are measured in "screens": 1 = the shorter side of the sender's screen.
 * The writing's bounding box is quantized to 0–1023 with one scale for both axes, so
 * proportions survive any screen. Numbers become one character each, then lz-string:
 *
 *   version, extent (‰ of a screen), line width (‰), then per stroke:
 *   point count, x, y, and zigzag-coded steps to each next point · last: checksum
 */

export interface Note {
  /** Line width and size of the writing, in sender screens. */
  width: number;
  w: number;
  h: number;
  strokes: { x: number; y: number }[][];
}

type Point = { x: number; y: number };

const VERSION = 1;
const GRID = 1023;
const MAX_NUMBERS = 40000;
const KEY = '#n=';

/** The compressed note for a link, or '' if there is nothing to send. */
export function encodeNote(strokes: Stroke[], width: number, height: number): string {
  const screen = Math.min(width, height);
  const lines = strokes
    .filter((s) => s.points.length)
    .map((s) => simplify(
      s.points.map((p) => ({ x: (p.x * width) / screen, y: (p.y * height) / screen })),
      config.note.simplify,
    ));
  if (!lines.length) return '';

  const all = lines.flat();
  const left = all.reduce((m, p) => Math.min(m, p.x), Infinity);
  const top = all.reduce((m, p) => Math.min(m, p.y), Infinity);
  const extent = all.reduce((m, p) => Math.max(m, p.x - left, p.y - top), 0.001);

  const out = [VERSION, Math.ceil(extent * 1000), Math.round((strokes[0].size / screen) * 1000)];
  const step = out[1] / 1000 / GRID;
  for (const line of lines) {
    const cells = line
      .map((p) => [Math.round((p.x - left) / step), Math.round((p.y - top) / step)])
      .filter((c, i, list) => !i || c[0] !== list[i - 1][0] || c[1] !== list[i - 1][1]);
    out.push(cells.length, ...cells[0]);
    for (let i = 1; i < cells.length; i++) {
      out.push(zigzag(cells[i][0] - cells[i - 1][0]), zigzag(cells[i][1] - cells[i - 1][1]));
    }
  }
  out.push(checksum(out));
  const text = compressToEncodedURIComponent(out.map((n) => String.fromCharCode(n)).join(''));
  // Chat apps may leave a closing symbol out of the link; anything after the data is ignored.
  return /\w$/.test(text) ? text : `${text}A`;
}

/** null for anything that isn't a complete, undamaged note. */
export function decodeNote(text: string): Note | null {
  if (!text || text.length > config.note.maxChars * 2) return null;
  let raw: string | null = null;
  try {
    // Some apps percent-encode the + and $ signs on the way.
    raw = decompressFromEncodedURIComponent(decodeURIComponent(text));
  } catch {
    return null;
  }
  if (!raw || raw.length < 7 || raw.length > MAX_NUMBERS) return null;

  const data = Array.from({ length: raw.length }, (_, i) => raw.charCodeAt(i));
  if (data.pop() !== checksum(data) || data[0] !== VERSION || !data[1] || !data[2]) return null;
  const step = data[1] / 1000 / GRID;
  const note: Note = { width: data[2] / 1000, w: 0, h: 0, strokes: [] };
  let i = 3;
  while (i < data.length) {
    const count = data[i++];
    if (!count || i + count * 2 > data.length) return null;
    let x = data[i++];
    let y = data[i++];
    const line: Point[] = [];
    for (let n = 0; n < count; n++) {
      if (n) {
        x += unzigzag(data[i++]);
        y += unzigzag(data[i++]);
      }
      if (x < 0 || y < 0 || x > GRID || y > GRID) return null;
      line.push({ x: x * step, y: y * step });
      note.w = Math.max(note.w, x * step);
      note.h = Math.max(note.h, y * step);
    }
    note.strokes.push(line);
  }
  return note;
}

/** Where links point: the public address once deployed, this page while developing. */
const home = () => __SITE__ || location.origin;

/** A link that carries the whole note. Works without any server. */
export function noteLink(encoded: string): string {
  return `${home()}/${KEY}${encoded}`;
}

/**
 * A short link (/n/<id>) to the note, kept by api/notes.ts for 30 days.
 * Offline, over the rate limit or without storage, it's the long link instead.
 */
export async function shareLink(encoded: string): Promise<string> {
  try {
    const response = await fetch('/api/notes', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: encoded,
      signal: AbortSignal.timeout(5000),
    });
    const { id } = response.ok ? await response.json() : {};
    if (typeof id === 'string' && SHORT_ID.test(id)) return `${home()}/n/${id}`;
  } catch {
    // fall through to the long link
  }
  return noteLink(encoded);
}

const SHORT = /^\/n(\/|$)/;
const SHORT_ID = /^[A-Za-z0-9]{8}$/;

export type Opened = { kind: 'none' } | { kind: 'broken' } | { kind: 'note'; note: Note };

/** What the page was opened with: a short link, a long one, or no note at all. */
export async function openLink(): Promise<Opened> {
  if (!SHORT.test(location.pathname)) return readHash();
  const id = location.pathname.split('/')[2] ?? '';
  if (!SHORT_ID.test(id)) return { kind: 'broken' };
  try {
    const response = await fetch(`/api/notes?id=${id}`, { signal: AbortSignal.timeout(10000) });
    const note = response.ok ? decodeNote(await response.text()) : null;
    return note ? { kind: 'note', note } : { kind: 'broken' };
  } catch {
    return { kind: 'broken' };
  }
}

/** What the current URL's hash holds: no note at all, a readable one, or a broken one. */
export function readHash(): Opened {
  if (!/^#n\b/.test(location.hash)) return { kind: 'none' };
  const note = location.hash.startsWith(KEY) ? decodeNote(location.hash.slice(KEY.length)) : null;
  return note ? { kind: 'note', note } : { kind: 'broken' };
}

/** Back to a plain mirror's address: no note in the hash, no short link. */
export function clearHash(): void {
  const path = SHORT.test(location.pathname) ? '/' : location.pathname;
  history.replaceState(null, '', path + location.search);
}

export interface Area { x: number; y: number; width: number; height: number }

/**
 * Lays the note out on this screen: centred in the area, in proportion, with the line as
 * wide relative to this screen as it was on the sender's, or smaller if it has to fit.
 */
export function layoutNote(note: Note, area: Area, screen: number): Segment[] {
  const scale = Math.min(screen, area.width / (note.w + note.width), area.height / (note.h + note.width));
  const left = area.x + (area.width - note.w * scale) / 2;
  const top = area.y + (area.height - note.h * scale) / 2;
  const r = (note.width * scale) / 2;
  const segments: Segment[] = [];
  for (const stroke of note.strokes) {
    const line = stroke.map((p) => ({ x: left + p.x * scale, y: top + p.y * scale }));
    const path = smooth(line);
    for (let i = 0; i < Math.max(1, path.length - 1); i++) {
      const a = path[i];
      const b = path[i + 1] ?? a;
      segments.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y, ra: r, rb: r, strength: 1 });
    }
  }
  return segments;
}

/** Ramer–Douglas–Peucker, without recursion so a very long stroke can't overflow the stack. */
function simplify(points: Point[], tolerance: number): Point[] {
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [from, to] = stack.pop()!;
    const a = points[from];
    const b = points[to];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    let worst = tolerance;
    let at = -1;
    for (let i = from + 1; i < to; i++) {
      const p = points[i];
      const t = len2 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
      const d = Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
      if (d > worst) { worst = d; at = i; }
    }
    if (at > 0) {
      keep[at] = 1;
      stack.push([from, at], [at, to]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Centripetal Catmull-Rom through the points; real corners stay corners. */
function smooth(line: Point[]): Point[] {
  const out: Point[] = [line[0]];
  const corner = (i: number): boolean => {
    const a = line[i - 1], b = line[i], c = line[i + 1];
    if (!a || !c) return true;
    const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
    return dot < 0.2 * Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(c.x - b.x, c.y - b.y);
  };
  const beyond = (a: Point, b: Point): Point => ({ x: 2 * a.x - b.x, y: 2 * a.y - b.y });
  const lerp = (a: Point, b: Point, ta: number, tb: number, t: number): Point => {
    const k = (t - ta) / (tb - ta);
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
  };
  for (let i = 0; i < line.length - 1; i++) {
    const p1 = line[i];
    const p2 = line[i + 1];
    const p0 = corner(i) ? beyond(p1, p2) : line[i - 1];
    const p3 = corner(i + 1) ? beyond(p2, p1) : line[i + 2];
    const gap = (a: Point, b: Point) => Math.max(1e-3, Math.sqrt(Math.hypot(b.x - a.x, b.y - a.y)));
    const t1 = gap(p0, p1);
    const t2 = t1 + gap(p1, p2);
    const t3 = t2 + gap(p2, p3);
    const steps = Math.max(1, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / 5));
    for (let n = 1; n <= steps; n++) {
      const t = t1 + ((t2 - t1) * n) / steps;
      const a1 = lerp(p0, p1, 0, t1, t);
      const a2 = lerp(p1, p2, t1, t2, t);
      const a3 = lerp(p2, p3, t2, t3, t);
      out.push(lerp(lerp(a1, a2, 0, t2, t), lerp(a2, a3, t1, t3, t), t1, t2, t));
    }
  }
  return out;
}

const zigzag = (n: number) => (n << 1) ^ (n >> 31);
const unzigzag = (n: number) => (n >>> 1) ^ -(n & 1);
const checksum = (data: number[]) => data.reduce((h, n) => ((h ^ n) * 16777619) >>> 0, 2166136261) % 65521;
