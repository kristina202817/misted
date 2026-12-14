import { config } from './config';
import {
  FRAG_HEAD, FULLSCREEN_VERT, NOISE, Program, bindTarget, createTarget, disposeTarget, drawFullscreen, hexToRgb,
  type GL, type Target,
} from './gl';

/**
 * The fog layer. Droplets and grain are expensive to generate, so they're baked
 * once per resize; each frame only composites room + fog through the wipe mask.
 */

// RG = droplet surface normal, B = droplet coverage, A = local veil thickness.
const BAKE_FRAG = `${FRAG_HEAD}
in vec2 uv;
out vec4 o;
uniform vec2 uCss;
uniform float uPixel, uGrain, uCount;
${NOISE}
vec3 best = vec3(0.0);   // normal.xy, coverage

void layer(vec2 p, float cell, float chance, float rMin, float rMax, int seed) {
  ivec2 id = ivec2(floor(p / cell));
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec2 c = id + ivec2(x, y);
    vec2 h = hash2(c + seed);
    vec2 k = hash2(c + seed + 5077);
    // Moisture varies over the pane, so drops cluster instead of spreading evenly.
    float damp = vnoise(vec2(c) * cell / 90.0 + float(seed));
    if (k.x > chance * (0.35 + 1.3 * damp)) continue;
    vec2 d = p - (vec2(c) + 0.5 + (h - 0.5) * 0.86) * cell;
    float r = cell * mix(rMin, rMax, k.y * k.y);
    float a = atan(d.y, d.x);
    float l = length(d * vec2(1.06, 0.97)) / (r * (1.0 + 0.09 * sin(a * 2.0 + h.x * 6.3) + 0.05 * sin(a * 3.0 + h.y * 6.3)));
    float cover = 1.0 - smoothstep(1.0 - uPixel / r, 1.0 + uPixel / r, l);
    if (cover > 0.0) best = mix(best, vec3(clamp(d / r, -1.0, 1.0), 1.0), cover);
  }
}
void main() {
  vec2 p = uv * uCss;
  layer(p, 3.1, 0.62, 0.16, 0.46, 11);
  layer(p, 6.5, 0.6 * uCount, 0.14, 0.4, 211);
  layer(p, 15.0, 0.55 * uCount, 0.09, 0.27, 509);
  layer(p, 38.0, 0.45 * uCount, 0.05, 0.13, 907);

  float cloud = vnoise(p / 150.0) * 0.5 + vnoise(p / 52.0 + 9.0) * 0.3 + vnoise(p / 16.0 + 4.0) * 0.2;
  float grain = hash2(ivec2(p * 1.6) + 777).x * 0.6 + vnoise(p * 0.8) * 0.4;
  float veil = 0.5 + (cloud - 0.5) * 0.34 + (grain - 0.5) * 0.5 * uGrain;
  o = vec4(best.xy * 0.5 + 0.5, best.z, clamp(veil, 0.0, 1.0));
}`;

