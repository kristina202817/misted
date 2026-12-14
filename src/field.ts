import { BLOOM, applyBloom } from './bloom';
import { config } from './config';
import {
  FRAG_HEAD, FULLSCREEN_VERT, NOISE, Program, bindTarget, createInstances, createTarget, disposeTarget,
  drawFullscreen, type GL, type InstanceBuffer, type Target,
} from './gl';
import { recenter, type Segment } from './types';

/**
 * The physical state of the glass, one texel per CSS pixel (half resolution on phones):
 *
 *   R = fog density, 0 clean → 1 fully fogged
 *   G = liquid water pushed aside by the finger
 *   B = time since the spot was wiped, 0 → 1 over refog.seconds
 *
 * Fog returns by scaling the remaining clearness, the same everywhere, so a line
 * fades as a whole: its edges never creep inwards.
 */

const FLOATS = 7;
const MAX_SEGMENTS = 1024;
const TICK = 0.1;

const STAMP_VERT = `#version 300 es
layout(location = 0) in vec4 aSeg;
layout(location = 1) in vec3 aShape;   // radius a, radius b, strength
uniform vec2 uCss;
uniform float uFeather;
flat out vec4 vSeg;
flat out vec3 vShape;
out vec2 vPos;
void main() {
  vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  float pad = max(aShape.x, aShape.y) + uFeather * 1.5 + 4.0;
  vPos = mix(min(aSeg.xy, aSeg.zw) - pad, max(aSeg.xy, aSeg.zw) + pad, c);
  vSeg = aSeg;
  vShape = aShape;
  gl_Position = vec4(vPos.x / uCss.x * 2.0 - 1.0, 1.0 - vPos.y / uCss.y * 2.0, 0.0, 1.0);
}`;

// What the finger does this frame: R = fog wiped off, G = where water gets pushed to.
const STAMP_FRAG = `${FRAG_HEAD}
flat in vec4 vSeg;
flat in vec3 vShape;
in vec2 vPos;
out vec4 o;
uniform float uFeather, uIrregular;
${NOISE}
void main() {
  vec2 ab = vSeg.zw - vSeg.xy;
  vec2 ap = vPos - vSeg.xy;
  float h = clamp(dot(ap, ab) / max(dot(ab, ab), 1e-4), 0.0, 1.0);
  float r = mix(vShape.x, vShape.y, h);
  float f = min(uFeather, r * 1.1);              // thin trails get a thinner edge
  float wobble = (vnoise(vPos * 0.07) - 0.5) * 1.2 + (vnoise(vPos * 0.23 + 31.0) - 0.5) * 0.8;
  float d = length(ap - ab * h) - r + wobble * uIrregular * min(1.0, r / 10.0);
  float wiped = 1.0 - smoothstep(-f * 0.5, f * 0.5, d);

  // The wet edge swells and thins along the line, as surface tension pulls it together.
  float x = (d - f * 0.42) / (1.0 + f * 0.14);
  float beading = mix(0.5, 1.0, smoothstep(0.35, 0.75, vnoise(vPos * 0.13 + 9.0)));
  float pushed = exp(-x * x) * beading * min(1.0, r / 8.0);
  o = vec4(wiped * vShape.z, pushed, 0.0, 0.0);
}`;

