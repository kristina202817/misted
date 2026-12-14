import { REFLECTION, type Background } from './background';
import { config } from './config';
import {
  FRAG_HEAD, FULLSCREEN_VERT, NOISE, Program, bindTarget, createTarget, disposeTarget, drawFullscreen, hexToRgb,
  type GL, type Target,
} from './gl';

/**
 * The condensation. Droplets are baked into two textures once per resize;
 * each frame only composites mirror + fog through the wipe mask.
 */

// Fine droplets. R = light/shade (0.5 = neutral), G = the droplet's own random
// order for re-fogging, B = large-scale fog thickness.
const MICRO_FRAG = `${FRAG_HEAD}
in vec2 uv;
out vec4 o;
uniform vec2 uCss;
uniform float uDpr, uSize, uCoarse, uHighlight, uShadow;
${NOISE}
// Nearest droplet in a jittered, tightly packed grid: offset / radius, id.
vec3 nearest(vec2 p, float cell, int seed) {
  ivec2 id = ivec2(floor(p / cell));
  vec3 best = vec3(9.0, 9.0, 0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec2 c = id + ivec2(x, y);
    vec2 h = hash2(c + seed);
    vec2 k = hash2(c + seed + 5077);
    vec2 d = p - (vec2(c) + 0.5 + (h - 0.5) * 0.8) * cell;
    d /= cell * mix(0.42, 0.78, k.x);
    if (dot(d, d) < dot(best.xy, best.xy)) best = vec3(d, k.y);
  }
  return best;
}
// Light from above left: a pinprick highlight, and a darker lower rim.
float shade(vec2 d, float soft) {
  float l = length(d);
  float spot = 1.0 - smoothstep(0.12, 0.5 + soft, distance(d, vec2(-0.26, 0.32)));
  float rim = smoothstep(0.5, 0.95, l) * (1.0 - smoothstep(1.0, 1.35, l)) * (0.55 + 0.45 * dot(d, vec2(0.6, -0.8)));
  return uHighlight * spot - uShadow * rim;
}
void main() {
  vec2 p = uv * uCss;
  float fine = max(uSize, 2.6 / uDpr);   // never smaller than the screen can draw
  vec3 m = nearest(p, fine, 11);
  float id = m.z;
  // Most droplets are nearly invisible and a few catch the light; that irregularity
  // is what separates steam from a printed pattern. Some patches stay plain milk.
  float damp = vnoise(p / 46.0 + 3.0) * 0.6 + vnoise(p / 13.0 + 70.0) * 0.4;
  float lively = mix(0.45, 1.25, smoothstep(0.25, 0.75, damp));
  float s = shade(m.xy, 0.12) * mix(0.22, 1.5, pow(fract(id * 91.7), 3.0)) * lively;
  s += (hash2(ivec2(gl_FragCoord.xy)).x - 0.5) * 0.09;

  // Patches of slightly larger droplets that have already merged.
  vec3 c = nearest(p, fine * 2.3, 911);
  if (c.z < uCoarse * 1.7 * damp * damp && length(c.xy) < 1.0) {
    s = shade(c.xy, 0.0) * mix(0.5, 1.3, fract(c.z * 33.1));
    id = fract(c.z * 57.31);
  }
  float cloud = vnoise(p / 190.0) * 0.5 + vnoise(p / 70.0 + 9.0) * 0.32 + vnoise(p / 21.0 + 4.0) * 0.18;
  o = vec4(0.5 + s * 0.5, id, cloud, 1.0);
}`;

