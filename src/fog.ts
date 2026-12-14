import { REFLECTION, type Background } from './background';
import { config } from './config';
import {
  FRAG_HEAD, FULLSCREEN_VERT, NOISE, Program, bindTarget, createTarget, disposeTarget, drawFullscreen, hexToRgb,
  type GL, type Target,
} from './gl';

/**
 * Turns the state of the glass into a picture. There is no fog layer: the camera
 * itself is blurred and lightened by the local fog density, the way condensation
 * scatters light, and droplets bend the view. At density 0 the camera is untouched. Droplet shapes are baked into textures once per resize.
 */

// RG = offset from the droplet's centre / its radius (the surface normal),
// B = coverage, A = micro: order of appearance · large: radius / 16.
const BAKE_HEAD = `${FRAG_HEAD}
in vec2 uv;
out vec4 o;
uniform vec2 uCss;
uniform float uDpr, uMin, uMax, uCoverage, uTopFade;
${NOISE}
vec4 best = vec4(0.5, 0.5, 0.0, 0.0);
float moisture(vec2 p) {
  return smoothstep(0.22, 0.78, vnoise(p / 105.0 + 5.0) * 0.6 + vnoise(p / 34.0 + 60.0) * 0.4);
}
// Jittered grid of slightly irregular, gravity-sagged circles.
void layer(vec2 p, float cell, float chance, float rMin, float rMax, float skew, int seed) {
  ivec2 id = ivec2(floor(p / cell));
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec2 c = id + ivec2(x, y);
    vec2 h = hash2(c + seed);
    vec2 k = hash2(c + seed + 5077);
    vec2 centre = (vec2(c) + 0.5 + (h - 0.5) * 0.9) * cell;
    float wet = moisture(centre);
    float high = 1.0 - uTopFade * smoothstep(0.3, 0.95, centre.y / uCss.y);
    if (k.x > chance * mix(0.45, 1.3, wet) * high) continue;
    float r = mix(rMin, rMax, pow(k.y, skew));
    vec2 d = p - centre;
    float a = atan(d.y, d.x);
    float shape = 1.0 + 0.09 * sin(a * 2.0 + h.x * 6.3) + 0.06 * sin(a * 3.0 + h.y * 6.3) - 0.04 * sin(a);
    float l = length(d) / (r * shape);
    float aa = 0.7 / (r * uDpr);
    float cover = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, l);
    if (cover > best.b) best = vec4(clamp(d / (r * shape), -1.0, 1.0) * 0.5 + 0.5, cover, LAYER_ALPHA);
  }
}
`;

const MICRO_FRAG = `${BAKE_HEAD.replace('LAYER_ALPHA', 'fract(h.x * 43.7 + k.y * 17.1)')}
void main() {
  vec2 p = uv * uCss;
  layer(p, uMax * 0.75, uCoverage, uMin * 0.5, mix(uMin, uMax, 0.5) * 0.5, 1.3, 11);
  layer(p, uMax * 1.5, uCoverage * 0.75, mix(uMin, uMax, 0.35) * 0.5, uMax * 0.5, 1.5, 307);
  o = best;
}`;

const LARGE_FRAG = `${BAKE_HEAD.replace('LAYER_ALPHA', 'r / 16.0')}
void main() {
  vec2 p = uv * uCss;
  float mid = mix(uMin, uMax, 0.35) * 0.5;
  layer(p, uMin * 4.6, uCoverage * 0.62, uMin * 0.5, mid, 2.0, 211);
  layer(p, uMax * 4.4, uCoverage * 0.9, mid, uMax * 0.5, 2.2, 509);
  o = best;
}`;

/** GLSL: the mirror through fog of any density, and drops of clear water on top of it. */
export const GLASS = `
${REFLECTION}
uniform sampler2D uField, uBlur0, uBlur1, uBlur2;
uniform vec2 uCss;
uniform vec3 uFogColor;
uniform float uMilk, uBrightness, uContrast, uSaturation, uRefraction, uHighlight, uRimShade, uBurst;

// Blur lags behind density: thin fog is a veil over a sharp image, thick fog scatters.
vec3 through(vec2 p, float d) {
  float level = 3.0 * pow(d, 1.6);
  if (level < 0.004) return mirrored(p);
  if (level < 1.0) return mix(mirrored(p), texture(uBlur0, p).rgb, level);
  if (level < 2.0) return mix(texture(uBlur0, p).rgb, texture(uBlur1, p).rgb, level - 1.0);
  return mix(texture(uBlur1, p).rgb, texture(uBlur2, p).rgb, level - 2.0);
}
// Condensation scatters light towards you, so it can only add light, never take it away.
vec3 haze(vec3 c, float d) {
  c = mix(vec3(dot(c, vec3(0.299, 0.587, 0.114))), c, mix(1.0, uSaturation, d));
  vec3 lit = mix(uFogColor, c, mix(1.0, uContrast, d)) * mix(1.0, uBrightness, d);
  lit = mix(lit, uFogColor, min(1.0, uMilk + uBurst) * d);
  return clamp(max(lit, c), 0.0, 1.0);
}
// A drop over background bg, showing the scene "seen" through it. n = surface normal.
vec3 water(vec3 bg, vec3 seen, vec2 n, float glint, float rim) {
  float l = min(1.0, length(n));
  vec2 light = vec2(-0.6, 0.8);               // top-left, fixed
  float away = dot(n, -light);
  seen = mix(seen, vec3(1.0), 0.16);
  // Drops gather light from all around: dark parts of the scene barely darken them.
  vec3 c = mix(max(seen, bg), seen, 0.14);
  c += uHighlight * 0.16 * smoothstep(0.1, 0.65, away) * (1.0 - smoothstep(0.7, 0.95, l));
  c *= 1.0 - uRimShade * rim * smoothstep(0.8, 1.0, l) * smoothstep(0.25, 0.9, away);
  c += uHighlight * glint * (1.0 - smoothstep(0.08, 0.36, distance(n, light * 0.48)));
  return min(c, 1.0);
}
`;