const UPDATE_FRAG = `${FRAG_HEAD}
in vec2 uv;
out vec4 o;
uniform sampler2D uField, uBrush;
uniform vec2 uCss;
uniform float uAge, uUneven, uDry, uSeconds, uHold;
uniform vec3 uBreath;       // progress before, progress after, seconds since it began
uniform vec2 uBloom;        // breath from the microphone: level before, level after
${NOISE}
${BLOOM}
float clearness(float age) { return cos(clamp((age - uHold) / (1.0 - uHold), 0.0, 1.0) * 1.5708); }
float breath(float t, float delay) { return 1.0 - smoothstep(0.0, 1.0, t * 1.6 - 0.6 * delay); }
void main() {
  vec4 f = texture(uField, uv);
  vec2 brush = texture(uBrush, uv).rg;
  vec2 p = uv * uCss;
  float n = vnoise(p / 120.0) * 0.65 + vnoise(p / 48.0 + 40.0) * 0.35;

  // Re-fogging: nothing for a while, then a faint haze, then thicker. Uniform apart from slow variation.
  float clear = 1.0 - f.r;
  float age = min(1.0, f.b + uAge * (1.0 + uUneven * (n * 2.0 - 1.0)));
  clear *= age >= 1.0 ? 0.0 : clearness(age) / max(clearness(f.b), 1e-3);

  // A warm breath, spreading from the middle. Spots wiped after it began stay clean.
  if (uBreath.y > 0.0 && age * uSeconds * 1.4 + 0.06 >= uBreath.z) {
    float delay = clamp(length(uv - 0.5) * 1.3 + (n - 0.5) * 0.5, 0.0, 1.0);
    clear *= breath(uBreath.y, delay) / max(breath(uBreath.x, delay), 1e-3);
  }

  float left = 1.0;
  if (uBloom.y > uBloom.x) left = (1.0 - bloom(p, uCss, uBloom.y)) / max(1.0 - bloom(p, uCss, uBloom.x), 1e-3);
  clear *= left;

  // Only fog that was really there turns into water at the rim.
  float water = max(f.g * uDry, brush.g * (1.0 - clear)) * (1.0 - brush.r);
  if (uBreath.y > 0.0) water *= 0.94;
  water *= left;
  if (brush.r > clear) { clear = brush.r; age = 0.0; }
  o = vec4(1.0 - clear, water, age, 1.0);
}`;

// The recipient's glass: the same fog, but only as much of it as has been breathed on.
const VAPOUR_FRAG = `${FRAG_HEAD}
in vec2 uv;
out vec4 o;
uniform sampler2D uField;
uniform vec2 uCss;
uniform float uVapour;
${NOISE}
${BLOOM}
void main() {
  vec4 f = texture(uField, uv);
  float v = bloom(uv * uCss, uCss, uVapour);
  o = vec4(f.rg * v, f.b, 1.0);
}`;

export class Field {
  private stamp: Program;
  private step: Program;
  private veil: Program;
  private instances: InstanceBuffer;
  private a?: Target;
  private b?: Target;
  private brush?: Target;
  private veiled?: Target;
  private width = 1;
  private height = 1;
  private data = new Float32Array(MAX_SEGMENTS * FLOATS);
  private pending: Segment[] = [];
  private elapsed = 0;
  /** How long fog is still changing, in units of refog.seconds. */
  private aliveFor = 0;
  /** Seconds since "Wipe all", or Infinity. */
  private sinceBreath = Infinity;
  private breathSeconds = 1;
  /** Reading someone's note: fog doesn't grow back by itself, setVapour() decides. */
  private reading = false;
  private vapour = 0;
  private everywhere = false;
  /** Breath not yet applied to the sender's glass. */
  private bloomFrom = 0;
  private bloomTo = 0;

  constructor(private gl: GL, private half: boolean) {
    this.stamp = new Program(gl, STAMP_VERT, STAMP_FRAG);
    this.step = new Program(gl, FULLSCREEN_VERT, UPDATE_FRAG);
    this.veil = new Program(gl, FULLSCREEN_VERT, VAPOUR_FRAG);
    this.instances = createInstances(gl, [4, 3], MAX_SEGMENTS);
  }

  get texture(): WebGLTexture { return (this.reading ? this.veiled! : this.a!).texture; }

