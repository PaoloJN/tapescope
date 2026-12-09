/**
 * WebGL2 layout renderer. Every rectangle of the flattened layout is drawn as
 * one instanced box, extruded to its layer's height. Wire state and selection
 * live in a small texture indexed by net id, so a simulation frame costs one
 * texture upload rather than a geometry rebuild.
 *
 * The camera maths and shading are adapted from the reference viewer
 * (tiny_explorer/web/circuit_viewer.js, Apache-2.0, by Alexander Mordvintsev).
 */
import { CELLS_LAYER, LAYER_STYLES } from './layers';

const VERTEX_SHADER = `#version 300 es
in vec3 a_pos;    // unit-cube corner, 0..1
in ivec4 a_rect;  // x1, y1, x2, y2
in int a_net;
in int a_tree;

uniform mat4 u_view;
uniform float u_layerZ;
uniform float u_thickness;
uniform float u_hidePower;
uniform vec4 u_color;
uniform float u_highlighting;
uniform float u_stateMix;
uniform lowp usampler2D u_netStates;
uniform ivec2 u_netStatesSize;

flat out vec4 v_color;
out vec3 v_pos;
out float v_light;

void main() {
  if (u_hidePower > 0.5 && (a_net == 0 || a_net == 1)) {
    gl_Position = vec4(0.0);
    return;
  }

  vec2 xy = mix(vec2(a_rect.xy), vec2(a_rect.zw), a_pos.xy);
  // A tiny per-instance offset keeps coplanar faces from z-fighting.
  float z = u_layerZ + a_pos.z * u_thickness + float(gl_InstanceID % 64) * 0.1;
  gl_Position = u_view * vec4(xy, z, 1.0);
  v_pos = a_pos;
  v_light = 0.7 + 0.3 * a_pos.z;

  // Live colouring: wires at 1 glow warm, wires at 0 go dark, and a wire that
  // changed since the previous frame flashes. Power, ground and shapes that are
  // not part of any wire stay as a dim backdrop.
  vec3 live = u_color.rgb * 0.16;
  float liveAlpha = 0.55;
  bool selected = false;
  if (a_net >= 0 && u_netStatesSize.x > 0) {
    ivec2 uv = ivec2(a_net % u_netStatesSize.x, a_net / u_netStatesSize.x);
    uint state = texelFetch(u_netStates, uv, 0).r;
    selected = (state & 0x80u) != 0u;
    if (a_net > 1) {
      bool high = (state & 1u) != 0u;
      bool flipped = (state & 0x40u) != 0u;
      if (high) {
        live = mix(u_color.rgb, vec3(1.0, 0.82, 0.35), 0.7);
        liveAlpha = 1.0;
      } else {
        live = mix(u_color.rgb, vec3(0.1, 0.25, 0.45), 0.6) * 0.3;
      }
      if (flipped) {
        live = mix(live, high ? vec3(1.0, 0.97, 0.8) : vec3(0.3, 0.75, 1.0), 0.6);
        liveAlpha = 1.0;
      }
    }
  }

  vec4 color = vec4(mix(u_color.rgb, live, u_stateMix), mix(u_color.a, liveAlpha * u_color.a, u_stateMix));
  if (u_highlighting > 0.5) {
    if (selected) {
      color.rgb = mix(color.rgb, vec3(1.0, 0.36, 0.5), 0.85);
      color.a = 1.0;
    } else {
      // Keep the rest of the chip faintly visible so the wire has context.
      color.rgb *= 0.4;
      color.a *= 0.3;
    }
  }
  v_color = color;
}`;

