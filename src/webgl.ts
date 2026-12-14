import { Background } from './background';
import { config } from './config';
import { Fog } from './fog';
import { FRAG_HEAD, Program, createInstances, hexToRgb, supportsHalfFloat, type GL, type InstanceBuffer } from './gl';
import { Mask } from './mask';
import { DROP_STRIDE, type Frame, type Renderer, type Segment } from './types';

const MAX_DROPS = 1200;

const DROP_VERT = `#version 300 es
layout(location = 0) in vec4 aDrop;   // x, y, radius, stretch
layout(location = 1) in vec2 aLook;   // alpha, seed
uniform vec2 uCss;
out vec2 vQ;
out vec2 vUv;
flat out vec4 vLook;                  // alpha, seed, stretch, radius
void main() {
  vQ = (vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0) * 1.5;
  vec2 p = aDrop.xy + vQ * vec2(1.0, -aDrop.w) * aDrop.z;
  vUv = vec2(p.x / uCss.x, 1.0 - p.y / uCss.y);
  vLook = vec4(aLook, aDrop.w, aDrop.z);
  gl_Position = vec4(vUv * 2.0 - 1.0, 0.0, 1.0);
}`;

const DROP_FRAG = `${FRAG_HEAD}
in vec2 vQ;
in vec2 vUv;
flat in vec4 vLook;
out vec4 o;
uniform sampler2D uSharp, uBlur;
uniform vec2 uCss;
uniform vec3 uLamp;
uniform float uDpr;
void main() {
  vec2 q = vQ;
  // Running drops taper towards the top.
  q.x /= mix(1.0, 0.6, smoothstep(-0.3, 1.1, q.y) * clamp((vLook.z - 1.1) * 2.5, 0.0, 1.0));
  float a = atan(q.y, q.x);
  float d = length(q) * (1.0 + 0.06 * sin(a * 2.0 + vLook.y * 6.3) + 0.04 * sin(a * 3.0 + vLook.y * 37.0));
  float aa = 1.0 / (vLook.w * uDpr);
  float cover = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, d);
  float shadow = 0.34 * (1.0 - smoothstep(0.7, 1.45, length(q + vec2(0.0, 0.16))));

  vec2 n = q * min(1.0, 1.0 / max(d, 1e-3));
  float z = sqrt(max(0.0, 1.0 - min(1.0, d * d)));
  vec2 uv = vUv - n * (26.0 + vLook.w * 9.0) / uCss;   // a lens: the room, flipped
  vec3 c = texture(uSharp, uv).rgb * 0.75 + texture(uBlur, uv).rgb * 0.3;
  c *= 0.42 + 0.72 * z;
  float under = max(0.0, dot(n, normalize(vec2(0.35, -0.94))));
  c += uLamp * under * under * (1.0 - z) * 0.34;
  c += vec3(1.0, 0.93, 0.84) * (1.0 - smoothstep(0.08, 0.3, distance(n, vec2(-0.33, 0.44)))) * 0.62;

  float alpha = cover + shadow * (1.0 - cover);
  o = vec4(c * cover, alpha) * vLook.x;
}`;

export class WebGLRenderer implements Renderer {
  readonly kind = 'webgl2';
  private background: Background;
  private fog: Fog;
  private mask: Mask;
  private dropPass: Program;
  private dropInstances: InstanceBuffer;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private frameIndex = 0;

  constructor(private canvas: HTMLCanvasElement, private gl: GL) {
    const half = supportsHalfFloat(gl);
    this.background = new Background(gl, half);
    this.fog = new Fog(gl);
    this.mask = new Mask(gl, half);
    this.dropPass = new Program(gl, DROP_VERT, DROP_FRAG);
    this.dropInstances = createInstances(gl, [4, 2], MAX_DROPS);
  }

  resize(width: number, height: number, dpr: number): void {
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    if (width !== this.width || height !== this.height) {
      this.background.resize(width, height);
      this.mask.resize(width, height);
    }
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.fog.resize(width, height, dpr);
    this.frameIndex = 0;
  }

  wipe(segment: Segment): void { this.mask.add(segment); }
  refogAll(): void { this.mask.refogAll(); }

  render({ time, dt, drops, dropCount }: Frame): void {
    const { gl, background, mask, fog } = this;
    if (this.frameIndex++ % config.render.sceneEveryFrames === 0) background.render(time);
    mask.update(dt);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    fog.render(background.sharp, background.blurred, mask.texture);

    const count = Math.min(dropCount, MAX_DROPS);
    if (!count) return;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.dropPass.use()
      .tex('uSharp', 0, background.sharp)
      .tex('uBlur', 1, background.blurred)
      .f('uCss', this.width, this.height)
      .f('uDpr', this.dpr)
      .f('uLamp', ...hexToRgb(config.scene.lamp.color));
    gl.bindVertexArray(this.dropInstances.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dropInstances.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, drops, 0, count * DROP_STRIDE);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }
}
