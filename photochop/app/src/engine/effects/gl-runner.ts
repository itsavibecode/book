// Small WebGL2 pass runner shared by the GL compositor, the effect pipeline and the tests:
// a program cache keyed by fragment source, a full-screen triangle, a pool of RGBA8 render
// targets per size, uniform helpers and texture uploads from typed arrays.
//
// Row convention (same as the compositor): texel row y == document row y. Nothing here flips.
import type { Uniforms } from './types';

export interface Target { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number }

export interface Program {
  prog: WebGLProgram;
  loc(name: string): WebGLUniformLocation | null;
}

/** Full-screen triangle from gl_VertexID; no attributes. */
export const FULLSCREEN_VS = `#version 300 es
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}`;

/** Free targets kept per size; more than this are deleted on release. */
const POOL_PER_SIZE = 6;

export type FloatChannels = 1 | 2 | 3 | 4;

export class GlRunner {
  private programs = new Map<string, Program>();
  private pool = new Map<string, Target[]>();
  private live = new Set<Target>();
  private vao: WebGLVertexArrayObject;
  private unit = 0;
  private current: Program | null = null;
  /** Test hook: number of draw calls so far (cache tests count passes). */
  draws = 0;

  constructor(readonly gl: WebGL2RenderingContext) {
    const vao = gl.createVertexArray();
    if (!vao) throw new Error('WebGL2 vertex array creation failed');
    this.vao = vao;
  }