// Large droplets. RG = offset from centre / radius, B = coverage, A = radius / 16.
const LARGE_FRAG = `${FRAG_HEAD}
in vec2 uv;
out vec4 o;
uniform vec2 uCss;
uniform float uDpr, uDensity, uMin, uMax;
${NOISE}
vec4 best = vec4(0.5, 0.5, 0.0, 0.0);
void layer(vec2 p, float cell, float chance, float rMin, float rMax, int seed) {
  ivec2 id = ivec2(floor(p / cell));
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec2 c = id + ivec2(x, y);
    vec2 h = hash2(c + seed);
    vec2 k = hash2(c + seed + 5077);
    float damp = vnoise(vec2(c) * cell / 80.0 + float(seed));
    if (k.x > chance * (0.2 + 1.6 * damp)) continue;
    vec2 d = p - (vec2(c) + 0.5 + (h - 0.5) * 0.8) * cell;
    float r = mix(rMin, rMax, k.y * k.y * k.y);
    float a = atan(d.y, d.x);
    float l = length(d) / (r * (1.0 + 0.08 * sin(a * 2.0 + h.x * 6.3) + 0.05 * sin(a * 3.0 + h.y * 6.3)));
    float aa = 0.8 / (r * uDpr);
    float cover = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, l);
    if (cover > best.b) best = vec4(clamp(d / r, -1.0, 1.0) * 0.5 + 0.5, cover, r / 16.0);
  }
}
void main() {
  vec2 p = uv * uCss;
  float mid = mix(uMin, uMax, 0.45) * 0.5;
  layer(p, 15.0, uDensity * 0.75, uMin * 0.5, mid, 211);
  layer(p, 47.0, uDensity, mid, uMax * 0.5, 509);
  o = best;
}`;

const COMPOSITE_FRAG = `${FRAG_HEAD}
in vec2 uv;
out vec4 o;
uniform sampler2D uBlur, uMask, uMicro, uLarge;
uniform vec2 uCss;
uniform vec3 uFogColor, uTint;
uniform float uOpacity, uSaturation, uContrast, uUneven, uRimLight, uMagnify, uLargeHighlight, uBurst;
${REFLECTION}
${NOISE}
// Life runs 1 → 0 from the stroke's centre out. Each droplet comes back at its own
// moment near the end of it, so the glass mists over speck by speck, edges first.
float stillClear(float life, float order) {
  float at = order * 0.27;
  return smoothstep(at, at + 0.11, life);
}
void main() {
  vec4 micro = texture(uMicro, uv);
  vec4 large = texture(uLarge, uv);
  vec4 m = texture(uMask, uv);            // life, shape · and the same pair being dismissed
  float order = micro.g;
  float beaded = (order - 0.5) * 0.13;

  vec2 shape = vec2(m.g, m.a);
  vec2 open = smoothstep(0.38, 0.7, shape + beaded * step(0.01, shape));
  float clear = max(open.x * stillClear(m.r, order), open.y * stillClear(m.b, order));

  // Clean mirror: true colours behind a sheet of cool glass.
  vec3 c = mirrored(uv) * uTint;

  if (clear < 0.999) {
    // The same reflection, scattered by the fog.
    vec3 b = texture(uBlur, uv).rgb;
    float grey = dot(b, vec3(0.299, 0.587, 0.114));
    b = mix(vec3(grey), b, uSaturation);
    b = (b - 0.5) * uContrast + 0.5;
    float veil = uOpacity * (1.0 + (micro.b - 0.5) * 2.0 * uUneven);
    veil = mix(veil, 1.0, uBurst);
    vec3 steam = mix(b, uFogColor, clamp(veil, 0.0, 1.0));

    // Condensation pushed aside by the finger, piled in a thin bright rim.
    float s = max(m.g, m.a);
    float life = max(m.r, m.b);
    float rim = smoothstep(0.0, 0.2, s) * (1.0 - smoothstep(0.4, 0.72, s)) * smoothstep(0.08, 0.4, life);
    steam = mix(steam, vec3(0.965, 0.98, 0.99), uRimLight * rim * (0.6 + 0.7 * order));

    float grain = (micro.r - 0.5) * 2.0;
    steam += grain * (0.45 + 0.75 * grey) * (1.0 + 0.35 * rim);

    // Large droplets: little magnifiers that see the sharp reflection.
    if (large.b > 0.0) {
      vec2 n = large.rg * 2.0 - 1.0;
      float l = min(1.0, length(n));
      vec2 back = n * large.a * 16.0 * (1.0 - 1.0 / uMagnify) / uCss;
      vec3 lens = mirrored(uv - back);
      // Tiny ones are still mostly fog; big ones are clear water.
      lens = mix(lens, steam, mix(0.72, 0.25, smoothstep(0.08, 0.2, large.a)));
      lens *= 1.0 - 0.26 * smoothstep(0.55, 1.0, l) * (0.65 - 0.35 * dot(n, vec2(0.5, -0.85)));
      lens += 0.26 * smoothstep(0.45, 0.85, l) * max(0.0, dot(n, vec2(0.5, -0.85)));
      lens += uLargeHighlight * (1.0 - smoothstep(0.08, 0.32, distance(n, vec2(-0.32, 0.4))));
      steam = mix(steam, lens, large.b * (1.0 - uBurst) * (1.0 - smoothstep(0.0, 0.1, s * life)));
    }
    c = mix(steam, c, clear);
  }
  c += (hash2(ivec2(gl_FragCoord.xy)).x - 0.5) / 255.0;
  o = vec4(c, 1.0);
}`;