const COMPOSITE_FRAG = `${FRAG_HEAD}
in vec2 uv;
out vec4 o;
uniform sampler2D uSharp, uBlur, uMask, uDrops;
uniform vec2 uCss;
uniform vec3 uVeil;
uniform float uDensity, uVeilLight, uGlow, uDropAmount, uHighlight, uRimDark, uRimLight;
${NOISE}
float clearness(vec2 p) { vec2 m = texture(uMask, p).rg; return max(m.r, m.g); }
void main() {
  vec2 px = 1.0 / uCss;
  vec4 drops = texture(uDrops, uv);
  vec2 n = drops.rg * 2.0 - 1.0;
  float thick = drops.a * 2.0;

  float r = clearness(uv);
  vec2 grad = 0.5 * vec2(
    clearness(uv + vec2(px.x, 0.0)) - clearness(uv - vec2(px.x, 0.0)),
    clearness(uv + vec2(0.0, px.y)) - clearness(uv - vec2(0.0, px.y)));
  float slope = length(grad);

  // Condensation grain eats into the edge, so fog returns as specks and not as a fade.
  float t = r + (thick - 1.0) * 0.22 * (1.0 - smoothstep(0.3, 0.9, r)) * step(0.001, r);
  float open = smoothstep(0.1, 0.3, t);
  float film = 0.5 * (1.0 - smoothstep(0.16, 0.78, t));
  float fog = 1.0 - open * (1.0 - film);

  // Room seen through clear, slightly wet glass.
  vec3 room = texture(uSharp, uv - grad * 0.1).rgb;

  // The same room through steam.
  vec3 blur = texture(uBlur, uv).rgb;
  float light = dot(blur, vec3(0.35, 0.45, 0.2));
  vec3 veil = uVeil * (uVeilLight + light * uGlow * 0.55) + blur * uGlow * 0.42;
  float density = clamp(uDensity * thick, 0.0, 1.0);
  vec3 steam = mix(blur, veil, density);
  steam *= 1.0 + (thick - 1.0) * 0.22;

  // Droplets: tiny lenses showing the room upside-down, with a pinprick of light.
  float z = sqrt(max(0.0, 1.0 - dot(n, n)));
  vec3 lens = texture(uBlur, uv - n * 0.06).rgb;
  vec3 drop = mix(steam * 0.74, lens * 1.1 + 0.02, 0.42) * (0.72 + 0.4 * z);
  drop += steam * 0.34 * max(0.0, dot(n, normalize(vec2(0.45, -0.9))));
  float spot = 1.0 - smoothstep(0.1, 0.34, distance(n, vec2(-0.32, 0.42)));
  drop += uHighlight * spot * (0.16 + steam * 0.6);
  steam = mix(steam, drop, drops.b * uDropAmount);

  vec3 c = mix(room, steam, fog);

  // Water pushed to the rim of the stroke: a dark line that catches a little light.
  float edge = smoothstep(0.015, 0.08, slope);
  float band = smoothstep(0.05, 0.18, t) * (1.0 - smoothstep(0.22, 0.56, t)) * edge;
  c *= 1.0 - uRimDark * band;
  vec2 dir = grad / max(slope, 1e-4);
  float lit = max(0.0, dot(dir, normalize(vec2(-0.5, 0.86))));
  float line = smoothstep(0.02, 0.12, t) * (1.0 - smoothstep(0.12, 0.3, t)) * edge;
  c += uRimLight * line * lit * (0.25 + blur);

  vec2 q = uv - 0.5;
  c *= 1.0 - 0.42 * dot(q, q);
  c += (hash2(ivec2(gl_FragCoord.xy)).x - 0.5) / 255.0;
  o = vec4(c, 1.0);
}`;

export class Fog {
  private bake: Program;
  private composite: Program;
  private drops?: Target;
  private width = 1;
  private height = 1;

  constructor(private gl: GL) {
    this.bake = new Program(gl, FULLSCREEN_VERT, BAKE_FRAG);
    this.composite = new Program(gl, FULLSCREEN_VERT, COMPOSITE_FRAG);
  }

  resize(width: number, height: number, dpr: number): void {
    const { gl } = this;
    this.width = width;
    this.height = height;
    disposeTarget(gl, this.drops);
    this.drops = createTarget(gl, width * dpr, height * dpr, false);
    gl.disable(gl.BLEND);
    bindTarget(gl, this.drops);
    this.bake.use()
      .f('uCss', width, height)
      .f('uPixel', 1 / dpr)
      .f('uGrain', config.fog.grain)
      .f('uCount', config.fog.dropletCount);
    drawFullscreen(gl);
  }

  /** Draws the finished window into the currently bound framebuffer. */
  render(sharp: WebGLTexture, blurred: WebGLTexture, mask: WebGLTexture): void {
    const { fog, wet } = config;
    this.gl.disable(this.gl.BLEND);
    this.composite.use()
      .tex('uSharp', 0, sharp)
      .tex('uBlur', 1, blurred)
      .tex('uMask', 2, mask)
      .tex('uDrops', 3, this.drops!.texture)
      .f('uCss', this.width, this.height)
      .f('uVeil', ...hexToRgb(fog.veil))
      .f('uDensity', fog.density)
      .f('uVeilLight', fog.veilLight)
      .f('uGlow', fog.glow)
      .f('uDropAmount', fog.droplets)
      .f('uHighlight', fog.highlight)
      .f('uRimDark', wet.rimDark)
      .f('uRimLight', wet.rimLight);
    drawFullscreen(this.gl);
  }
}