  /** A runner on its own small offscreen context (tests, tools). Throws without WebGL2. */
  static standalone(): GlRunner {
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas');
    const gl = (c as HTMLCanvasElement).getContext('webgl2', { premultipliedAlpha: false, antialias: false, depth: false, stencil: false }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('WebGL2 is not available');
    return new GlRunner(gl);
  }

  // ----- programs -----

  program(fragmentSource: string): Program {
    const hit = this.programs.get(fragmentSource);
    if (hit) return hit;
    const gl = this.gl;
    const mk = (type: number, src: string) => {
      const s = gl.createShader(type);
      if (!s) throw new Error('WebGL2 shader creation failed');
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(s);
        gl.deleteShader(s);
        throw new Error(`WebGL2 shader error: ${log}\n${numbered(src)}`);
      }
      return s;
    };
    const vs = mk(gl.VERTEX_SHADER, FULLSCREEN_VS), fs = mk(gl.FRAGMENT_SHADER, fragmentSource);
    const prog = gl.createProgram();
    if (!prog) throw new Error('WebGL2 program creation failed');
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`WebGL2 link error: ${gl.getProgramInfoLog(prog)}`);
    const locs = new Map<string, WebGLUniformLocation | null>();
    const p: Program = {
      prog,
      loc(name) {
        let l = locs.get(name);
        if (l === undefined) { l = gl.getUniformLocation(prog, name); locs.set(name, l); }
        return l;
      },
    };
    this.programs.set(fragmentSource, p);
    return p;
  }

  get programCount(): number {
    return this.programs.size;
  }

  // ----- targets -----

  target(w: number, h: number): Target {
    const k = `${w}x${h}`;
    const free = this.pool.get(k);
    const t = free?.pop() ?? this.createTarget(w, h);
    this.live.add(t);
    return t;
  }

  private createTarget(w: number, h: number): Target {
    const gl = this.gl;
    const tex = this.texture(gl.RGBA8, w, h);
    const fbo = gl.createFramebuffer();
    if (!fbo) throw new Error('WebGL2 framebuffer creation failed');
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fbo, w, h };
  }

  release(t: Target | null | undefined): void {
    if (!t || !this.live.delete(t)) return;
    const k = `${t.w}x${t.h}`;
    let free = this.pool.get(k);
    if (!free) { free = []; this.pool.set(k, free); }
    if (free.length < POOL_PER_SIZE) free.push(t);
    else this.destroy(t);
  }

  private destroy(t: Target): void {
    this.gl.deleteTexture(t.tex);
    this.gl.deleteFramebuffer(t.fbo);
  }

  /** Deletes every pooled (free) target, e.g. after a document resize. */
  trim(): void {
    for (const list of this.pool.values()) for (const t of list) this.destroy(t);
    this.pool.clear();
  }

  clear(t: Target): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.viewport(0, 0, t.w, t.h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  /** Fills a target with one straight RGBA colour (0..255 per channel). */
  fill(t: Target, rgba: readonly number[]): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.viewport(0, 0, t.w, t.h);
    gl.clearColor(rgba[0] / 255, rgba[1] / 255, rgba[2] / 255, rgba[3] / 255);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  // ----- drawing -----

  /**
   * One full-screen pass into target: binds it, uses prog, lets setup set uniforms and textures
   * (texture units are handed out in order from 0), draws the triangle.
   */
  draw(prog: Program, target: Target, setup: (u: Uniforms, bind: (name: string, tex: WebGLTexture, is3d?: boolean) => void) => void): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, target.w, target.h);
    gl.useProgram(prog.prog);
    this.current = prog;
    this.unit = 0;
    // Binds are applied after setup returns: setup may upload a texture (a LUT, a ramp), and an
    // upload rebinds the active unit, which would clobber a bind made earlier in setup.
    const binds: Array<[string, WebGLTexture, boolean]> = [];
    setup(this.uniforms, (name, tex, is3d) => { binds.push([name, tex, !!is3d]); });
    for (const [name, tex, is3d] of binds) this.bindTex(name, tex, is3d);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.draws++;
  }

  private bindTex(name: string, tex: WebGLTexture, is3d = false): void {
    const gl = this.gl;
    const loc = this.current?.loc(name);
    if (!loc) return;
    const u = this.unit++;
    gl.activeTexture(gl.TEXTURE0 + u);
    gl.bindTexture(is3d ? gl.TEXTURE_3D : gl.TEXTURE_2D, tex);
    gl.uniform1i(loc, u);
  }

  /** Uniform setter for the program of the draw in progress. Unknown names are ignored. */
  readonly uniforms: Uniforms = {
    f: (n, v) => { const l = this.current?.loc(n); if (l) this.gl.uniform1f(l, v); },
    i: (n, v) => { const l = this.current?.loc(n); if (l) this.gl.uniform1i(l, v); },
    ui: (n, v) => { const l = this.current?.loc(n); if (l) this.gl.uniform1ui(l, v >>> 0); },
    v2: (n, a, b) => { const l = this.current?.loc(n); if (l) this.gl.uniform2f(l, a, b); },
    v3: (n, a, b, c) => { const l = this.current?.loc(n); if (l) this.gl.uniform3f(l, a, b, c); },
    v4: (n, a, b, c, d) => { const l = this.current?.loc(n); if (l) this.gl.uniform4f(l, a, b, c, d); },
    fv: (n, v) => { const l = this.current?.loc(n); if (l) this.gl.uniform1fv(l, v); },
    v4v: (n, v) => { const l = this.current?.loc(n); if (l) this.gl.uniform4fv(l, v); },
    mat3: (n, m) => { const l = this.current?.loc(n); if (l) this.gl.uniformMatrix3fv(l, true, new Float32Array(Array.from(m))); },
  };

  /** ivec2 uniforms (sizes, offsets) are common enough to deserve a helper outside Uniforms. */
  iv2(name: string, a: number, b: number): void {
    const l = this.current?.loc(name);
    if (l) this.gl.uniform2i(l, a, b);
  }

  // ----- textures -----

  texture(internal: number, w: number, h: number): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture();
    if (!t) throw new Error('WebGL2 texture creation failed');
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texStorage2D(gl.TEXTURE_2D, 1, internal, Math.max(1, w), Math.max(1, h));
    return t;
  }

  /** RGBA8 texture from bytes (w * h * 4, row-major, row 0 = top). */
  uploadRgba8(w: number, h: number, data: Uint8Array | Uint8ClampedArray, into?: WebGLTexture): WebGLTexture {
    const gl = this.gl;
    const t = into ?? this.texture(gl.RGBA8, w, h);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, Math.max(1, w), Math.max(1, h), gl.RGBA, gl.UNSIGNED_BYTE,
      new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    return t;
  }

  /** Float texture with 1..4 channels per texel (R32F .. RGBA32F); read with texelFetch only. */
  uploadFloat(w: number, h: number, channels: FloatChannels, data: Float32Array): WebGLTexture {
    const gl = this.gl;
    const internal = [gl.R32F, gl.RG32F, gl.RGB32F, gl.RGBA32F][channels - 1];
    const format = [gl.RED, gl.RG, gl.RGB, gl.RGBA][channels - 1];
    const t = this.texture(internal, w, h);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, Math.max(1, w), Math.max(1, h), format, gl.FLOAT, data);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    return t;
  }

  /** RGB32F 3D texture for a size^3 LUT (red fastest). */
  uploadLut3(size: number, data: Float32Array): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture();
    if (!t) throw new Error('WebGL2 texture creation failed');
    gl.bindTexture(gl.TEXTURE_3D, t);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texStorage3D(gl.TEXTURE_3D, 1, gl.RGB32F, size, size, size);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, size, size, size, gl.RGB, gl.FLOAT, data);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    return t;
  }

  deleteTexture(t: WebGLTexture | null | undefined): void {
    if (t) this.gl.deleteTexture(t);
  }

  /** Reads a rect of a target as RGBA8 bytes (row 0 = top). */
  read(t: Target, x = 0, y = 0, w = t.w, h = t.h): Uint8ClampedArray {
    const out = new Uint8ClampedArray(Math.max(0, w * h * 4));
    if (w <= 0 || h <= 0) return out;
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
    gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(out.buffer));
    return out;
  }

  dispose(): void {
    const gl = this.gl;
    for (const p of this.programs.values()) gl.deleteProgram(p.prog);
    this.programs.clear();
    this.trim();
    for (const t of this.live) this.destroy(t);
    this.live.clear();
    gl.deleteVertexArray(this.vao);
  }
}

function numbered(src: string): string {
  return src.split('\n').map((l, i) => `${String(i + 1).padStart(4)} ${l}`).join('\n');
}
