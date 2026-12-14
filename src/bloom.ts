import { config } from './config';
import type { Program } from './gl';

/**
 * The shape of a breath on glass: it lands near the lower middle and spreads outwards
 * with a soft, uneven front. level 0 = nothing yet, 1 = as far as breath.bloomSize reaches.
 * The same maths exists twice: on the GPU for the fog, and here to know which strokes it hid.
 */

const IRREGULAR = 0.34;

/** GLSL, needs NOISE. p and css are in CSS px with y up. */
export const BLOOM = `
uniform float uBloomReach, uBloomSoft, uBloomY;
float bloom(vec2 p, vec2 css, float level) {
  vec2 from = css * vec2(0.5, uBloomY);
  float far = length(max(from, css - from));
  float n = vnoise(p / 115.0 + 20.0) * 0.65 + vnoise(p / 44.0 + 70.0) * 0.35;
  float delay = clamp(length(p - from) / far + (n - 0.5) * ${IRREGULAR}, 0.0, 1.0) / uBloomReach;
  return smoothstep(0.0, 1.0, (level * (1.0 + uBloomSoft) - delay) / uBloomSoft);
}
`;

const shape = () => ({
  reach: Math.max(0.05, config.breath.bloomSize),
  soft: Math.max(0.05, config.breath.bloomSoftness),
  up: 1 - config.breath.originY,
});

/** everywhere: level 1 covers the whole glass no matter how small blooms are set. */
export function applyBloom(program: Program, everywhere = false): Program {
  const { reach, soft, up } = shape();
  return program
    .f('uBloomReach', everywhere ? Math.max(1, reach) : reach)
    .f('uBloomSoft', soft)
    .f('uBloomY', up);
}

/** Fog added at a point (CSS px, y down), 0–1. */
export function bloomAt(x: number, y: number, width: number, height: number, level: number, uneven = true): number {
  const { reach, soft, up } = shape();
  const fx = width * 0.5;
  const fy = height * up;
  const py = height - y;
  const far = Math.hypot(Math.max(fx, width - fx), Math.max(fy, height - fy));
  const n = uneven
    ? vnoise(x / 115 + 20, py / 115 + 20) * 0.65 + vnoise(x / 44 + 70, py / 44 + 70) * 0.35
    : 0.5;
  const delay = Math.min(1, Math.max(0, Math.hypot(x - fx, py - fy) / far + (n - 0.5) * IRREGULAR)) / reach;
  const t = Math.min(1, Math.max(0, (level * (1 + soft) - delay) / soft));
  return t * t * (3 - 2 * t);
}

/** Same numbers as hash2().x and vnoise() in gl.ts. */
function hash(px: number, py: number): number {
  const a = 1664525;
  const c = 1013904223;
  let x = (Math.imul(px + 32768, a) + c) | 0;
  let y = (Math.imul(py + 32768, a) + c) | 0;
  x = (x + Math.imul(y, a)) | 0;
  y = (y + Math.imul(x, a)) | 0;
  x ^= x >>> 16;
  y ^= y >>> 16;
  x = (x + Math.imul(y, a)) | 0;
  x ^= x >>> 16;
  return (x >>> 0) / 4294967295;
}

function vnoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const ease = (t: number) => t * t * (3 - 2 * t);
  const fx = ease(x - ix);
  const fy = ease(y - iy);
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  return mix(
    mix(hash(ix, iy), hash(ix + 1, iy), fx),
    mix(hash(ix, iy + 1), hash(ix + 1, iy + 1), fx),
    fy,
  );
}
