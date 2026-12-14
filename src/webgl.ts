import { Background, REFLECTION } from './background';
import { config } from './config';
import { Field } from './field';
import { Fog, LENS } from './fog';
import { FRAG_HEAD, Program, createInstances, supportsHalfFloat, type GL, type InstanceBuffer } from './gl';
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
uniform vec2 uCss;
uniform float uDpr, uRefraction;
${REFLECTION}
${LENS}
void main() {
  vec2 q = vQ;
  // Running drops taper towards the top.
  q.x /= mix(1.0, 0.6, smoothstep(-0.3, 1.1, q.y) * clamp((vLook.z - 1.1) * 2.5, 0.0, 1.0));
  float a = atan(q.y, q.x);
  float d = length(q) * (1.0 + 0.06 * sin(a * 2.0 + vLook.y * 6.3) + 0.04 * sin(a * 3.0 + vLook.y * 37.0));
  float aa = 1.0 / (vLook.w * uDpr);
  float cover = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, d);
  float shadow = 0.1 * (1.0 - smoothstep(0.75, 1.4, length(q + vec2(-0.08, 0.12))));

  vec2 n = q * min(1.0, 1.0 / max(d, 1e-3));
  vec2 bend = n * (0.55 + 0.45 * dot(n, n)) * (uRefraction + vLook.w * 5.0);
  vec3 c = mix(mirrored(vUv - bend / uCss), vec3(0.93, 0.945, 0.953), 0.07);
  c = lensShade(c, n, 1.25);

  float alpha = cover + shadow * (1.0 - cover);
  o = vec4(min(c, 1.0) * cover, alpha) * vLook.x;
}`;

export class WebGLRenderer implements Renderer {
  readonly kind = 'webgl2';
  private background: Background;
  private fog: Fog;
  private field: Field;
  private dropPass: Program;
  private dropInstances: InstanceBuffer;
  private width = 0;
  private height = 0;
  private dpr = 1;
  /** Seconds since "Wipe all", or Infinity. */
  private sinceWipe = Infinity;

  constructor(private canvas: HTMLCanvasElement, private gl: GL) {
    const half = supportsHalfFloat(gl);
    this.background = new Background(gl, half);
    this.fog = new Fog(gl);
    this.field = new Field(gl, half);
    this.dropPass = new Program(gl, DROP_VERT, DROP_FRAG);
    this.dropInstances = createInstances(gl, [4, 2], MAX_DROPS);
  }

  setVideo(video: HTMLVideoElement | null): void { this.background.setVideo(video); }

  resize(width: number, height: number, dpr: number): void {
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    if (width !== this.width || height !== this.height) {
      this.background.resize(width, height);
      this.field.resize(width, height);
    }
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.fog.resize(width, height, dpr);
  }

  wipe(segment: Segment): void { this.field.add(segment); }

  refogAll(): void {
    this.field.refogAll();
    this.sinceWipe = 0;
  }

  render({ dt, drops, dropCount }: Frame): void {
    const { gl, background, field, fog } = this;
    background.update(dt);
    field.update(dt);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    fog.render(background, field.texture, this.steamBurst(dt));

    const count = Math.min(dropCount, MAX_DROPS);
    if (!count) return;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    background.apply(this.dropPass.use(), 0)
      .f('uCss', this.width, this.height)
      .f('uDpr', this.dpr)
      .f('uRefraction', config.droplets.refraction)
      .f('uHighlight', config.droplets.highlight)
      .f('uRimShade', config.droplets.rimShade);
    gl.bindVertexArray(this.dropInstances.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dropInstances.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, drops, 0, count * DROP_STRIDE);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }

  /** A breath whitens the glass for a moment before it settles into normal fog. */
  private steamBurst(dt: number): number {
    this.sinceWipe += dt;
    const t = this.sinceWipe / (config.refog.wipeAllSeconds * 1.8);
    return t < 1 ? 0.16 * Math.sin(t * Math.PI) ** 2 : 0;
  }
}
