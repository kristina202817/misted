import { config } from './config';
import {
  FRAG_HEAD, FULLSCREEN_VERT, NOISE, Program, bindTarget, createInstances, createTarget, disposeTarget,
  drawFullscreen, type GL, type InstanceBuffer, type Target,
} from './gl';
import { recenter, type Segment } from './types';

/**
 * The wipe mask. Each stroke stamps two values:
 *   shape – the clean, soft-edged footprint of the finger (its faint skirt is the rim)
 *   life  – 1 at the centre falling to EDGE_LIFE at the border, counting down to 0
 * A spot is clear while its life lasts, so lines mist over from the edges inwards.
 *
 *   R = life · G = shape · B, A = the same pair while "Wipe all" dismisses it
 */

const EDGE_LIFE = 0.42;
const FLOATS = 7;
const MAX_SEGMENTS = 1024;
const TICK = 0.05;
const TICK_8BIT = 0.1;

const STAMP_VERT = `#version 300 es
layout(location = 0) in vec4 aSeg;
layout(location = 1) in vec3 aShape;   // radius a, radius b, strength
uniform vec2 uCss;
flat out vec4 vSeg;
flat out vec3 vShape;
out vec2 vPos;
void main() {
  vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  float pad = max(aShape.x, aShape.y) * 1.5 + 1.0;
  vPos = mix(min(aSeg.xy, aSeg.zw) - pad, max(aSeg.xy, aSeg.zw) + pad, c);
  vSeg = aSeg;
  vShape = aShape;
  gl_Position = vec4(vPos.x / uCss.x * 2.0 - 1.0, 1.0 - vPos.y / uCss.y * 2.0, 0.0, 1.0);
}`;

const STAMP_FRAG = `${FRAG_HEAD}
flat in vec4 vSeg;
flat in vec3 vShape;
in vec2 vPos;
out vec4 o;
uniform float uIrregular;
${NOISE}
void main() {
  vec2 ab = vSeg.zw - vSeg.xy;
  vec2 ap = vPos - vSeg.xy;
  float h = clamp(dot(ap, ab) / max(dot(ab, ab), 1e-4), 0.0, 1.0);
  float d = length(ap - ab * h) / mix(vShape.x, vShape.y, h);
  float n = (vnoise(vPos * 0.16) - 0.5) * 1.1 + (vnoise(vPos * 0.55 + 31.0) - 0.5) * 0.7;
  d *= 1.0 + n * uIrregular;
  float e = min(d, 1.0);
  float life = vShape.z * mix(1.0, ${EDGE_LIFE}, e * e) * step(d, 1.33);
  o = vec4(life, 1.0 - smoothstep(0.74, 1.32, d), 0.0, 0.0);
}`;

const DECAY_FRAG = `${FRAG_HEAD}
in vec2 uv;
out vec4 o;
uniform sampler2D uTex;
uniform vec2 uCss;
uniform float uAmount, uWipeAmount, uUneven, uDither, uSeed;
uniform bool uDismiss;
${NOISE}
void main() {
  vec4 m = texture(uTex, uv);
  if (uDismiss) m = vec4(0.0, 0.0, max(m.rg, m.ba));
  vec2 p = uv * uCss;
  float n = vnoise(p / 62.0) * 0.55 + vnoise(p / 17.0 + 40.0) * 0.45;
  float k = 1.0 + uUneven * (n * 2.0 - 1.0) * 1.4;
  float dither = (hash2(ivec2(gl_FragCoord.xy) + int(uSeed)).x - 0.5) * uDither;
  vec2 life = m.rb - vec2(uAmount, uWipeAmount) * k;
  life = max(life + dither * step(0.004, life), 0.0);
  vec2 shape = m.ga * step(0.0005, life);   // dead spots leave no trace for the next stroke
  o = vec4(life.x, shape.x, life.y, shape.y);
}`;

export class Mask {
  private stamp: Program;
  private decay: Program;
  private instances: InstanceBuffer;
  private a?: Target;
  private b?: Target;
  private width = 1;
  private height = 1;