const FRAGMENT_SHADER = `#version 300 es
precision mediump float;
uniform float u_alpha;
uniform float u_outlines;
flat in vec4 v_color;
in vec3 v_pos;
in float v_light;
out vec4 fragColor;

void main() {
  vec4 color = v_color;
  color.rgb *= v_light;
  if (u_outlines > 0.5) {
    vec3 d = min(fwidth(v_pos), 0.1);
    vec3 f = step(d, min(v_pos, 1.0 - v_pos));
    color = mix(vec4(1.0), color, f.x * f.y * f.z);
  }
  fragColor = vec4(color.rgb, color.a * u_alpha);
}`;

const STATE_TEXTURE_WIDTH = 2048;
const BACKGROUND = [16 / 255, 16 / 255, 16 / 255] as const;

interface LayerBuffer {
  buffer: WebGLBuffer;
  count: number;
}

export interface ViewOptions {
  /** 0 = flat layer colours, 1 = colour every wire by its logic level. */
  stateMix: number;
  showPower: boolean;
  outlines: boolean;
  alpha: number;
  /** Vertical spread between layers; 1 = true-to-stack. */
  explode: number;
}

export interface Hit {
  net: number;
  layer: number;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export class LayoutRenderer {
  readonly options: ViewOptions = {
    stateMix: 0,
    showPower: true,
    outlines: false,
    alpha: 0.85,
    explode: 1,
  };

  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private attribs = { pos: 0, rect: 0, net: 0, tree: 0 };
  private cube: WebGLBuffer;
  private cubeIndices: WebGLBuffer;

  /** Called with the wire under the pointer as it moves (null when over nothing). */
  onHover: ((hit: Hit | null, clientX: number, clientY: number) => void) | null = null;
  /** Called when the layout is clicked without dragging. */
  onPick: ((hit: Hit | null) => void) | null = null;

  /** Outlines of the highlighted cells, drawn over everything else. */
  private cellOverlay: LayerBuffer | null = null;
  private rects: Int32Array | null = null;
  private layerOffsets: Uint32Array | null = null;
  private viewMatrix = new Float32Array(16);
  private hoverFrame = 0;
  private layers = new Map<number, LayerBuffer>();
  private visible = new Set<number>();
  private bounds: Bounds = { minX: 0, minY: 0, maxX: 1, maxY: 1 };
  private loaded = false;

  private netStates: Uint8Array | null = null;
  private netStatesSize: [number, number] = [0, 0];
  private netStateTexture: WebGLTexture | null = null;
  private lastWireData: Uint8Array | null = null;
  private selectedCount = 0;

  private camera = { centerX: 0, centerY: 0, log2zoom: 0, pan: 0, tilt: 0, baseScale: 0.01 };
  private frame = 0;
  private drag: { button: number; x: number; y: number; shift: boolean; moved: number } | null = null;
  private resizeObserver: ResizeObserver;
  private cleanup: (() => void)[] = [];

  /** Pass `interactive: false` for a display-only canvas that ignores the pointer. */
  /** CSS pixels kept clear on each side (x) and top/bottom (y) when fitting the chip. */
  private padding = { x: 0, y: 0 };

  constructor(
    private canvas: HTMLCanvasElement,
    { interactive = true, padding = { x: 0, y: 0 } }: { interactive?: boolean; padding?: { x: number; y: number } } = {},
  ) {
    this.padding = padding;
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: true });
    if (!gl) throw new Error('WebGL2 is not available in this browser');
    this.gl = gl;

    this.program = this.link(VERTEX_SHADER, FRAGMENT_SHADER);
    gl.useProgram(this.program);
    for (const name of [
      'u_view', 'u_layerZ', 'u_thickness', 'u_hidePower', 'u_color', 'u_highlighting',
      'u_stateMix', 'u_netStates', 'u_netStatesSize', 'u_alpha', 'u_outlines',
    ]) {
      this.uniforms[name] = gl.getUniformLocation(this.program, name);
    }
    this.attribs = {
      pos: gl.getAttribLocation(this.program, 'a_pos'),
      rect: gl.getAttribLocation(this.program, 'a_rect'),
      net: gl.getAttribLocation(this.program, 'a_net'),
      tree: gl.getAttribLocation(this.program, 'a_tree'),
    };