const COMPOSITE_FRAG = `${FRAG_HEAD}
in vec2 uv;
out vec4 o;
uniform sampler2D uMicro, uLarge;
uniform float uMicroOpacity, uEdge;
${GLASS}
${NOISE}
void main() {
  vec4 f = texture(uField, uv);
  float d = f.r;
  vec3 c = haze(through(uv, d), d);

  // Micro-condensation: the grain of the haze. It comes back only once there's a good
  // veil, droplet by droplet.
  vec4 micro = texture(uMicro, uv);
  float ready = smoothstep(0.5 + 0.35 * micro.a, 0.66 + 0.34 * micro.a, d);
  if (micro.b * ready > 0.0) {
    vec2 n = micro.rg * 2.0 - 1.0;
    vec3 seen = haze(texture(uBlur0, uv - n * uRefraction * 0.75 / uCss).rgb, d);
    vec3 lens = water(c, seen, n, 0.05 + 0.2 * micro.a * micro.a, 0.5);
    c = mix(c, lens, micro.b * ready * uMicroOpacity);
  }

  // Larger drops: clear water, so they see the scene sharp. Whether one exists is decided
  // at its centre, so a wipe never slices a drop in half.
  vec4 large = texture(uLarge, uv);
  if (large.b > 0.0) {
    vec2 n = large.rg * 2.0 - 1.0;
    float r = large.a * 16.0;
    float there = smoothstep(0.82, 0.95, texture(uField, uv - n * r / uCss).r);
    if (there > 0.0) {
      vec2 bend = n * (0.55 + 0.45 * dot(n, n)) * (uRefraction + r * 5.0);
      c = mix(c, water(c, mirrored(uv - bend / uCss), n, 1.0, 1.0), large.b * there * 0.92);
    }
  }

  // Pushed-aside water: a thin ridge that only ever catches light.
  if (f.g > 0.02) {
    vec2 px = 1.0 / uCss;
    vec2 slope = vec2(
      texture(uField, uv + vec2(px.x, 0.0)).g - texture(uField, uv - vec2(px.x, 0.0)).g,
      texture(uField, uv + vec2(0.0, px.y)).g - texture(uField, uv - vec2(0.0, px.y)).g);
    float facing = clamp(dot(slope, vec2(0.6, -0.8)) * 2.0, 0.0, 1.0);
    float wet = smoothstep(0.08, 0.7, f.g) * uEdge;
    c = mix(c, vec3(1.0), wet * (0.2 + 0.4 * uHighlight * facing * facing));
  }

  // Dither the smooth haze, never the clean glass.
  c += (hash2(ivec2(gl_FragCoord.xy)).x - 0.5) / 255.0 * step(0.02, d);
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
    const { droplets: k } = config;
    this.width = width;
    this.height = height;
    disposeTarget(gl, this.micro);
    disposeTarget(gl, this.large);
    gl.disable(gl.BLEND);
    const bake = (program: Program, min: number, max: number, coverage: number, topFade: number) => {
      const target = createTarget(gl, width * dpr, height * dpr, false);
      bindTarget(gl, target);
      program.use().f('uCss', width, height).f('uDpr', dpr).f('uMin', min).f('uMax', max).f('uCoverage', coverage)
        .f('uTopFade', topFade);
      drawFullscreen(gl);
      return target;
    };
    this.micro = bake(this.bakeMicro, k.microMin, k.microMax, k.microCoverage, 0);
    this.large = bake(this.bakeLarge, k.largeMin, k.largeMax, k.largeCoverage, k.largeTopFade);
  }

  /** Feeds the state of the glass to a program that includes GLASS. Uses texture units 0–4. */
  apply(program: Program, background: Background, field: WebGLTexture, burst: number): Program {
    const { fog, droplets } = config;
    return background.apply(program, 0)
      .tex('uBlur0', 1, background.blurred(0))
      .tex('uBlur1', 2, background.blurred(1))
      .tex('uBlur2', 3, background.blurred(2))
      .tex('uField', 4, field)
      .f('uCss', this.width, this.height)
      .f('uFogColor', ...hexToRgb(fog.color))
      .f('uMilk', fog.milk)
      .f('uBrightness', fog.brightness)
      .f('uContrast', fog.contrast)
      .f('uSaturation', fog.saturation)
      .f('uRefraction', droplets.refraction)
      .f('uHighlight', droplets.highlight)
      .f('uRimShade', droplets.rimShade)
      .f('uBurst', burst);
  }

  /** Draws the finished mirror into the currently bound framebuffer. burst: extra steam, 0–1. */
  render(background: Background, field: WebGLTexture, burst: number): void {
    this.gl.disable(this.gl.BLEND);
    this.apply(this.composite.use(), background, field, burst)
      .tex('uMicro', 5, this.micro!.texture)
      .tex('uLarge', 6, this.large!.texture)
      .f('uMicroOpacity', config.droplets.microOpacity)
      .f('uEdge', config.water.edge);
    drawFullscreen(this.gl);
  }
}
