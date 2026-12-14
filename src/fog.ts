import { REFLECTION, type Background } from './background';
import { config } from './config';
import {
  FRAG_HEAD, FULLSCREEN_VERT, NOISE, Program, bindTarget, createTarget, disposeTarget, drawFullscreen, hexToRgb,
  type GL, type Target,
} from './gl';

/**
 * Turns the state of the glass into a picture. There is no fog layer: the camera
 * itself is blurred, flattened and slightly whitened by the local fog density, and
 * droplets bend the view. Droplet shapes are baked into textures once per resize.
 */

// RG = offset from the droplet's centre / its radius (the surface normal),
// B = coverage, A = micro: order of appearance · large: radius / 16.
const BAKE_HEAD = `${FRAG_HEAD}
in vec2 uv;
out vec4 o;
uniform vec2 uCss;
uniform float uDpr, uMin, uMax, uCoverage;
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
    if (k.x > chance * mix(0.3, 1.45, wet)) continue;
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
  layer(p, uMax * 0.8, uCoverage, uMin * 0.5, mix(uMin, uMax, 0.5) * 0.5, 1.4, 11);
  layer(p, uMax * 1.7, uCoverage * 0.75, mix(uMin, uMax, 0.4) * 0.5, uMax * 0.5, 1.6, 307);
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

/** GLSL: shades a droplet given its normal n, and the light seen through it. */
export const LENS = `
uniform float uHighlight, uRimShade;
vec3 lensShade(vec3 c, vec2 n, float glint) {
  float l = min(1.0, length(n));
  vec2 light = vec2(-0.6, 0.8);               // top-left, fixed
  float away = dot(n, -light);
  c *= 1.0 - uRimShade * smoothstep(0.55, 1.0, l) * smoothstep(-0.35, 0.9, away);
  c += uHighlight * glint * (1.0 - smoothstep(0.05, 0.36, distance(n, light * 0.5)));
  return c;
}
`;

const COMPOSITE_FRAG = `${FRAG_HEAD}
in vec2 uv;
out vec4 o;
uniform sampler2D uField, uMicro, uLarge, uBlur0, uBlur1, uBlur2;
uniform vec2 uCss;
uniform vec3 uFogColor;
uniform float uMilk, uBrightness, uContrast, uSaturation, uClean, uRefraction, uMicroOpacity, uEdge, uBurst;
${REFLECTION}
${LENS}
${NOISE}
// The camera through fog of density d: blur radius grows smoothly with it.
vec3 through(vec2 p, float d) {
  float level = d * 3.0;
  if (level <= 0.01) return mirrored(p);
  if (level < 1.0) return mix(mirrored(p), texture(uBlur0, p).rgb, level);
  if (level < 2.0) return mix(texture(uBlur0, p).rgb, texture(uBlur1, p).rgb, level - 1.0);
  return mix(texture(uBlur1, p).rgb, texture(uBlur2, p).rgb, level - 2.0);
}
vec3 haze(vec3 c, float d, float milk) {
  c = (c - 0.5) * mix(1.0, uContrast, d) + 0.5;
  c = mix(vec3(dot(c, vec3(0.299, 0.587, 0.114))), c, mix(1.0, uSaturation, d));
  c *= mix(uClean, uBrightness, d);
  return mix(c, uFogColor, milk * d);
}
void main() {
  vec4 f = texture(uField, uv);
  float d = f.r;
  float milk = uMilk + uBurst * d;
  vec3 c = haze(through(uv, d), d, milk);

  // Micro-condensation: each droplet a lens on the softened scene. It comes back only
  // once there's a good haze, droplet by droplet.
  vec4 micro = texture(uMicro, uv);
  float ready = smoothstep(0.5 + 0.35 * micro.a, 0.66 + 0.34 * micro.a, d);
  if (micro.b * ready > 0.0) {
    vec2 n = micro.rg * 2.0 - 1.0;
    vec3 lens = texture(uBlur0, uv - n * uRefraction * 0.75 / uCss).rgb;
    lens = haze(lens, d, milk * 0.75);
    lens = lensShade(lens, n, 0.55 * micro.a * micro.a + 0.08);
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
      vec3 lens = haze(mirrored(uv - bend / uCss), 0.35, milk);
      lens = lensShade(lens, n, 1.0);
      c = mix(c, lens, large.b * there * smoothstep(1.0, 2.4, r) * 0.9);
    }
  }

  // Pushed-aside water: a thin liquid ridge that bends the view and catches the light.
  if (f.g > 0.02) {
    vec2 px = 1.0 / uCss;
    vec2 slope = vec2(
      texture(uField, uv + vec2(px.x, 0.0)).g - texture(uField, uv - vec2(px.x, 0.0)).g,
      texture(uField, uv + vec2(0.0, px.y)).g - texture(uField, uv - vec2(0.0, px.y)).g);
    float wet = smoothstep(0.06, 0.4, f.g) * uEdge;
    vec3 film = mix(mirrored(uv + slope * uRefraction / uCss), c, 0.65);
    float facing = dot(slope, vec2(0.6, -0.8));
    film *= 1.0 - 0.22 * clamp(-facing * 2.0, 0.0, 1.0);
    film += uHighlight * 0.28 * pow(clamp(facing * 2.0, 0.0, 1.0), 2.0);
    c = mix(c, film, wet);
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
    const { droplets: k } = config;
    this.width = width;
    this.height = height;
    disposeTarget(gl, this.micro);
    disposeTarget(gl, this.large);
    gl.disable(gl.BLEND);
    const bake = (program: Program, min: number, max: number, coverage: number) => {
      const target = createTarget(gl, width * dpr, height * dpr, false);
      bindTarget(gl, target);
      program.use().f('uCss', width, height).f('uDpr', dpr).f('uMin', min).f('uMax', max).f('uCoverage', coverage);
      drawFullscreen(gl);
      return target;
    };
    this.micro = bake(this.bakeMicro, k.microMin, k.microMax, k.microCoverage);
    this.large = bake(this.bakeLarge, k.largeMin, k.largeMax, k.largeCoverage);
  }

  /** Draws the finished mirror into the currently bound framebuffer. burst: extra steam, 0–1. */
  render(background: Background, field: WebGLTexture, burst: number): void {
    const { fog, glass, droplets, water } = config;
    this.gl.disable(this.gl.BLEND);
    background.apply(this.composite.use(), 0)
      .tex('uBlur0', 1, background.blurred(0))
      .tex('uBlur1', 2, background.blurred(1))
      .tex('uBlur2', 3, background.blurred(2))
      .tex('uField', 4, field)
      .tex('uMicro', 5, this.micro!.texture)
      .tex('uLarge', 6, this.large!.texture)
      .f('uCss', this.width, this.height)
      .f('uFogColor', ...hexToRgb(fog.color))
      .f('uMilk', fog.milk)
      .f('uBrightness', fog.brightness)
      .f('uContrast', fog.contrast)
      .f('uSaturation', fog.saturation)
      .f('uClean', glass.clean)
      .f('uRefraction', droplets.refraction)
      .f('uMicroOpacity', droplets.microOpacity)
      .f('uHighlight', droplets.highlight)
      .f('uRimShade', droplets.rimShade)
      .f('uEdge', water.edge)
      .f('uBurst', burst);
    drawFullscreen(this.gl);
  }
}