  resize(width: number, height: number): void {
    const { gl } = this;
    // Queued segments use the old viewport's coordinates, so stamp them before it changes.
    if (this.a && this.pending.length) this.run(0);
    const old = this.a;
    const { dx, dy } = recenter(this.width, this.height, width, height);
    this.width = width;
    this.height = height;
    disposeTarget(gl, this.b);
    disposeTarget(gl, this.brush);
    disposeTarget(gl, this.veiled);
    this.a = createTarget(gl, width, height, this.half);
    this.b = createTarget(gl, width, height, this.half);
    this.brush = createTarget(gl, width, height, false);
    this.veiled = createTarget(gl, width, height, this.half);
    this.fill();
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

  /** Covers the glass in untouched fog. */
  private fill(): void {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.a!.fbo);
    gl.clearColor(1, 0, 1, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  setNote(segments: Segment[] | null): void {
    this.reading = segments !== null;
    this.sinceBreath = Infinity;
    this.pending = segments?.slice() ?? [];
    this.fill();
    if (segments) this.run(0);
    this.aliveFor = 0;
  }

  setVapour(level: number, everywhere: boolean): void {
    this.vapour = level;
    this.everywhere = everywhere;
  }

  bloom(from: number, to: number): void {
    if (this.aliveFor <= 0 && !this.pending.length) return; // nothing is wiped
    if (this.bloomTo <= this.bloomFrom) this.bloomFrom = from;
    this.bloomTo = to;
  }

  add(segment: Segment): void {
    this.pending.push(segment);
  }

  refogAll(seconds: number): void {
    if (this.pending.length) this.run(0);
    this.breathSeconds = seconds;
    this.sinceBreath = 0;
  }

  update(dt: number): void {
    if (!this.reading) return this.advance(dt);
    const breathing = this.sinceBreath < this.breathSeconds;
    if (this.pending.length || breathing) this.run(breathing ? dt : 0);
    const { gl } = this;
    gl.disable(gl.BLEND);
    bindTarget(gl, this.veiled!);
    this.veil.use().tex('uField', 0, this.a!.texture).f('uCss', this.width, this.height).f('uVapour', this.vapour);
    applyBloom(this.veil, this.everywhere);
    drawFullscreen(gl);
  }

  private advance(dt: number): void {
    this.elapsed += dt;
    const breathing = this.sinceBreath < this.breathSeconds;
    const blooming = this.bloomTo > this.bloomFrom;
    if (!this.pending.length && !breathing && !blooming && (this.aliveFor <= 0 || this.elapsed < TICK)) {
      if (this.aliveFor <= 0) this.elapsed = 0;
      return;
    }
    this.run(this.elapsed);
    this.elapsed = 0;
  }

  private run(seconds: number): void {
    const { gl, step } = this;
    const { refog, water } = config;
    this.drawBrush();

    const before = Math.min(1, this.sinceBreath / this.breathSeconds);
    this.sinceBreath += seconds;
    const after = Math.min(1, this.sinceBreath / this.breathSeconds);
    const breathing = before < 1;

    gl.disable(gl.BLEND);
    bindTarget(gl, this.b!);
    applyBloom(step.use())
      .tex('uField', 0, this.a!.texture)
      .tex('uBrush', 1, this.brush!.texture)
      .f('uCss', this.width, this.height)
      .f('uAge', seconds / refog.seconds)
      .f('uSeconds', refog.seconds)
      .f('uHold', Math.min(0.9, refog.holdSeconds / refog.seconds))
      .f('uUneven', refog.unevenness)
      .f('uBloom', this.bloomFrom, this.bloomTo)
      .f('uDry', Math.exp((-3 * seconds) / water.dryingSeconds))
      .f('uBreath', breathing ? before : 0, breathing ? after : 0,
        // Nobody writes on a mirror they're reading, so there the breath covers everything.
        breathing && !this.reading ? this.sinceBreath : 0);
    drawFullscreen(gl);
    this.bloomFrom = this.bloomTo = 0;
    [this.a, this.b] = [this.b, this.a];
    this.aliveFor -= seconds / refog.seconds;
  }

  private drawBrush(): void {
    const { gl, data } = this;
    bindTarget(gl, this.brush!);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!this.pending.length) return;
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.MAX);
    gl.blendFunc(gl.ONE, gl.ONE);
    this.stamp.use()
      .f('uCss', this.width, this.height)
      .f('uFeather', config.brush.feather)
      .f('uIrregular', config.brush.irregularity);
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
    this.aliveFor = 1 / Math.max(0.1, 1 - config.refog.unevenness) + 0.1;
  }
}