export class Fog {
  private bakeMicro: Program;
  private bakeLarge: Program;
  private composite: Program;
  private micro?: Target;
  private large?: Target;
  private width = 1;
  private height = 1;

  constructor(private gl: GL) {
    this.bakeMicro = new Program(gl, FULLSCREEN_VERT, MICRO_FRAG);
    this.bakeLarge = new Program(gl, FULLSCREEN_VERT, LARGE_FRAG);
    this.composite = new Program(gl, FULLSCREEN_VERT, COMPOSITE_FRAG);
  }

  resize(width: number, height: number, dpr: number): void {
    const { gl } = this;
    const { condensation: k } = config;
    this.width = width;
    this.height = height;
    disposeTarget(gl, this.micro);
    disposeTarget(gl, this.large);
    this.micro = createTarget(gl, width * dpr, height * dpr, false);
    this.large = createTarget(gl, width * dpr, height * dpr, false);
    gl.disable(gl.BLEND);

    bindTarget(gl, this.micro);
    this.bakeMicro.use()
      .f('uCss', width, height)
      .f('uDpr', dpr)
      .f('uSize', k.microSize)
      .f('uCoarse', k.coarse)
      .f('uHighlight', k.microHighlight)
      .f('uShadow', k.microShadow);
    drawFullscreen(gl);

    bindTarget(gl, this.large);
    this.bakeLarge.use()
      .f('uCss', width, height)
      .f('uDpr', dpr)
      .f('uDensity', k.largeDensity)
      .f('uMin', k.largeMin)
      .f('uMax', k.largeMax);
    drawFullscreen(gl);
  }

  /** Draws the finished mirror into the currently bound framebuffer. burst: 0–1 extra steam. */
  render(background: Background, mask: WebGLTexture, burst: number): void {
    const { fog, glass, condensation } = config;
    this.gl.disable(this.gl.BLEND);
    background.apply(this.composite.use(), 0)
      .tex('uBlur', 1, background.blurred)
      .tex('uMask', 2, mask)
      .tex('uMicro', 3, this.micro!.texture)
      .tex('uLarge', 4, this.large!.texture)
      .f('uCss', this.width, this.height)
      .f('uFogColor', ...hexToRgb(fog.color))
      .f('uTint', ...hexToRgb(glass.tint))
      .f('uOpacity', fog.opacity)
      .f('uSaturation', fog.saturation)
      .f('uContrast', fog.contrast)
      .f('uUneven', fog.unevenness)
      .f('uRimLight', glass.rimLight)
      .f('uMagnify', condensation.magnify)
      .f('uLargeHighlight', condensation.largeHighlight)
      .f('uBurst', burst);
    drawFullscreen(this.gl);
  }
}
