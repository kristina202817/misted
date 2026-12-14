import { config } from './config';
import {
  FRAG_HEAD, FULLSCREEN_VERT, NOISE, Program, bindTarget, createTarget, disposeTarget, drawFullscreen, hexToRgb,
  type GL, type Target,
} from './gl';

/** The room behind the glass, rendered twice: crisp, and small + blurred for the fog. */

const MAX_LIGHTS = 24;

const SCENE_FRAG = `${FRAG_HEAD}
in vec2 uv;
out vec4 o;
uniform vec2 uCss;
uniform float uPixel;       // size of one target texel in CSS px
uniform vec3 uTop, uBottom, uLampColor;
uniform vec4 uLamp;         // x, y (CSS px, y up), radius, intensity
uniform float uStreaks, uTime, uSaturation;
uniform int uCount;
uniform vec4 uLight[${MAX_LIGHTS}];  // x, y, radius, alpha
uniform vec3 uLightColor[${MAX_LIGHTS}];
${NOISE}
void main() {
  vec2 p = uv * uCss;
  float unit = min(uCss.x, uCss.y);
  vec3 c = mix(uBottom, uTop, smoothstep(0.0, 1.0, uv.y));

  // Uneven warmth, so the dark parts of the room aren't a flat gradient.
  float room = vnoise(p / unit * vec2(2.6, 1.5) + 7.3);
  c *= 0.5 + 0.9 * room;

  // Curtain-like vertical streaks of light.
  float sx = p.x / unit;
  float s = vnoise(vec2(sx * 7.0 + uTime * 0.012, 1.7)) * vnoise(vec2(sx * 23.0 - uTime * 0.017, 9.1));
  c += uStreaks * s * s * vec3(0.95, 0.52, 0.26) * (0.35 + 0.65 * smoothstep(1.0, 0.1, uv.y));

  // Out-of-focus lights: flat discs with a slightly brighter rim.
  for (int i = 0; i < uCount; i++) {
    vec4 l = uLight[i];
    float d = length(p - l.xy);
    float soft = max(uPixel, l.z * 0.035);
    float disc = 1.0 - smoothstep(l.z - soft, l.z + soft, d);
    float rim = smoothstep(l.z * 0.72, l.z * 0.97, d) * disc;
    float halo = exp(-d * d / (l.z * l.z * 3.2));
    c += uLightColor[i] * l.w * (disc * (0.72 + 0.4 * rim) + halo * 0.16);
  }

  // The lamp: hot core, warm shade, wide glow.
  float d = length((p - uLamp.xy) * vec2(1.0, 0.94)) / uLamp.z;
  float soft = max(uPixel / uLamp.z, 0.07);
  float shade = 1.0 - smoothstep(1.0 - soft, 1.0 + soft, d);
  float glow = exp(-d * 0.95) * 0.95 + exp(-d * 0.34) * 0.3;
  c += uLamp.w * (uLampColor * (shade * 0.5 + glow) + vec3(1.0, 0.62, 0.4) * exp(-d * d * 1.6) * 0.9);

  c = 1.0 - exp(-c * 1.25);              // soft shoulder, nothing clips harshly
  float l = dot(c, vec3(0.3, 0.55, 0.15));
  c = max(mix(vec3(l), c, mix(uSaturation, 0.85, smoothstep(0.4, 0.8, l))), 0.0);
  c += (hash2(ivec2(gl_FragCoord.xy)).x - 0.5) / 255.0;
  o = vec4(max(c, 0.0), 1.0);
}`;

const BLUR_FRAG = `${FRAG_HEAD}
in vec2 uv;
out vec4 o;
uniform sampler2D uTex;
uniform vec2 uStep;
uniform float uSigma;
void main() {
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int i = -9; i <= 9; i++) {
    float x = float(i);
    float w = exp(-0.5 * x * x / (uSigma * uSigma));
    sum += texture(uTex, uv + uStep * x).rgb * w;
    total += w;
  }
  o = vec4(sum / total, 1.0);
}`;

export class Background {
  private scene: Program;
  private blurPass: Program;
  private sharpTarget?: Target;
  private blurTargets?: [Target, Target];
  private width = 1;
  private height = 1;

