import { config } from './config';
import {
  FRAG_HEAD, FULLSCREEN_VERT, NOISE, Program, bindTarget, createTarget, disposeTarget, drawFullscreen, hexToRgb,
  type GL, type Target,
} from './gl';

/** What the mirror reflects: the camera, mirrored and cover-fitted, or a cool gradient without one. */

/** GLSL: mirrored(uv) returns the reflection at a screen position (0–1, y up). */
export const REFLECTION = `
uniform sampler2D uVideo;
uniform vec2 uCover;      // how much of the frame is visible, per axis
uniform float uCamera;    // 0 = gradient, 1 = camera
uniform vec3 uOffTop, uOffBottom;
vec3 mirrored(vec2 p) {
  vec3 off = mix(uOffBottom, uOffTop, smoothstep(0.0, 1.0, p.y));
  off += 0.1 * exp(-dot(p - vec2(0.3, 0.74), p - vec2(0.3, 0.74)) * 7.0);
  vec3 cam = texture(uVideo, 0.5 - (p - 0.5) * uCover).rgb;
  return mix(off, cam, uCamera);
}
`;

const DOWN_FRAG = `${FRAG_HEAD}
in vec2 uv;
out vec4 o;
uniform vec2 uTexel;
${REFLECTION}
void main() {
  vec2 d = uTexel * 0.25;
  o = vec4((mirrored(uv + d) + mirrored(uv - d) + mirrored(uv + d * vec2(1, -1)) + mirrored(uv + d * vec2(-1, 1))) * 0.25, 1.0);
}`;

const BLUR_FRAG = `${FRAG_HEAD}
in vec2 uv;
out vec4 o;
uniform sampler2D uTex;
uniform vec2 uStep;       // one sample apart
${NOISE}
void main() {
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int i = -16; i <= 16; i++) {
    float x = float(i) / 6.0;            // sigma = 6 samples
    float w = exp(-0.5 * x * x);
    sum += texture(uTex, uv + uStep * float(i)).rgb * w;
    total += w;
  }
  o = vec4(sum / total + (hash2(ivec2(gl_FragCoord.xy)).x - 0.5) / 255.0, 1.0);
}`;

export class Background {
  private down: Program;
  private blurPass: Program;
  private a?: Target;
  private b?: Target;
  private videoTexture: WebGLTexture;
  private video: HTMLVideoElement | null = null;
  private lastFrame = -1;
  private mix = 0;
  private width = 1;
  private height = 1;
  private dirty = true;

  constructor(private gl: GL, private half: boolean) {
    this.down = new Program(gl, FULLSCREEN_VERT, DOWN_FRAG);
    this.blurPass = new Program(gl, FULLSCREEN_VERT, BLUR_FRAG);
    this.videoTexture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.videoTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([120, 136, 146, 255]));
    for (const [key, value] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ]) {
      gl.texParameteri(gl.TEXTURE_2D, key, value);
    }
  }

  get blurred(): WebGLTexture { return this.a!.texture; }

  setVideo(video: HTMLVideoElement | null): void {
    this.video = video;
    this.lastFrame = -1;
  }

  resize(width: number, height: number): void {
    const { gl, half } = this;
    const s = config.render.blurScale;
    this.width = width;
    this.height = height;
    disposeTarget(gl, this.a);
    disposeTarget(gl, this.b);
    this.a = createTarget(gl, width * s, height * s, half);
    this.b = createTarget(gl, width * s, height * s, half);
    this.dirty = true;
  }

  /** Feeds the reflection to a program that includes REFLECTION. */
  apply(program: Program, unit: number): Program {
    const [x, y] = coverFit(this.video, this.width, this.height);
    return program
      .tex('uVideo', unit, this.videoTexture)
      .f('uCover', x, y)
      .f('uCamera', this.mix * this.mix * (3 - 2 * this.mix))
      .f('uOffTop', ...hexToRgb(config.camera.offTop))
      .f('uOffBottom', ...hexToRgb(config.camera.offBottom));
  }

  update(dt: number): void {
    this.upload();
    const goal = this.video && this.lastFrame >= 0 ? 1 : 0;
    if (this.mix !== goal) {
      const step = dt / config.camera.fadeSeconds;
      this.mix = goal ? Math.min(1, this.mix + step) : Math.max(0, this.mix - step);
      this.dirty = true;
    }
    if (this.dirty) this.blur();
    this.dirty = false;
  }

  private upload(): void {
    const { gl, video } = this;
    // The camera runs at ~30 fps; skip the work on frames where nothing arrived.
    if (!video || video.readyState < 2 || !video.videoWidth || video.currentTime === this.lastFrame) return;
    this.lastFrame = video.currentTime;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.videoTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
    this.dirty = true;
  }

  private blur(): void {
    const { gl, down, blurPass } = this;
    const a = this.a!;
    const b = this.b!;
    gl.disable(gl.BLEND);
    bindTarget(gl, a);
    this.apply(down.use(), 0).f('uTexel', 1 / a.width, 1 / a.height);
    drawFullscreen(gl);

    // Bigger screens show a bigger face, so the blur grows with them.
    const sigma = config.fog.blur * Math.max(1, Math.min(this.width, this.height) / 400);
    blurPass.use();
    bindTarget(gl, b);
    blurPass.tex('uTex', 0, a.texture).f('uStep', sigma / 6 / this.width, 0);
    drawFullscreen(gl);
    bindTarget(gl, a);
    blurPass.tex('uTex', 0, b.texture).f('uStep', 0, sigma / 6 / this.height);
    drawFullscreen(gl);
  }
}

/** Fraction of the video visible on each axis when it covers the screen. */
export function coverFit(video: HTMLVideoElement | null, width: number, height: number): [number, number] {
  if (!video?.videoWidth) return [1, 1];
  const ratio = width / height / (video.videoWidth / video.videoHeight);
  return [Math.min(1, ratio), Math.min(1, 1 / ratio)];
}