    this.cube = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cube);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1]),
      gl.STATIC_DRAW,
    );
    this.cubeIndices = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.cubeIndices);
    gl.bufferData(
      gl.ELEMENT_ARRAY_BUFFER,
      new Uint16Array([
        4, 5, 6, 4, 6, 7, 0, 2, 1, 0, 3, 2, 0, 1, 5, 0, 5, 4,
        2, 3, 7, 2, 7, 6, 1, 2, 6, 1, 6, 5, 3, 0, 4, 3, 4, 7,
      ]),
      gl.STATIC_DRAW,
    );

    if (interactive) this.bindInput();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
  }

  // ── Data ──────────────────────────────────────────────────────────────────

  /** Upload a design's rectangles. Returns the number of rects per layer id. */
  setGeometry(rects: Int32Array, layerOffsets: Uint32Array, wireCount: number): Map<number, number> {
    const gl = this.gl;
    this.layers.forEach((layer) => gl.deleteBuffer(layer.buffer));
    this.layers.clear();
    this.rects = rects;
    this.layerOffsets = layerOffsets;
    this.setCellHighlight(null);

    const bounds: Bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    const counts = new Map<number, number>();
    let maxNet = wireCount - 1;

    for (let layer = 0; layer < layerOffsets.length - 1; layer++) {
      const start = layerOffsets[layer] * 6;
      const end = layerOffsets[layer + 1] * 6;
      if (start === end) continue;
      const data = rects.subarray(start, end);
      const buffer = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      this.layers.set(layer, { buffer, count: data.length / 6 });
      counts.set(layer, data.length / 6);

      for (let i = 0; i < data.length; i += 6) {
        if (data[i] < bounds.minX) bounds.minX = data[i];
        if (data[i + 1] < bounds.minY) bounds.minY = data[i + 1];
        if (data[i + 2] > bounds.maxX) bounds.maxX = data[i + 2];
        if (data[i + 3] > bounds.maxY) bounds.maxY = data[i + 3];
        if (data[i + 4] > maxNet) maxNet = data[i + 4];
      }
    }

    this.bounds = Number.isFinite(bounds.minX) ? bounds : { minX: 0, minY: 0, maxX: 1, maxY: 1 };
    this.setupNetStates(maxNet);
    this.lastWireData = null;
    this.selectedCount = 0;
    this.loaded = true;
    this.resetView();
    return counts;
  }

  setVisibleLayers(layers: Iterable<number>) {
    this.visible = new Set(layers);
    this.requestFrame();
  }

  /** Apply a simulation frame. Wires whose value changed since the last frame are flagged. */
  setWireData(wireData: Uint8Array) {
    const states = this.netStates;
    if (!states) return;
    const last = this.lastWireData;
    const n = Math.min(wireData.length, states.length);
    for (let i = 0; i < n; i++) {
      const value = wireData[i] & 1;
      const flipped = last && i < last.length && (last[i] & 1) !== value ? 0x40 : 0;
      states[i] = value | flipped | (states[i] & 0x80);
    }
    this.lastWireData = wireData;
    this.uploadNetStates();
  }

  /** Highlight these nets and dim everything else; an empty list clears it. */
  setSelectedNets(nets: readonly number[]) {
    const states = this.netStates;
    if (!states) return;
    for (let i = 0; i < states.length; i++) states[i] &= ~0x80;
    this.selectedCount = 0;
    for (const net of nets) {
      if (net >= 0 && net < states.length) {
        states[net] |= 0x80;
        this.selectedCount++;
      }
    }
    this.uploadNetStates();
  }

  setOptions(options: Partial<ViewOptions>) {
    Object.assign(this.options, options);
    this.requestFrame();
  }

  // ── Camera ────────────────────────────────────────────────────────────────

  resetView() {
    const { minX, minY, maxX, maxY } = this.bounds;
    Object.assign(this.camera, {
      centerX: (minX + maxX) / 2,
      centerY: (minY + maxY) / 2,
      log2zoom: -0.2,
      pan: 0,
      tilt: 0,
    });
    this.updateBaseScale();
    this.requestFrame();
  }

  /** Tilt the camera to show the layer stack in 3D, or back to top-down. */
  setTilted(tilted: boolean) {
    this.camera.tilt = tilted ? -0.9 : 0;
    this.camera.pan = tilted ? 0.5 : 0;
    this.requestFrame();
  }

  /** Frame one wire: centre on it and zoom until it fills a good part of the view. */
  focusNet(net: number) {
    const rects = this.rects;
    if (!rects) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < rects.length; i += 6) {
      if (rects[i + 4] !== net) continue;
      if (rects[i] < minX) minX = rects[i];
      if (rects[i + 1] < minY) minY = rects[i + 1];
      if (rects[i + 2] > maxX) maxX = rects[i + 2];
      if (rects[i + 3] > maxY) maxY = rects[i + 3];
    }
    if (!Number.isFinite(minX)) return;
    const camera = this.camera;
    camera.centerX = (minX + maxX) / 2;
    camera.centerY = (minY + maxY) / 2;
    const aspect = this.canvas.width / Math.max(this.canvas.height, 1);
    // Visible half-extent is 1 / (2 * 2^zoom * baseScale) vertically; leave a margin.
    const needed = Math.max((maxY - minY) / 2, (maxX - minX) / 2 / aspect, 1) * 2.5;
    camera.log2zoom = Math.max(-3, Math.min(9, Math.log2(1 / (2 * camera.baseScale * needed))));
    this.requestFrame();
  }

  /** The topmost visible wire shape under a point on screen, if any. */
  pick(clientX: number, clientY: number): Hit | null {
    const rects = this.rects;
    const offsets = this.layerOffsets;
    if (!rects || !offsets) return null;
    const bounds = this.canvas.getBoundingClientRect();
    const nx = ((clientX - bounds.left) / bounds.width) * 2 - 1;
    const ny = 1 - ((clientY - bounds.top) / bounds.height) * 2;
    const m = this.viewMatrix;

    const order = [...this.layers.keys()]
      .filter((id) => this.visible.has(id) && id !== CELLS_LAYER)
      .sort((a, b) => (LAYER_STYLES[b]?.z ?? 0) - (LAYER_STYLES[a]?.z ?? 0));
    let fallback: Hit | null = null;
    for (const layer of order) {
      const style = LAYER_STYLES[layer];
      const z = (style?.z ?? 0) * this.options.explode + (style?.h ?? 0);
      // Where the ray through the pointer meets this layer's top face: the clip
      // coordinates are linear in x and y, so it is a 2x2 system.
      const a = m[0] - nx * m[3], b = m[4] - nx * m[7], e = -((m[8] - nx * m[11]) * z + m[12] - nx * m[15]);
      const c = m[1] - ny * m[3], d = m[5] - ny * m[7], f = -((m[9] - ny * m[11]) * z + m[13] - ny * m[15]);
      const det = a * d - b * c;
      if (Math.abs(det) < 1e-12) continue;
      const x = (e * d - b * f) / det;
      const y = (a * f - e * c) / det;
      const end = offsets[layer + 1] * 6;
      for (let i = offsets[layer] * 6; i < end; i += 6) {
        if (x < rects[i] || x > rects[i + 2] || y < rects[i + 1] || y > rects[i + 3]) continue;
        const net = rects[i + 4];
        if (net < 0) continue;
        if (net > 1) return { net, layer };
        // Power and ground cover everything; only report them if nothing else is there.
        if (this.options.showPower) fallback ??= { net, layer };
      }
    }
    return fallback;
  }

  /**
   * Light up some boxes of the cell-outline layer (indices into that layer's
   * rects), or pass null to clear.
   */
  setCellHighlight(indices: ArrayLike<number> | null) {
    const gl = this.gl;
    if (this.cellOverlay) gl.deleteBuffer(this.cellOverlay.buffer);
    this.cellOverlay = null;
    const rects = this.rects;
    const offsets = this.layerOffsets;
    if (indices && indices.length > 0 && rects && offsets && offsets.length > CELLS_LAYER + 1) {
      const base = offsets[CELLS_LAYER] * 6;
      const data = new Int32Array(indices.length * 6);
      for (let i = 0; i < indices.length; i++) {
        const src = base + indices[i] * 6;
        data.set(rects.subarray(src, src + 4), i * 6);
        data[i * 6 + 4] = -1; // not a wire: no state colouring
        data[i * 6 + 5] = -1;
      }
      const buffer = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      this.cellOverlay = { buffer, count: indices.length };
    }
    this.requestFrame();
  }

  /** The camera as five numbers, for putting in a link. */
  getCamera(): number[] {
    const { centerX, centerY, log2zoom, pan, tilt } = this.camera;
    return [Math.round(centerX), Math.round(centerY), +log2zoom.toFixed(3), +pan.toFixed(3), +tilt.toFixed(3)];
  }

  setCamera(values: number[]) {
    if (values.length !== 5 || values.some((v) => !Number.isFinite(v))) return;
    const [centerX, centerY, log2zoom, pan, tilt] = values;
    Object.assign(this.camera, {
      centerX,
      centerY,
      log2zoom: Math.max(-3, Math.min(12, log2zoom)),
      pan,
      tilt: Math.max(-1.45, Math.min(0, tilt)),
    });
    this.requestFrame();
  }

  /** Turn the camera around the chip by `radians`. */
  orbit(radians: number) {
    this.camera.pan += radians;
    this.requestFrame();
  }

  zoomBy(factor: number) {
    this.camera.log2zoom += Math.log2(factor);
    this.requestFrame();
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    cancelAnimationFrame(this.hoverFrame);
    this.resizeObserver.disconnect();
    this.cleanup.forEach((fn) => fn());
    const gl = this.gl;
    this.layers.forEach((layer) => gl.deleteBuffer(layer.buffer));
    if (this.cellOverlay) gl.deleteBuffer(this.cellOverlay.buffer);
    gl.deleteBuffer(this.cube);
    gl.deleteBuffer(this.cubeIndices);
    gl.deleteTexture(this.netStateTexture);
    gl.deleteProgram(this.program);
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private link(vertexSource: string, fragmentSource: string): WebGLProgram {
    const gl = this.gl;
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(`Shader compile failed: ${gl.getShaderInfoLog(shader)}`);
      }
      return shader;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl.VERTEX_SHADER, vertexSource));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragmentSource));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`Shader link failed: ${gl.getProgramInfoLog(program)}`);
    }
    return program;
  }

  private setupNetStates(maxNet: number) {
    const gl = this.gl;
    gl.deleteTexture(this.netStateTexture);
    this.netStateTexture = null;
    if (maxNet < 0) {
      this.netStates = null;
      this.netStatesSize = [0, 0];
      return;
    }
    const height = Math.ceil((maxNet + 1) / STATE_TEXTURE_WIDTH);
    this.netStatesSize = [STATE_TEXTURE_WIDTH, height];
    this.netStates = new Uint8Array(STATE_TEXTURE_WIDTH * height);
    this.netStateTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.netStateTexture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(
      gl.TEXTURE_2D, 0, gl.R8UI, STATE_TEXTURE_WIDTH, height, 0,
      gl.RED_INTEGER, gl.UNSIGNED_BYTE, this.netStates,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  }

  private uploadNetStates() {
    if (!this.netStateTexture || !this.netStates) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.netStateTexture);
    gl.texSubImage2D(
      gl.TEXTURE_2D, 0, 0, 0, this.netStatesSize[0], this.netStatesSize[1],
      gl.RED_INTEGER, gl.UNSIGNED_BYTE, this.netStates,
    );
    this.requestFrame();
  }

  private resize() {
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const height = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.gl.viewport(0, 0, width, height);
    this.updateBaseScale();
    // Draw synchronously: resizing clears the canvas, and waiting a frame flickers.
    this.render();
  }

  private updateBaseScale() {
    const width = Math.max(1, this.bounds.maxX - this.bounds.minX);
    const height = Math.max(1, this.bounds.maxY - this.bounds.minY);
    const aspect = this.canvas.width / Math.max(this.canvas.height, 1);
    // At zoom 0 the whole layout just fits the unpadded area, whichever dimension
    // is tighter. Padding is dropped on small canvases where it would leave nothing.
    const cssWidth = Math.max(this.canvas.clientWidth, 1);
    const cssHeight = Math.max(this.canvas.clientHeight, 1);
    const fx = cssWidth > this.padding.x * 4 ? 1 - (2 * this.padding.x) / cssWidth : 1;
    const fy = cssHeight > this.padding.y * 4 ? 1 - (2 * this.padding.y) / cssHeight : 1;
    this.camera.baseScale = Math.min((aspect * fx) / width, fy / height);
  }

  private move(dx: number, dy: number, rotate: boolean) {
    const camera = this.camera;
    if (rotate) {
      camera.pan -= dx * 2;
      camera.tilt = Math.max(-1.45, Math.min(0, camera.tilt - dy * 2));
      return;
    }
    const speed = Math.pow(2, -camera.log2zoom) / camera.baseScale;
    const s = Math.sin(-camera.pan);
    const c = Math.cos(camera.pan);
    camera.centerX += (c * dx + s * dy) * speed;
    camera.centerY += (s * dx - c * dy) * speed;
  }

  private bindInput() {
    const canvas = this.canvas;
    const listen = <K extends keyof HTMLElementEventMap>(
      target: HTMLElement | Window,
      type: K,
      handler: (event: HTMLElementEventMap[K]) => void,
      options?: AddEventListenerOptions,
    ) => {
      target.addEventListener(type, handler as EventListener, options);
      this.cleanup.push(() => target.removeEventListener(type, handler as EventListener, options));
    };

    listen(canvas, 'contextmenu', (e) => e.preventDefault());
    listen(canvas, 'pointerdown', (e) => {
      this.drag = { button: e.button, x: e.clientX, y: e.clientY, shift: e.shiftKey, moved: 0 };
      canvas.setPointerCapture(e.pointerId);
      this.onHover?.(null, e.clientX, e.clientY);
    });
    listen(canvas, 'pointerup', (e) => {
      const drag = this.drag;
      this.drag = null;
      canvas.releasePointerCapture(e.pointerId);
      // A press that barely moved is a click on whatever is under it.
      if (drag && drag.button === 0 && drag.moved < 4) this.onPick?.(this.pick(e.clientX, e.clientY));
    });
    listen(canvas, 'pointercancel', () => {
      this.drag = null;
    });
    listen(canvas, 'pointerleave', (e) => this.onHover?.(null, e.clientX, e.clientY));
    listen(canvas, 'pointermove', (e) => {
      const drag = this.drag;
      if (!drag) {
        if (!this.onHover || this.hoverFrame) return;
        const { clientX, clientY } = e;
        this.hoverFrame = requestAnimationFrame(() => {
          this.hoverFrame = 0;
          if (!this.drag) this.onHover?.(this.pick(clientX, clientY), clientX, clientY);
        });
        return;
      }
      // Scale by canvas height so a drag moves the layout with the pointer.
      const unit = 1 / Math.max(canvas.clientHeight, 1);
      const dx = (e.clientX - drag.x) * unit;
      const dy = (e.clientY - drag.y) * unit;
      drag.moved += Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y);
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (drag.moved < 4) return;
      if (drag.button === 1) this.camera.log2zoom -= dy * 5;
      else this.move(-dx, -dy, drag.button === 2 || e.shiftKey);
      this.requestFrame();
    });
    listen(
      canvas,
      'wheel',
      (e) => {
        e.preventDefault();
        const dx = e.deltaX * 0.001;
        const dy = e.deltaY * 0.001;
        if (e.shiftKey) this.move(dx, dy, true);
        else if (e.metaKey) this.move(dx, dy, false);
        else this.zoomAt(e, -dy * (e.ctrlKey ? 10 : 1.5));
        this.requestFrame();
      },
      { passive: false },
    );
  }

  /** Zoom while keeping the layout point under the cursor fixed (top-down view only). */
  private zoomAt(e: WheelEvent, deltaLog2: number) {
    const camera = this.camera;
    if (camera.tilt !== 0) {
      camera.log2zoom += deltaLog2;
      return;
    }
    const rect = this.canvas.getBoundingClientRect();
    const aspect = rect.width / Math.max(rect.height, 1);
    // Cursor in clip space, then back to layout units at the old and new zoom.
    const nx = (((e.clientX - rect.left) / rect.width) * 2 - 1) * aspect;
    const ny = 1 - ((e.clientY - rect.top) / rect.height) * 2;
    const c = Math.cos(camera.pan);
    const s = Math.sin(camera.pan);
    const wx = c * nx + s * ny;
    const wy = -s * nx + c * ny;
    const before = 2 * Math.pow(2, camera.log2zoom) * camera.baseScale;
    camera.log2zoom = Math.max(-3, Math.min(12, camera.log2zoom + deltaLog2));
    const after = 2 * Math.pow(2, camera.log2zoom) * camera.baseScale;
    camera.centerX += wx * (1 / before - 1 / after);
    camera.centerY += wy * (1 / before - 1 / after);
  }

  private requestFrame() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.render();
    });
  }

  private render() {
    const gl = this.gl;
    gl.clearColor(BACKGROUND[0], BACKGROUND[1], BACKGROUND[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!this.loaded) return;

    const { centerX: cx, centerY: cy, pan, tilt, log2zoom, baseScale } = this.camera;
    const cp = Math.cos(pan), sp = Math.sin(pan);
    const ct = Math.cos(tilt), st = Math.sin(tilt);
    const s = 2 * Math.pow(2, log2zoom) * baseScale;
    const perspective = 0.5;
    const aspect = this.canvas.width / Math.max(this.canvas.height, 1);

    const m00 = s * cp, m01 = -s * sp, m02 = 0, m03 = s * (-cx * cp + cy * sp);
    const m10 = ct * s * sp, m11 = ct * s * cp, m12 = -st * s, m13 = ct * s * (-cx * sp - cy * cp);
    const m20 = st * s * sp, m21 = st * s * cp, m22 = ct * s, m23 = st * s * (-cx * sp - cy * cp);

    gl.useProgram(this.program);
    this.viewMatrix.set([
      m00 / aspect, m10, -0.01 * m20, -perspective * m20,
      m01 / aspect, m11, -0.01 * m21, -perspective * m21,
      m02 / aspect, m12, -0.01 * m22, -perspective * m22,
      m03 / aspect, m13, -0.01 * m23, -perspective * m23 + 1,
    ]);
    gl.uniformMatrix4fv(this.uniforms.u_view, false, this.viewMatrix);
    gl.uniform1f(this.uniforms.u_highlighting, this.selectedCount > 0 ? 1 : 0);
    gl.uniform1f(this.uniforms.u_alpha, this.options.alpha);
    gl.uniform1f(this.uniforms.u_stateMix, this.options.stateMix);
    gl.uniform1f(this.uniforms.u_outlines, this.options.outlines ? 1 : 0);
    gl.uniform2i(this.uniforms.u_netStatesSize, this.netStatesSize[0], this.netStatesSize[1]);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.netStateTexture);
    gl.uniform1i(this.uniforms.u_netStates, 0);

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.cube);
    gl.enableVertexAttribArray(this.attribs.pos);
    gl.vertexAttribPointer(this.attribs.pos, 3, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(this.attribs.pos, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.cubeIndices);

    // Blending needs back-to-front order: bottom layer first.
    const order = [...this.layers.keys()]
      .filter((id) => this.visible.has(id))
      .sort((a, b) => (LAYER_STYLES[a]?.z ?? 0) - (LAYER_STYLES[b]?.z ?? 0));

    const stride = 6 * 4;
    for (const id of order) {
      const layer = this.layers.get(id)!;
      const style = LAYER_STYLES[id];
      const color = style?.color ?? [0.5, 0.5, 0.5, 1];
      const hidePower = !this.options.showPower && !style?.keepWhenPowerHidden;
      gl.uniform1f(this.uniforms.u_hidePower, hidePower ? 1 : 0);
      gl.uniform1f(this.uniforms.u_layerZ, (style?.z ?? 0) * this.options.explode);
      gl.uniform1f(this.uniforms.u_thickness, style?.h ?? 0);
      gl.uniform4f(this.uniforms.u_color, color[0], color[1], color[2], id === CELLS_LAYER ? 0.35 : color[3]);

      gl.bindBuffer(gl.ARRAY_BUFFER, layer.buffer);
      gl.enableVertexAttribArray(this.attribs.rect);
      gl.vertexAttribIPointer(this.attribs.rect, 4, gl.INT, stride, 0);
      gl.vertexAttribDivisor(this.attribs.rect, 1);
      gl.enableVertexAttribArray(this.attribs.net);
      gl.vertexAttribIPointer(this.attribs.net, 1, gl.INT, stride, 16);
      gl.vertexAttribDivisor(this.attribs.net, 1);
      if (this.attribs.tree !== -1) {
        gl.enableVertexAttribArray(this.attribs.tree);
        gl.vertexAttribIPointer(this.attribs.tree, 1, gl.INT, stride, 20);
        gl.vertexAttribDivisor(this.attribs.tree, 1);
      }
      gl.drawElementsInstanced(gl.TRIANGLES, 36, gl.UNSIGNED_SHORT, 0, layer.count);
    }

    const overlay = this.cellOverlay;
    if (overlay) {
      const style = LAYER_STYLES[CELLS_LAYER];
      // Drawn last and without depth testing so the boxes show through the metal.
      gl.disable(gl.DEPTH_TEST);
      gl.uniform1f(this.uniforms.u_hidePower, 0);
      gl.uniform1f(this.uniforms.u_highlighting, 0);
      gl.uniform1f(this.uniforms.u_stateMix, 0);
      gl.uniform1f(this.uniforms.u_outlines, 1);
      gl.uniform1f(this.uniforms.u_layerZ, (style?.z ?? 0) * this.options.explode);
      gl.uniform1f(this.uniforms.u_thickness, style?.h ?? 0);
      gl.uniform4f(this.uniforms.u_color, 1.0, 0.36, 0.5, 0.55);
      gl.bindBuffer(gl.ARRAY_BUFFER, overlay.buffer);
      gl.vertexAttribIPointer(this.attribs.rect, 4, gl.INT, stride, 0);
      gl.vertexAttribIPointer(this.attribs.net, 1, gl.INT, stride, 16);
      if (this.attribs.tree !== -1) gl.vertexAttribIPointer(this.attribs.tree, 1, gl.INT, stride, 20);
      gl.drawElementsInstanced(gl.TRIANGLES, 36, gl.UNSIGNED_SHORT, 0, overlay.count);
    }
  }
}
