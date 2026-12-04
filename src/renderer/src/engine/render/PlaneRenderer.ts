import { rectIntersect, type Rect } from '../core/geometry';
import type { ScreenModel } from '../model/modelDraw';
import { TILE_SIZE, type Surface, type Tile } from '../raster/Surface';
import type { Homography } from '../raster/warp';
import type { Tiling } from '../anim/pieceSample';
import type { Placement } from '../anim/space';

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

/** Biggest piece of the target drawn in one go (the WebGL canvas never grows past it). */
const CHUNK = 2048;

/** A sheet: its own box, drawn through its homography (perspective-correct, multisampled edges). */
const SHEET_VS = `#version 300 es
in vec2 aQ;
uniform mat3 uH;
uniform vec4 uView;
out vec2 vQ;
void main() {
  vec3 s = uH * vec3(aQ, 1.0);
  // Device pixels (s.xy / s.z) to clip space for the chunk at uView, kept projective by s.z.
  gl_Position = vec4(2.0 * (s.x - uView.x * s.z) / uView.z - s.z, s.z - 2.0 * (s.y - uView.y * s.z) / uView.w, 0.0, s.z);
  vQ = aQ;
}`;

const SHEET_FS = `#version 300 es
precision highp float;
in vec2 vQ;
uniform sampler2D uTex;
uniform vec2 uSize;
uniform float uShade;
out vec4 outColor;
void main() {
  vec4 c = texture(uTex, vQ / uSize);
  outColor = vec4(c.rgb * uShade, c.a);
}`;

/**
 * A model's triangles: corners in device pixels times distance, depth from the distance, a flat
 * colour each, and for painted ones a UV and the light (premultiplied paint over the lit colour).
 */
const MESH_VS = `#version 300 es
in vec3 aP;
in vec4 aQ;
in vec3 aT;
uniform vec4 uView;
uniform vec2 uDepth;
out vec4 vC;
out vec3 vT;
void main() {
  float d = clamp((aP.z - uDepth.x) / (uDepth.y - uDepth.x), 0.0, 1.0) * 2.0 - 1.0;
  gl_Position = vec4(2.0 * (aP.x - uView.x * aP.z) / uView.z - aP.z, aP.z - 2.0 * (aP.y - uView.y * aP.z) / uView.w, d * aP.z, aP.z);
  vC = aQ;
  vT = aT;
}`;

