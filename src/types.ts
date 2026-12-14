/** x, y normalized 0–1 to the viewport; t in ms since the note's first touch. */
export interface StrokePoint {
  x: number;
  y: number;
  t: number;
}

export interface Stroke {
  /** Line width in CSS px. */
  size: number;
  points: StrokePoint[];
}

/** One piece of a wiped line, in CSS pixels (y down). */
export interface Segment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  ra: number;
  rb: number;
  /** 0–1: how thoroughly the fog is removed. Weaker marks fog over sooner. */
  strength: number;
}

/**
 * How far existing writing moves when the viewport changes (e.g. rotation): it keeps
 * its size and stays centred, so letters never stretch and turning back restores them.
 */
export function recenter(oldW: number, oldH: number, width: number, height: number) {
  return { dx: Math.trunc((width - oldW) / 2), dy: Math.trunc((height - oldH) / 2) };
}

/** Floats per drop in the packed array: x, y, radius, stretch, alpha, seed. */
export const DROP_STRIDE = 6;

export interface Frame {
  /** Seconds since the last frame (real time, not clamped). */
  dt: number;
  drops: Float32Array;
  dropCount: number;
}

export interface Renderer {
  readonly kind: 'webgl2' | 'canvas2d';
  /** The camera feed to reflect, or null for the plain gradient. */
  setVideo(video: HTMLVideoElement | null): void;
  resize(width: number, height: number, dpr: number): void;
  wipe(segment: Segment): void;
  /** Softly fog over everything currently wiped. */
  refogAll(seconds: number): void;
  /**
   * Recipient's mirror: these lines never fog, the rest does as far as setVapour() says.
   * null goes back to a normal, fully fogged mirror.
   */
  setNote(segments: Segment[] | null): void;
  /**
   * Breath on the recipient's mirror, 0 = clean glass, 1 = fully steamed.
   * everywhere: steam the whole glass even if blooms are configured to stay small.
   */
  setVapour(level: number, everywhere: boolean): void;
  /** Breath on the sender's mirror grew from one level to the next, fogging what it reached. */
  bloom(from: number, to: number): void;
  /** Config changed while running (tuning panel): rebuild whatever was baked from it. */
  refresh(): void;
  render(frame: Frame): void;
}