  constructor(private gl: GL, private half: boolean) {
    this.scene = new Program(gl, FULLSCREEN_VERT, SCENE_FRAG);
    this.blurPass = new Program(gl, FULLSCREEN_VERT, BLUR_FRAG);
  }

  get sharp(): WebGLTexture { return this.sharpTarget!.texture; }
  get blurred(): WebGLTexture { return this.blurTargets![0].texture; }

  resize(width: number, height: number): void {
    const { gl, half } = this;
    this.width = width;
    this.height = height;
    disposeTarget(gl, this.sharpTarget);
    this.blurTargets?.forEach((t) => disposeTarget(gl, t));
    // Everything in the room is soft, so CSS resolution is enough even on retina screens.
    this.sharpTarget = createTarget(gl, width, height, half);
    const s = config.render.blurScale;
    this.blurTargets = [createTarget(gl, width * s, height * s, half), createTarget(gl, width * s, height * s, half)];
  }

  render(time: number): void {
    const { gl } = this;
    gl.disable(gl.BLEND);
    this.drawScene(this.sharpTarget!, time);

    const [a, b] = this.blurTargets!;
    this.drawScene(a, time);
    // Two separable iterations; variances add, so each uses sigma / sqrt(2).
    const sigma = Math.min(5, Math.max(0.5, (config.fog.blur * config.render.blurScale) / Math.SQRT2));
    this.blurPass.use().f('uSigma', sigma);
    for (let i = 0; i < 2; i++) {
      bindTarget(gl, b);
      this.blurPass.tex('uTex', 0, a.texture).f('uStep', 1 / a.width, 0);
      drawFullscreen(gl);
      bindTarget(gl, a);
      this.blurPass.tex('uTex', 0, b.texture).f('uStep', 0, 1 / a.height);
      drawFullscreen(gl);
    }
  }

  private drawScene(target: Target, time: number): void {
    const { gl, width, height, scene } = this;
    const lights = layoutLights(width, height, time);
    const { lamp, top, bottom, streaks, saturation } = config.scene;
    bindTarget(gl, target);
    scene.use()
      .f('uCss', width, height)
      .f('uPixel', width / target.width)
      .f('uTop', ...hexToRgb(top))
      .f('uBottom', ...hexToRgb(bottom))
      .f('uLampColor', ...hexToRgb(lamp.color))
      .f('uLamp', lights.lamp.x, height - lights.lamp.y, lights.lamp.r, lights.lamp.a)
      .f('uStreaks', streaks)
      .f('uSaturation', saturation)
      .f('uTime', time * config.scene.driftSpeed);
    const pos = new Float32Array(MAX_LIGHTS * 4);
    const col = new Float32Array(MAX_LIGHTS * 3);
    lights.bokeh.forEach((l, i) => {
      pos.set([l.x, height - l.y, l.r, l.a], i * 4);
      col.set(l.rgb, i * 3);
    });
    gl.uniform1i(scene.at('uCount'), lights.bokeh.length);
    gl.uniform4fv(scene.at('uLight'), pos);
    gl.uniform3fv(scene.at('uLightColor'), col);
    drawFullscreen(gl);
  }
}

/** Light positions in CSS px (y down) at a given time. Shared with the 2D fallback. */
export function layoutLights(width: number, height: number, time: number) {
  const { bokeh, lamp, driftAmount, driftSpeed } = config.scene;
  const unit = Math.min(width, height);
  const t = time * driftSpeed;
  const amp = driftAmount * unit;
  return {
    bokeh: bokeh.slice(0, MAX_LIGHTS).map((l, i) => ({
      x: l.x * width + Math.sin(t * (0.11 + i * 0.013) + i * 2.1) * amp,
      y: l.y * height + Math.cos(t * (0.09 + i * 0.011) + i * 1.3) * amp,
      r: l.r * unit,
      a: l.a * (1 + 0.08 * Math.sin(t * (0.23 + i * 0.03) + i)),
      rgb: hexToRgb(l.color),
    })),
    lamp: {
      x: lamp.x * width,
      y: lamp.y * height,
      r: lamp.size * unit,
      a: lamp.intensity * (1 + 0.025 * Math.sin(t * 0.6) + 0.015 * Math.sin(t * 1.7)),
    },
  };
}