  private data = new Float32Array(MAX_SEGMENTS * FLOATS);
  private pending: Segment[] = [];
  private elapsed = 0;
  private aliveFor = 0;
  private wipeLeft = 0;
  private dismiss = false;
  private seed = 0;

  constructor(private gl: GL, private half: boolean) {
    this.stamp = new Program(gl, STAMP_VERT, STAMP_FRAG);
    this.decay = new Program(gl, FULLSCREEN_VERT, DECAY_FRAG);
    this.instances = createInstances(gl, [4, 3], MAX_SEGMENTS);
  }

  get texture(): WebGLTexture { return this.a!.texture; }

  resize(width: number, height: number): void {
    const { gl } = this;
    // Queued segments use the old viewport's coordinates, so stamp them before it changes.
    if (this.a) this.flush();
    const old = this.a;
    const { dx, dy } = recenter(this.width, this.height, width, height);
    this.width = width;
    this.height = height;
    disposeTarget(gl, this.b);
    this.a = createTarget(gl, width, height, this.half);
    this.b = createTarget(gl, width, height, this.half);
    if (old) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, old.fbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.a.fbo);
      const x = dx;
      const y = this.a.height - old.height - dy; // GL counts from the bottom
      gl.blitFramebuffer(
        0, 0, old.width, old.height, x, y, x + old.width, y + old.height, gl.COLOR_BUFFER_BIT, gl.NEAREST,
      );
      disposeTarget(gl, old);
    }
  }

  add(segment: Segment): void {
    this.pending.push(segment);
  }

  refogAll(): void {
    this.flush();
    this.dismiss = true;
    this.wipeLeft = config.refog.wipeAllSeconds * 1.6;
  }

  update(dt: number): void {
    this.elapsed += dt;
    const tick = this.wipeLeft > 0 ? 0 : this.half ? TICK : TICK_8BIT;
    if (this.aliveFor <= 0) {
      this.elapsed = 0;
    } else if (this.elapsed >= tick) {
      this.runDecay(this.elapsed);
      this.aliveFor -= this.elapsed;
      this.wipeLeft = Math.max(0, this.wipeLeft - this.elapsed);
      this.elapsed = 0;
    }
    this.flush();
  }

  private runDecay(seconds: number): void {
    const { gl } = this;
    const { refog } = config;
    this.seed = (this.seed + 97) % 10007;
    gl.disable(gl.BLEND);
    bindTarget(gl, this.b!);
    this.decay.use()
      .tex('uTex', 0, this.a!.texture)
      .f('uCss', this.width, this.height)
      .f('uAmount', seconds / refog.seconds)
      .f('uWipeAmount', seconds / refog.wipeAllSeconds)
      .f('uUneven', refog.unevenness)
      .f('uDither', this.half ? 0 : 1 / 255)
      .f('uSeed', this.seed);
    gl.uniform1i(this.decay.at('uDismiss'), this.dismiss ? 1 : 0);
    drawFullscreen(gl);
    this.dismiss = false;
    [this.a, this.b] = [this.b, this.a];
  }

  private flush(): void {
    if (!this.pending.length) return;
    const { gl, data } = this;
    bindTarget(gl, this.a!);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.MAX);
    gl.blendFunc(gl.ONE, gl.ONE);
    this.stamp.use().f('uCss', this.width, this.height).f('uIrregular', config.brush.irregularity);
    gl.bindVertexArray(this.instances.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances.buffer);
    while (this.pending.length) {
      const batch = this.pending.splice(0, MAX_SEGMENTS);
      batch.forEach((s, i) => data.set([s.ax, s.ay, s.bx, s.by, s.ra, s.rb, s.strength], i * FLOATS));
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, batch.length * FLOATS);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, batch.length);
    }
    gl.bindVertexArray(null);
    gl.blendEquation(gl.FUNC_ADD);
    gl.disable(gl.BLEND);
    this.aliveFor = config.refog.seconds * 1.8;
  }
}