const MESH_FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform float uPaint;
in vec4 vC;
in vec3 vT;
out vec4 outColor;
void main() {
  vec4 c = vC;
  if (uPaint > 0.5) {
    vec4 p = texture(uTex, vT.xy);
    c = vec4(c.rgb * (1.0 - p.a) + p.rgb * vT.z * c.a, c.a);
  }
  outColor = c;
}`;

/** The most memory painted models' textures keep on the GPU (the least lately drawn go first). */
const MODEL_TEXTURE_BUDGET = 256 * 1024 * 1024;

/**
 * Sheets drawn together (faces of a box): each corner comes in already projected, in device
 * pixels times its distance, so faces meeting at a hinge share exactly the same corners and the
 * GPU leaves no gap or overlap along it.
 */
const BATCH_VS = `#version 300 es
in vec2 aQ;
in vec3 aP;
uniform vec4 uView;
out vec2 vQ;
void main() {
  gl_Position = vec4(2.0 * (aP.x - uView.x * aP.z) / uView.z - aP.z, aP.z - 2.0 * (aP.y - uView.y * aP.z) / uView.w, 0.0, aP.z);
  vQ = aQ;
}`;

const BATCH_FS = `#version 300 es
precision highp float;
in vec2 vQ;
uniform sampler2D uTex;
uniform vec2 uSize;
uniform float uShade;
uniform float uOpacity;
out vec4 outColor;
void main() {
  vec4 c = texture(uTex, vQ / uSize);
  outColor = vec4(c.rgb * uShade, c.a) * uOpacity;
}`;

/** A repeating plane: every pixel of the chunk finds its piece point through the inverse homography. */
const PLANE_VS = `#version 300 es
in vec2 aQ;
void main() {
  gl_Position = vec4(aQ, 0.0, 1.0);
}`;

const PLANE_FS = `#version 300 es
precision highp float;
uniform mat3 uInv;
uniform vec4 uView;
uniform sampler2D uTex;
uniform vec2 uSize;
uniform vec2 uScroll;
uniform vec2 uWrap;
uniform float uShade;
out vec4 outColor;
void main() {
  // Device pixel (top-left origin) of this fragment.
  vec2 d = vec2(uView.x + gl_FragCoord.x, uView.y + uView.w - gl_FragCoord.y);
  vec3 q = uInv * vec3(d, 1.0);
  if (q.z <= 0.0) discard;
  vec2 p = q.xy / q.z;
  // Along an axis it doesn't repeat on, the strip ends at the piece's edges (smoothed over a pixel).
  float cover = 1.0;
  for (int i = 0; i < 2; i++) {
    if (uWrap[i] < 0.5) {
      float edge = min(p[i], uSize[i] - p[i]) / max(fwidth(p[i]), 1e-6);
      cover *= clamp(edge + 0.5, 0.0, 1.0);
    }
  }
  if (cover <= 0.0) discard;
  vec4 c = texture(uTex, (p - uScroll) / uSize) * cover;
  outColor = vec4(c.rgb * uShade, c.a);
}`;

/**
 * Puffs: one quad each, many at once (instanced). A corner (-1 … 1 along and across the puff) is
 * its middle plus half its length along its angle and half its width across, in document pixels,
 * then device pixels; the tip is sampled across it (its smaller copies for small puffs).
 */
const PUFF_VS = `#version 300 es
in vec2 aQ;
in vec4 aMid;
in vec2 aAcross;
in vec4 aColor;
uniform mat3 uM;
uniform vec4 uView;
out vec2 vUV;
out vec4 vColor;
void main() {
  vec2 p = aMid.xy + aMid.zw * aQ.x + aAcross * aQ.y;
  vec3 d = uM * vec3(p, 1.0);
  gl_Position = vec4(2.0 * (d.x - uView.x) / uView.z - 1.0, 1.0 - 2.0 * (d.y - uView.y) / uView.w, 0.0, 1.0);
  vUV = (aQ + 1.0) * 0.5;
  vColor = aColor;
}`;

const PUFF_FS = `#version 300 es
precision highp float;
in vec2 vUV;
in vec4 vColor;
uniform sampler2D uTip;
out vec4 outColor;
void main() {
  outColor = vColor * texture(uTip, vUV).r;
}`;

/** One puff for the GPU (see anim/trailDraw): middle, half-length along, half-width across, straight colour and alpha. */
export interface GpuPuff {
  readonly x: number;
  readonly y: number;
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
  readonly color: { readonly r: number; readonly g: number; readonly b: number };
  readonly alpha: number;
}

/** A tip (greyscale mask) as the GPU samples it. */
export interface GpuTip {
  readonly w: number;
  readonly h: number;
  readonly data: Uint8Array;
}

interface Program {
  prog: WebGLProgram;
  loc: Record<string, WebGLUniformLocation | null>;
}

/** One sheet of a batch (see drawBatch). */
export interface GpuSheet {
  src: Surface;
  pl: Placement;
  shade: number;
  opacity: number;
}

interface Texture {
  tex: WebGLTexture;
  tiles: (Tile | null)[];
  wrap: boolean;
}

/** Row-major homography → GLSL column-major mat3. */
function glMat3(h: Homography): Float32Array {
  return new Float32Array([h[0], h[3], h[6], h[1], h[4], h[7], h[2], h[5], h[8]]);
}

/** a ∘ b for row-major homographies (b first). */
function compose(a: Homography, b: Homography): Homography {
  const out = new Array<number>(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return out as unknown as Homography;
}

/** Scale a homography so its largest entry is about 1 (keeps float32 in the shader precise). */
function normalised(h: Homography): Homography {
  const k = Math.max(...h.map(Math.abs)) || 1;
  return h.map((v) => v / k) as unknown as Homography;
}

/**
 * Pieces tilted in 3D, drawn on the GPU with WebGL2 (Canvas 2D can't draw a true perspective
 * image). A piece's pixels become a texture with mip levels and, where the GPU has it,
 * anisotropic filtering, so a sheet tilted far back stays sharp without shimmering; edges get 4×
 * multisampling. Each piece is drawn into the 2D target in device pixels, a chunk at a time.
 * If WebGL2 is missing or the GPU resets, `draw` says no and the caller uses the CPU path.
 */
export class PlaneRenderer {
  private canvas: OffscreenCanvas | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private sheet: Program | null = null;
  private plane: Program | null = null;
  private batch: Program | null = null;
  private mesh: Program | null = null;
  private meshBuffer: WebGLBuffer | null = null;
  private puff: (Program & { attrs: { q: number; mid: number; across: number; color: number } }) | null = null;
  private puffCorners: WebGLBuffer | null = null;
  private puffBuffer: WebGLBuffer | null = null;
  private puffVao: WebGLVertexArrayObject | null = null;
  private tips = new Map<GpuTip, WebGLTexture>();
  private quad: WebGLBuffer | null = null;
  private batchBuffer: WebGLBuffer | null = null;
  private screenQuad: WebGLBuffer | null = null;
  private textures = new Map<Surface, Texture>();
  /** The models' vertex data, kept between draws (grown as needed). */
  private meshBuf = new Float32Array(0);
  /** Painted models' textures, by when they were last drawn. */
  private modelTextures = new Map<Surface, Texture & { used: number }>();
  private modelClock = 0;
  private lost = false;
  private failed = false;
  private aniso = 0;
  private maxTexture = 0;
  private zeros = new Uint8Array(TILE_SIZE * TILE_SIZE * 4);
  private scratch = new Uint8Array(TILE_SIZE * TILE_SIZE * 4);

  /** True once WebGL2 has worked here (for tests and the performance overlay). */
  get ready(): boolean {
    return this.init() !== null;
  }

  private init(): WebGL2RenderingContext | null {
    if (this.gl && !this.lost) return this.gl;
    if (this.failed || this.lost || typeof OffscreenCanvas === 'undefined') return null;
    try {
      const canvas = new OffscreenCanvas(256, 256);
      const gl = canvas.getContext('webgl2', { antialias: true, premultipliedAlpha: true, alpha: true, depth: true, stencil: false, preserveDrawingBuffer: false });
      if (!gl) {
        this.failed = true;
        return null;
      }
      canvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        this.lost = true;
        this.textures.clear();
        this.modelTextures.clear();
        this.tips.clear();
        this.puffVao = null;
      });
      canvas.addEventListener('webglcontextrestored', () => {
        this.lost = false;
        this.gl = null;
      });
      this.canvas = canvas;
      this.gl = gl;
      this.sheet = this.program(gl, SHEET_VS, SHEET_FS, ['uH', 'uView', 'uTex', 'uSize', 'uShade']);
      this.plane = this.program(gl, PLANE_VS, PLANE_FS, ['uInv', 'uView', 'uTex', 'uSize', 'uScroll', 'uWrap', 'uShade']);
      this.batch = this.program(gl, BATCH_VS, BATCH_FS, ['uView', 'uTex', 'uSize', 'uShade', 'uOpacity']);
      this.mesh = this.program(gl, MESH_VS, MESH_FS, ['uView', 'uDepth', 'uTex', 'uPaint']);
      this.meshBuffer = gl.createBuffer();
      const puff = this.program(gl, PUFF_VS, PUFF_FS, ['uM', 'uView', 'uTip']);
      this.puff = { ...puff, attrs: { q: gl.getAttribLocation(puff.prog, 'aQ'), mid: gl.getAttribLocation(puff.prog, 'aMid'), across: gl.getAttribLocation(puff.prog, 'aAcross'), color: gl.getAttribLocation(puff.prog, 'aColor') } };
      this.puffCorners = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.puffCorners);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      this.puffBuffer = gl.createBuffer();
      this.quad = gl.createBuffer();
      this.batchBuffer = gl.createBuffer();
      this.screenQuad = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.screenQuad);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const ext = gl.getExtension('EXT_texture_filter_anisotropic');
      this.aniso = ext ? Math.min(16, gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number) : 0;
      this.maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      return gl;
    } catch {
      this.failed = true;
      return null;
    }
  }

  private program(gl: WebGL2RenderingContext, vs: string, fs: string, uniforms: string[]): Program {
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(prog, 0, 'aQ');
    gl.bindAttribLocation(prog, 1, 'aP');
    gl.bindAttribLocation(prog, 2, 'aT');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(prog) ?? 'program');
    return { prog, loc: Object.fromEntries(uniforms.map((u) => [u, gl.getUniformLocation(prog, u)])) };
  }

  /** The piece's texture, brought up to date tile by tile (premultiplied, then mip levels on the GPU). */
  private texture(gl: WebGL2RenderingContext, src: Surface, wrap: boolean, cache: Map<Surface, Texture> = this.textures): WebGLTexture | null {
    let t = cache.get(src);
    if (t && t.wrap !== wrap) {
      gl.deleteTexture(t.tex);
      cache.delete(src);
      t = undefined;
    }
    if (!t) {
      const tex = gl.createTexture();
      if (!tex) return null;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      const levels = Math.floor(Math.log2(Math.max(src.width, src.height))) + 1;
      gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, src.width, src.height);
      const mode = wrap ? gl.REPEAT : gl.CLAMP_TO_EDGE;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, mode);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, mode);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      if (this.aniso > 1) gl.texParameterf(gl.TEXTURE_2D, 0x84fe /* TEXTURE_MAX_ANISOTROPY_EXT */, this.aniso);
      t = { tex, tiles: src.tiles.map(() => undefined as unknown as Tile | null), wrap };
      cache.set(src, t);
    }
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    let changed = false;
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, TILE_SIZE);
    for (let i = 0; i < src.tiles.length; i++) {
      const tile = src.tiles[i];
      if (t.tiles[i] === tile && t.tiles[i] !== undefined) continue;
      const r = src.tileRect(i);
      let data = this.zeros;
      if (tile) {
        // Premultiply on the way up, so smoothing and mip levels mix colours by their coverage.
        const s = this.scratch;
        for (let p = 0; p < tile.length; p += 4) {
          const a = tile[p + 3];
          s[p] = (tile[p] * a + 127) / 255;
          s[p + 1] = (tile[p + 1] * a + 127) / 255;
          s[p + 2] = (tile[p + 2] * a + 127) / 255;
          s[p + 3] = a;
        }
        data = s;
      }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, r.x, r.y, r.w, r.h, gl.RGBA, gl.UNSIGNED_BYTE, data);
      t.tiles[i] = tile;
      changed = true;
    }
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    if (changed) gl.generateMipmap(gl.TEXTURE_2D);
    return t.tex;
  }

  /** A stroke is under way on `src` inside r (its tiles keep their arrays): upload those tiles again next time. */
  touch(src: Surface, r: Rect): void {
    const t = this.textures.get(src) ?? this.modelTextures.get(src);
    if (!t) return;
    const tx0 = Math.max(0, Math.floor(r.x / TILE_SIZE));
    const ty0 = Math.max(0, Math.floor(r.y / TILE_SIZE));
    const tx1 = Math.min(src.cols - 1, Math.floor((r.x + r.w - 1) / TILE_SIZE));
    const ty1 = Math.min(src.rows - 1, Math.floor((r.y + r.h - 1) / TILE_SIZE));
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) t.tiles[ty * src.cols + tx] = undefined as unknown as Tile | null;
  }

  /** Room for n floats of vertex data (the same buffer each draw; only n of it is sent). */
  private meshData(n: number): Float32Array {
    if (this.meshBuf.length < n) this.meshBuf = new Float32Array(Math.max(n, this.meshBuf.length * 2));
    return this.meshBuf.subarray(0, n);
  }

  /** A painted model's texture, up to date; the least lately drawn let go past the budget. */
  private modelTexture(gl: WebGL2RenderingContext, src: Surface): WebGLTexture | null {
    const tex = this.texture(gl, src, false, this.modelTextures as Map<Surface, Texture>);
    const t = this.modelTextures.get(src);
    if (t) t.used = ++this.modelClock;
    let bytes = 0;
    for (const s of this.modelTextures.keys()) bytes += s.width * s.height * 5.4;
    if (bytes > MODEL_TEXTURE_BUDGET) {
      for (const [s, old] of [...this.modelTextures].sort((a, b) => a[1].used - b[1].used)) {
        if (bytes <= MODEL_TEXTURE_BUDGET || s === src) break;
        gl.deleteTexture(old.tex);
        this.modelTextures.delete(s);
        bytes -= s.width * s.height * 5.4;
      }
    }
    return tex;
  }

  /** Let go of the textures of pieces that are gone. */
  retain(live: ReadonlySet<Surface>): void {
    for (const [s, t] of this.textures) {
      if (live.has(s)) continue;
      this.gl?.deleteTexture(t.tex);
      this.textures.delete(s);
    }
  }

  /**
   * Draw `src` through placement `pl` (piece pixels → document pixels) into the target inside
   * `area` (document pixels), with the target's own transform, clip and alpha. False when the GPU
   * can't (no WebGL2, a reset, a piece too big for a texture): then nothing was drawn.
   */
  draw(target: Ctx2D, src: Surface, pl: Placement, tiling: Tiling | null, area: Rect, shade = 1): boolean {
    const gl = this.init();
    if (!gl || !this.canvas || !this.sheet || !this.plane || gl.isContextLost()) return false;
    if (src.width > this.maxTexture || src.height > this.maxTexture) return false;
    const m = target.getTransform();
    // Document → device pixels, then the piece's homography on top.
    const toDevice: Homography = [m.a, m.c, m.e, m.b, m.d, m.f, 0, 0, 1];
    const h = compose(toDevice, pl.h);
    const corners = [
      [area.x, area.y],
      [area.x + area.w, area.y],
      [area.x, area.y + area.h],
      [area.x + area.w, area.y + area.h],
    ].map(([x, y]) => ({ x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f }));
    const tw = target.canvas.width;
    const th = target.canvas.height;
    const x0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.x))));
    const y0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.y))));
    const x1 = Math.min(tw, Math.ceil(Math.max(...corners.map((p) => p.x))));
    const y1 = Math.min(th, Math.ceil(Math.max(...corners.map((p) => p.y))));
    if (x1 <= x0 || y1 <= y0) return true;
    const tex = this.texture(gl, src, tiling !== null);
    if (!tex) return false;
    const inv = tiling ? invert(h) : null;
    if (tiling && !inv) return true;
    const cw = Math.min(CHUNK, x1 - x0);
    const ch = Math.min(CHUNK, y1 - y0);
    if (this.canvas.width < cw || this.canvas.height < ch) {
      this.canvas.width = Math.max(this.canvas.width, cw);
      this.canvas.height = Math.max(this.canvas.height, ch);
    }
    const H = this.canvas.height;
    for (let cy = y0; cy < y1; cy += CHUNK) {
      for (let cx = x0; cx < x1; cx += CHUNK) {
        const w = Math.min(CHUNK, x1 - cx);
        const hh = Math.min(CHUNK, y1 - cy);
        // The chunk sits at the top-left of the canvas (GL's origin is bottom-left).
        gl.viewport(0, H - hh, w, hh);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(0, H - hh, w, hh);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        if (tiling && inv) this.drawPlane(gl, normalised(inv), { x: cx, y: cy, w, h: hh }, src, tiling, shade);
        else this.drawSheet(gl, normalised(h), { x: cx, y: cy, w, h: hh }, src, shade);
        gl.disable(gl.SCISSOR_TEST);
        target.save();
        target.setTransform(1, 0, 0, 1, 0, 0);
        target.drawImage(this.canvas, 0, 0, w, hh, cx, cy, w, hh);
        target.restore();
      }
    }
    return true;
  }

  /**
   * Draw sheets together, back to front, inside `area` (document pixels), as one picture on the
   * target (with the target's own transform, clip and alpha; each sheet's opacity and shade are
   * its own). Corners that land on the same point (a hinge's ends) are worked out once and shared,
   * so the multisampled edge between two faces is solid. False when the GPU can't: nothing drawn.
   */
  drawBatch(target: Ctx2D, sheets: readonly GpuSheet[], area: Rect): boolean {
    const gl = this.init();
    if (!gl || !this.canvas || !this.batch || gl.isContextLost()) return false;
    if (sheets.some((s) => s.src.width > this.maxTexture || s.src.height > this.maxTexture)) return false;
    const m = target.getTransform();
    const toDevice: Homography = [m.a, m.c, m.e, m.b, m.d, m.f, 0, 0, 1];
    // Each sheet's corners in device pixels times distance; a corner already seen is reused as it is.
    const seen: number[][] = [];
    const shared = (p: number[]): number[] => {
      const x = p[0] / p[2];
      const y = p[1] / p[2];
      for (const q of seen) {
        if (Math.abs(q[0] / q[2] - x) < 1e-6 && Math.abs(q[1] / q[2] - y) < 1e-6 && Math.abs(q[2] - p[2]) <= 1e-9 * Math.abs(p[2])) return q;
      }
      seen.push(p);
      return p;
    };
    const verts = sheets.map((s) => {
      const h = compose(toDevice, s.pl.h);
      const { width: w, height: hh } = s.src;
      // Strip order: top-left, top-right, bottom-left, bottom-right.
      return [
        [0, 0],
        [w, 0],
        [0, hh],
        [w, hh],
      ].map(([qx, qy]) => ({ q: [qx, qy], p: shared([h[0] * qx + h[1] * qy + h[2], h[3] * qx + h[4] * qy + h[5], h[6] * qx + h[7] * qy + h[8]]) }));
    });
    const corners = [
      [area.x, area.y],
      [area.x + area.w, area.y],
      [area.x, area.y + area.h],
      [area.x + area.w, area.y + area.h],
    ].map(([x, y]) => ({ x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f }));
    const x0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.x))));
    const y0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.y))));
    const x1 = Math.min(target.canvas.width, Math.ceil(Math.max(...corners.map((p) => p.x))));
    const y1 = Math.min(target.canvas.height, Math.ceil(Math.max(...corners.map((p) => p.y))));
    if (x1 <= x0 || y1 <= y0) return true;
    const textures = sheets.map((s) => this.texture(gl, s.src, false));
    if (textures.some((t) => !t)) return false;
    const cw = Math.min(CHUNK, x1 - x0);
    const ch = Math.min(CHUNK, y1 - y0);
    if (this.canvas.width < cw || this.canvas.height < ch) {
      this.canvas.width = Math.max(this.canvas.width, cw);
      this.canvas.height = Math.max(this.canvas.height, ch);
    }
    const H = this.canvas.height;
    const p = this.batch;
    const data = new Float32Array(sheets.length * 4 * 5);
    verts.forEach((vs, i) => vs.forEach((v, k) => data.set([v.q[0], v.q[1], v.p[0], v.p[1], v.p[2]], (i * 4 + k) * 5)));
    for (let cy = y0; cy < y1; cy += CHUNK) {
      for (let cx = x0; cx < x1; cx += CHUNK) {
        const w = Math.min(CHUNK, x1 - cx);
        const hh = Math.min(CHUNK, y1 - cy);
        gl.viewport(0, H - hh, w, hh);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(0, H - hh, w, hh);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(p.prog);
        gl.uniform4f(p.loc.uView, cx, cy, w, hh);
        gl.uniform1i(p.loc.uTex, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.batchBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 20, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 20, 8);
        gl.activeTexture(gl.TEXTURE0);
        sheets.forEach((s, i) => {
          gl.bindTexture(gl.TEXTURE_2D, textures[i]);
          gl.uniform2f(p.loc.uSize, s.src.width, s.src.height);
          gl.uniform1f(p.loc.uShade, s.shade);
          gl.uniform1f(p.loc.uOpacity, s.opacity);
          gl.drawArrays(gl.TRIANGLE_STRIP, i * 4, 4);
        });
        gl.disableVertexAttribArray(1);
        gl.disable(gl.SCISSOR_TEST);
        target.save();
        target.setTransform(1, 0, 0, 1, 0, 0);
        target.drawImage(this.canvas, 0, 0, w, hh, cx, cy, w, hh);
        target.restore();
      }
    }
    return true;
  }

  /**
   * A 3D model (see model/modelDraw) drawn into the target inside `area` (document pixels),
   * opaque with a depth buffer so its parts cut through each other right, then laid on with the
   * target's own transform, clip and alpha (its opacity). False when the GPU can't.
   */
  drawModel(target: Ctx2D, sm: ScreenModel, area: Rect): boolean {
    const gl = this.init();
    if (!gl || !this.canvas || !this.mesh || gl.isContextLost()) return false;
    const m = target.getTransform();
    const nTri = sm.tris.length / 9;
    const nInk = sm.ink ? sm.ink.length / 9 : 0;
    if (nTri + nInk === 0) return true;
    // Corners in device pixels times distance, a premultiplied colour (opaque faces, opaque ink), and a UV and light for paint.
    const data = this.meshData((nTri + nInk) * 3 * 10);
    const [ma, mb, mc, md, me, mf] = [m.a, m.b, m.c, m.d, m.e, m.f];
    /** Triangle k of src (9 numbers each) as vertices `at` onwards, coloured by cols at k, with its UVs (uvs at k) and light, or none. */
    const put = (src: Float32Array, k: number, at: number, cols: Uint8ClampedArray, uvs: Float32Array | null, tone: number) => {
      const a = cols[k * 4 + 3] / 255;
      const r = (cols[k * 4] / 255) * a;
      const g = (cols[k * 4 + 1] / 255) * a;
      const b = (cols[k * 4 + 2] / 255) * a;
      for (let v = 0; v < 3; v++) {
        const i = k * 9 + v * 3;
        const x = src[i];
        const y = src[i + 1];
        const z = src[i + 2];
        const o = (at * 3 + v) * 10;
        data[o] = (ma * x + mc * y + me) * z;
        data[o + 1] = (mb * x + md * y + mf) * z;
        data[o + 2] = z;
        data[o + 3] = r;
        data[o + 4] = g;
        data[o + 5] = b;
        data[o + 6] = a;
        if (uvs) {
          data[o + 7] = uvs[k * 6 + v * 2];
          data[o + 8] = uvs[k * 6 + v * 2 + 1];
          data[o + 9] = tone;
        } else {
          data[o + 7] = 0;
          data[o + 8] = 0;
          data[o + 9] = 1;
        }
      }
    };
    // Plain triangles first, then each texture's together, to draw each lot with its texture (in order within each).
    const runs: { tex: number; from: number; count: number }[] = [];
    const nTex = sm.textures.length;
    if (!nTex) {
      for (let k = 0; k < nTri; k++) put(sm.tris, k, k, sm.colors, null, 1);
      if (nTri) runs.push({ tex: -1, from: 0, count: nTri });
    } else {
      const counts = new Int32Array(nTex + 1);
      for (let k = 0; k < nTri; k++) counts[sm.triTex[k] + 1]++;
      const starts = new Int32Array(nTex + 1);
      for (let t = 1; t <= nTex; t++) starts[t] = starts[t - 1] + counts[t - 1];
      for (let t = 0; t <= nTex; t++) if (counts[t]) runs.push({ tex: t - 1, from: starts[t], count: counts[t] });
      const next = starts.slice();
      for (let k = 0; k < nTri; k++) {
        const tex = sm.triTex[k];
        put(sm.tris, k, next[tex + 1]++, sm.colors, tex >= 0 ? sm.uvs : null, sm.tones[k]);
      }
    }
    if (sm.ink) {
      for (let k = 0; k < nInk; k++) put(sm.ink, k, nTri + k, sm.inkColors, null, 1);
      runs.push({ tex: -1, from: nTri, count: nInk });
    }
    const where = sm.bounds ? rectIntersect(area, sm.bounds) : null;
    if (!where) return true;
    const corners = [
      [where.x, where.y],
      [where.x + where.w, where.y],
      [where.x, where.y + where.h],
      [where.x + where.w, where.y + where.h],
    ].map(([x, y]) => ({ x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f }));
    const x0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.x))));
    const y0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.y))));
    const x1 = Math.min(target.canvas.width, Math.ceil(Math.max(...corners.map((p) => p.x))));
    const y1 = Math.min(target.canvas.height, Math.ceil(Math.max(...corners.map((p) => p.y))));
    if (x1 <= x0 || y1 <= y0) return true;
    const cw = Math.min(CHUNK, x1 - x0);
    const ch = Math.min(CHUNK, y1 - y0);
    if (this.canvas.width < cw || this.canvas.height < ch) {
      this.canvas.width = Math.max(this.canvas.width, cw);
      this.canvas.height = Math.max(this.canvas.height, ch);
    }
    const H = this.canvas.height;
    const p = this.mesh;
    // A little room either side, so the nearest and furthest corners aren't cut by the depth range.
    const span = Math.max(1e-6, sm.far - sm.near);
    // The paint's textures, up to date, before drawing.
    gl.activeTexture(gl.TEXTURE0);
    const texs = sm.textures.map((s) => this.modelTexture(gl, s));
    gl.useProgram(p.prog);
    gl.uniform2f(p.loc.uDepth, sm.near - span * 0.01 - 1e-3, sm.far + span * 0.01 + 1e-3);
    gl.uniform1i(p.loc.uTex, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.meshBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 40, 0);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 40, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 40, 28);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    for (let cy = y0; cy < y1; cy += CHUNK) {
      for (let cx = x0; cx < x1; cx += CHUNK) {
        const w = Math.min(CHUNK, x1 - cx);
        const hh = Math.min(CHUNK, y1 - cy);
        gl.viewport(0, H - hh, w, hh);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(0, H - hh, w, hh);
        gl.clearColor(0, 0, 0, 0);
        gl.clearDepth(1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.uniform4f(p.loc.uView, cx, cy, w, hh);
        for (const run of runs) {
          const tex = run.tex >= 0 ? texs[run.tex] : null;
          gl.uniform1f(p.loc.uPaint, tex ? 1 : 0);
          if (tex) gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.drawArrays(gl.TRIANGLES, run.from * 3, run.count * 3);
        }
        gl.disable(gl.SCISSOR_TEST);
        target.save();
        target.setTransform(1, 0, 0, 1, 0, 0);
        target.drawImage(this.canvas, 0, 0, w, hh, cx, cy, w, hh);
        target.restore();
      }
    }
    gl.disable(gl.DEPTH_TEST);
    gl.disableVertexAttribArray(1);
    gl.disableVertexAttribArray(2);
    return true;
  }

  /** The tip as a texture (with its smaller copies), made once. */
  private tipTexture(gl: WebGL2RenderingContext, tip: GpuTip): WebGLTexture | null {
    const hit = this.tips.get(tip);
    if (hit) return hit;
    const tex = gl.createTexture();
    if (!tex) return null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const levels = Math.floor(Math.log2(Math.max(tip.w, tip.h))) + 1;
    gl.texStorage2D(gl.TEXTURE_2D, levels, gl.R8, tip.w, tip.h);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, tip.w, tip.h, gl.RED, gl.UNSIGNED_BYTE, tip.data);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    if (this.tips.size > 32) {
      const [old, t] = this.tips.entries().next().value!;
      gl.deleteTexture(t);
      this.tips.delete(old);
    }
    this.tips.set(tip, tex);
    return tex;
  }

  /**
   * Draw puffs (oldest first, each over the ones before) stamped with `tip` into the target
   * inside `area` (document pixels), as one picture laid over it (with the target's own
   * transform, clip and alpha). False when the GPU can't: nothing was drawn.
   */
  drawPuffs(target: Ctx2D, puffs: readonly GpuPuff[], tip: GpuTip, area: Rect): boolean {
    if (!puffs.length) return true;
    const gl = this.init();
    if (!gl || !this.canvas || !this.puff || gl.isContextLost()) return false;
    const m = target.getTransform();
    // Where they reach, in device pixels.
    let lx = Infinity;
    let ly = Infinity;
    let hx = -Infinity;
    let hy = -Infinity;
    for (const q of puffs) {
      const ex = Math.abs(q.ax) + Math.abs(q.bx);
      const ey = Math.abs(q.ay) + Math.abs(q.by);
      lx = Math.min(lx, q.x - ex);
      ly = Math.min(ly, q.y - ey);
      hx = Math.max(hx, q.x + ex);
      hy = Math.max(hy, q.y + ey);
    }
    const ax0 = Math.max(lx, area.x);
    const ay0 = Math.max(ly, area.y);
    const ax1 = Math.min(hx, area.x + area.w);
    const ay1 = Math.min(hy, area.y + area.h);
    if (ax1 <= ax0 || ay1 <= ay0) return true;
    const corners = [
      [ax0, ay0],
      [ax1, ay0],
      [ax0, ay1],
      [ax1, ay1],
    ].map(([x, y]) => ({ x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f }));
    const x0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.x))));
    const y0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.y))));
    const x1 = Math.min(target.canvas.width, Math.ceil(Math.max(...corners.map((p) => p.x))));
    const y1 = Math.min(target.canvas.height, Math.ceil(Math.max(...corners.map((p) => p.y))));
    if (x1 <= x0 || y1 <= y0) return true;
    const tex = this.tipTexture(gl, tip);
    if (!tex) return false;
    const data = new Float32Array(puffs.length * 10);
    puffs.forEach((q, i) => {
      const a = Math.min(1, Math.max(0, q.alpha));
      data.set([q.x, q.y, q.ax, q.ay, q.bx, q.by, (q.color.r / 255) * a, (q.color.g / 255) * a, (q.color.b / 255) * a, a], i * 10);
    });
    const p = this.puff;
    if (!this.puffVao) {
      this.puffVao = gl.createVertexArray();
      gl.bindVertexArray(this.puffVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.puffCorners);
      gl.enableVertexAttribArray(p.attrs.q);
      gl.vertexAttribPointer(p.attrs.q, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.puffBuffer);
      for (const [loc, size, offset] of [
        [p.attrs.mid, 4, 0],
        [p.attrs.across, 2, 16],
        [p.attrs.color, 4, 24],
      ] as const) {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 40, offset);
        gl.vertexAttribDivisor(loc, 1);
      }
      gl.bindVertexArray(null);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.puffBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
    const cw = Math.min(CHUNK, x1 - x0);
    const ch = Math.min(CHUNK, y1 - y0);
    if (this.canvas.width < cw || this.canvas.height < ch) {
      this.canvas.width = Math.max(this.canvas.width, cw);
      this.canvas.height = Math.max(this.canvas.height, ch);
    }
    const H = this.canvas.height;
    for (let cy = y0; cy < y1; cy += CHUNK) {
      for (let cx = x0; cx < x1; cx += CHUNK) {
        const w = Math.min(CHUNK, x1 - cx);
        const hh = Math.min(CHUNK, y1 - cy);
        gl.viewport(0, H - hh, w, hh);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(0, H - hh, w, hh);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(p.prog);
        gl.uniformMatrix3fv(p.loc.uM, false, new Float32Array([m.a, m.b, 0, m.c, m.d, 0, m.e, m.f, 1]));
        gl.uniform4f(p.loc.uView, cx, cy, w, hh);
        gl.uniform1i(p.loc.uTip, 0);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.bindVertexArray(this.puffVao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, puffs.length);
        gl.bindVertexArray(null);
        gl.disable(gl.SCISSOR_TEST);
        target.save();
        target.setTransform(1, 0, 0, 1, 0, 0);
        target.drawImage(this.canvas, 0, 0, w, hh, cx, cy, w, hh);
        target.restore();
      }
    }
    return true;
  }

  private drawSheet(gl: WebGL2RenderingContext, h: Homography, view: Rect, src: Surface, shade: number): void {
    const p = this.sheet!;
    gl.useProgram(p.prog);
    gl.uniform1f(p.loc.uShade, shade);
    gl.uniformMatrix3fv(p.loc.uH, false, glMat3(h));
    gl.uniform4f(p.loc.uView, view.x, view.y, view.w, view.h);
    gl.uniform1i(p.loc.uTex, 0);
    gl.uniform2f(p.loc.uSize, src.width, src.height);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, src.width, 0, 0, src.height, src.width, src.height]), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private drawPlane(gl: WebGL2RenderingContext, inv: Homography, view: Rect, src: Surface, tiling: Tiling, shade: number): void {
    const p = this.plane!;
    gl.useProgram(p.prog);
    gl.uniform1f(p.loc.uShade, shade);
    gl.uniformMatrix3fv(p.loc.uInv, false, glMat3(inv));
    // gl_FragCoord counts up from the canvas's bottom and the chunk is its top-left w × h, so a
    // fragment's device y is the chunk's top plus (canvas height − gl_FragCoord.y).
    gl.uniform4f(p.loc.uView, view.x, view.y, view.w, this.canvas!.height);
    gl.uniform1i(p.loc.uTex, 0);
    gl.uniform2f(p.loc.uSize, src.width, src.height);
    gl.uniform2f(p.loc.uScroll, tiling.x ? tiling.scrollX : 0, tiling.y ? tiling.scrollY : 0);
    gl.uniform2f(p.loc.uWrap, tiling.x ? 1 : 0, tiling.y ? 1 : 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.screenQuad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

function invert(m: Homography): Homography | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-300) return null;
  const k = 1 / det;
  // The sign is kept (k may be negative): which side is in front depends on it, as for the CPU.
  return [A * k, -(b * i - c * h) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, -(a * f - c * d) * k, C * k, -(a * h - b * g) * k, (a * e - b * d) * k];
}
