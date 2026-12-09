/**
 * Engine worker: hosts the Tiny Tapeout Explorer WASM engine (layout parsing,
 * circuit extraction, switch-level simulation) and speaks the typed protocol in
 * ./protocol.ts. The simulation pacing follows the reference worker
 * (tiny_explorer/web/gds_worker.js, Apache-2.0, by Alexander Mordvintsev).
 */
import { WASI, File, PreopenDirectory, OpenFile, ConsoleStdout } from '@bjorn3/browser_wasi_shim';
import type {
  CellType,
  Connections,
  EventMessage,
  Trace,
  LabeledWire,
  LoadedDesign,
  RequestMap,
  RequestMessage,
  ResponseMessage,
  SimState,
  VgaFrame,
} from './protocol';

interface EngineExports {
  memory: WebAssembly.Memory;
  _initialize?: () => void;
  wasm_malloc(size: number): number;
  wasm_free(ptr: number): void;
  wasm_arena_init(mode: number): void;
  wasm_load_file(path: number, pdk: number): number;
  wasm_process(): number;
  wasm_flatRects_ptr(): number;
  wasm_flatRects_size(): number;
  wasm_flatLayerOffsets_ptr(): number;
  wasm_flatLayerOffsets_size(): number;
  wasm_wireData_ptr(): number;
  wasm_wireData_size(): number;
  wasm_fets_ptr(): number;
  wasm_fets_size(): number;
  wasm_cell_count(): number;
  wasm_cell_name(index: number): number;
  wasm_layer_instances_ptr(layer: number): number;
  wasm_layer_instances_size(layer: number): number;
  wasm_labeledCount(): number;
  wasm_circuit_get_labeled_id(index: number): number;
  wasm_circuit_get_labeled_name(index: number): number;
  wasm_circuit_get_layer_name(index: number): number;
  wasm_circuit_set_input(wire: number, value: number): void;
  wasm_circuit_run_wave(): number;
  wasm_circuit_is_settled(): number;
  wasm_vga_tick(n: number): void;
  wasm_vga_buffer_ptr(): number;
  wasm_vga_buffer_size(): number;
  wasm_vga_stride(): number;
  wasm_vga_width(): number;
  wasm_vga_height(): number;
  wasm_vga_ray_x(): number;
  wasm_vga_ray_y(): number;
}

interface WorkerScope {
  onmessage: ((e: MessageEvent<RequestMessage>) => void) | null;
  postMessage(message: ResponseMessage | EventMessage, transfer?: Transferable[]): void;
}
const scope = self as unknown as WorkerScope;

const emit = (message: EventMessage, transfer: Transferable[] = []) =>
  scope.postMessage(message, transfer);
const progress = (message: string) => emit({ kind: 'progress', message });

let engine: EngineExports | null = null;
let wasmModule: Promise<WebAssembly.Module> | null = null;
let clockWire = -1;
let hasVga = false;
/** Bumped on every load so a superseded load or sim loop can tell it is stale. */
let generation = 0;

// ── WASM helpers ────────────────────────────────────────────────────────────

function requireEngine(): EngineExports {
  if (!engine) throw new Error('No design is loaded');
  return engine;
}

function allocString(e: EngineExports, text: string): number {
  const bytes = new TextEncoder().encode(text);
  const ptr = e.wasm_malloc(bytes.length + 1);
  const view = new Uint8Array(e.memory.buffer, ptr, bytes.length + 1);
  view.set(bytes);
  view[bytes.length] = 0;
  return ptr;
}

function readString(e: EngineExports, ptr: number): string {
  if (!ptr) return '';
  const memory = new Uint8Array(e.memory.buffer);
  let end = ptr;
  while (memory[end]) end++;
  return new TextDecoder().decode(memory.slice(ptr, end));
}

function readState(e: EngineExports): SimState {
  const wireData = new Uint8Array(e.memory.buffer, e.wasm_wireData_ptr(), e.wasm_wireData_size()).slice();
  return { wireData, settled: !!e.wasm_circuit_is_settled(), clockTicks };
}

function readVga(e: EngineExports): VgaFrame {
  const pixels = new Uint8Array(e.memory.buffer, e.wasm_vga_buffer_ptr(), e.wasm_vga_buffer_size()).slice();
  return {
    pixels,
    stride: e.wasm_vga_stride(),
    width: e.wasm_vga_width(),
    height: e.wasm_vga_height(),
    rayX: e.wasm_vga_ray_x(),
    rayY: e.wasm_vga_ray_y(),
  };
}

function wireValue(e: EngineExports, wire: number): number {
  return new Uint8Array(e.memory.buffer, e.wasm_wireData_ptr(), e.wasm_wireData_size())[wire] & 1;
}

// ── Loading ─────────────────────────────────────────────────────────────────

async function fetchBytes(url: string): Promise<Uint8Array> {
  progress('Downloading layout…');
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} while fetching ${url}`);
  const total = Number(response.headers.get('content-length')) || 0;
  if (!response.body) return new Uint8Array(await response.arrayBuffer());

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  let lastReport = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    const now = performance.now();
    if (now - lastReport > 100) {
      lastReport = now;
      const mb = (received / 1048576).toFixed(1);
      progress(
        total
          ? `Downloading layout… ${Math.round((received / total) * 100)}%`
          : `Downloading layout… ${mb} MB`,
      );
    }
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

interface Source {
  data: Uint8Array;
  virtualPath: string;
  pdk: string;
}
/** Kept so the simulation can be restarted without downloading the file again. */
let lastSource: Source | null = null;

/** Instantiate a fresh engine and run it over a layout file. */
async function boot(compiled: WebAssembly.Module, source: Source, report: boolean) {
  // The engine reads the layout through WASI from an in-memory directory and
  // reports its statistics on stdout.
  let logText = '';
  const onOutput = (line: string) => {
    logText += line + '\n';
    if (report) emit({ kind: 'log', text: line });
  };
  const wasi = new WASI(
    ['explorer'],
    [],
    [
      new OpenFile(new File([])),
      ConsoleStdout.lineBuffered(onOutput),
      ConsoleStdout.lineBuffered(onOutput),
      new PreopenDirectory('.', new Map([[source.virtualPath, new File(source.data)]])),
    ],
  );

  if (report) progress('Starting engine…');
  // A fresh instance per run: the engine allocates from an arena it never frees.
  const instance = await WebAssembly.instantiate(compiled, {
    wasi_snapshot_preview1: wasi.wasiImport,
  });
  const e = instance.exports as unknown as EngineExports;
  wasi.initialize(instance as unknown as Parameters<WASI['initialize']>[0]);
  e.wasm_arena_init(1);

  if (report) progress('Reading the layout…');
  // Yield so the progress message is delivered before the long synchronous call.
  await new Promise((resolve) => setTimeout(resolve));
  const parseStart = performance.now();
  const pathPtr = allocString(e, source.virtualPath);
  const pdkPtr = allocString(e, source.pdk);
  const parsed = e.wasm_load_file(pathPtr, pdkPtr);
  e.wasm_free(pathPtr);
  e.wasm_free(pdkPtr);
  const parseMs = performance.now() - parseStart;
  if (!parsed) throw new Error('The engine could not parse this layout file');

  if (report) progress('Finding the transistors and wires…');
  await new Promise((resolve) => setTimeout(resolve));
  const extractStart = performance.now();
  if (!e.wasm_process()) throw new Error('Circuit extraction failed');
  const extractMs = performance.now() - extractStart;
  return { e, logText, parseMs, extractMs };
}

/** Power-cycle the chip: same layout, fresh engine, simulation paused. */
async function reset(): Promise<SimState> {
  if (!lastSource || !wasmModule) throw new Error('No design is loaded');
  const myGeneration = ++generation;
  stopSimulation();
  const { e } = await boot(await wasmModule, lastSource, false);
  if (myGeneration !== generation) throw new Error('Superseded by a newer load');
  lastClock = clockWire === -1 ? 0 : wireValue(e, clockWire);
  pendingVgaTick = false;
  clockTicks = 0;
  historyCount = 0;
  engine = e;
  sendFrame(e, false);
  return readState(e);
}

async function load(params: RequestMap['load']['params']): Promise<[LoadedDesign, Transferable[]]> {
  const myGeneration = ++generation;
  stopSimulation();
  engine = null;

  const started = performance.now();
  const name = (params.filename ?? params.url).toLowerCase().split(/[?#]/)[0];
  if (name.endsWith('.br')) {
    throw new Error('Brotli-compressed layouts (.br) are not supported yet');
  }

  wasmModule ??= WebAssembly.compileStreaming(fetch(params.wasmUrl));
  let data = await fetchBytes(params.url);
  if (name.endsWith('.gz')) {
    progress('Decompressing…');
    data = await gunzip(data);
  }
  const compiled = await wasmModule;
  if (myGeneration !== generation) throw new Error('Superseded by a newer load');

  const virtualPath = name.substring(name.lastIndexOf('/') + 1).replace(/\.gz$/, '');
  const source: Source = { data, virtualPath, pdk: params.pdk ?? '' };
  const { e, logText, parseMs, extractMs } = await boot(compiled, source, true);
  if (myGeneration !== generation) throw new Error('Superseded by a newer load');
  lastSource = source;

  const rects = new Int32Array(e.memory.buffer, e.wasm_flatRects_ptr(), e.wasm_flatRects_size() / 4).slice();
  const layerOffsets = new Uint32Array(
    e.memory.buffer,
    e.wasm_flatLayerOffsets_ptr(),
    e.wasm_flatLayerOffsets_size() / 4,
  ).slice();

  const layerNames: string[] = [];
  for (let i = 0; i < layerOffsets.length - 1; i++) {
    layerNames.push(readString(e, e.wasm_circuit_get_layer_name(i)));
  }

  const labeledWires: LabeledWire[] = [];
  const labeledCount = e.wasm_labeledCount();
  for (let i = 0; i < labeledCount; i++) {
    labeledWires.push({
      id: e.wasm_circuit_get_labeled_id(i),
      name: readString(e, e.wasm_circuit_get_labeled_name(i)),
    });
  }

  const findWire = (pattern: RegExp) => labeledWires.find((w) => pattern.test(w.name))?.id ?? -1;
  clockWire = findWire(/^clk$/i);
  hasVga = clockWire !== -1 && findWire(/^rst_n$/i) !== -1;
  lastClock = clockWire === -1 ? 0 : wireValue(e, clockWire);
  pendingVgaTick = false;
  clockTicks = 0;
  engine = e;

  const cellRects =
    layerOffsets.length > CELLS_LAYER_ID + 1 ? layerOffsets[CELLS_LAYER_ID + 1] - layerOffsets[CELLS_LAYER_ID] : 0;
  const { cellTypes, cellOfRect } = readCells(e, cellRects);
  historyCount = 0;

  const state = readState(e);
  const design: LoadedDesign = {
    cellTypes,
    cellOfRect,
    rects,
    layerOffsets,
    layerNames,
    labeledWires,
    wireCount: state.wireData.length,
    clockWire,
    hasVga,
    state,
    stats: {
      fileBytes: data.length,
      parseMs,
      extractMs,
      totalMs: performance.now() - started,
      memoryMb: e.memory.buffer.byteLength / 1048576,
      rects: rects.length / 6,
      wires: state.wireData.length,
      // Each FET record is 20 bytes: gate, two terminals, type, instance.
      fets: Math.floor(e.wasm_fets_size() / 20),
      warnings: (logText.match(/Warning:/g) ?? []).length,
    },
  };
  return [design, [rects.buffer, layerOffsets.buffer, state.wireData.buffer, cellOfRect.buffer]];
}

// ── Simulation ──────────────────────────────────────────────────────────────

let speed = 0;
let autoClock = false;
let running = false;
let lastClock = 0;
let pendingVgaTick = false;
/** Rising clock edges since the design was loaded or reset. */
let clockTicks = 0;
let waveBudget = 0;
let lastLoopTime = 0;
let lastFrameTime = 0;
let stateDirty = false;

function stopSimulation() {
  running = false;
  speed = 0;
  autoClock = false;
}

/** The VGA capture samples the output pins once per settled rising clock edge. */
function vgaTickIfSettled(e: EngineExports) {
  if (pendingVgaTick && e.wasm_circuit_is_settled()) {
    e.wasm_vga_tick(1);
    pendingVgaTick = false;
  }
}

function noteClockEdge(e: EngineExports) {
  if (clockWire === -1) return;
  const value = wireValue(e, clockWire);
  if (value === 1 && lastClock === 0) {
    pendingVgaTick = true;
    clockTicks++;
  }
  lastClock = value;
}

/** One unit of work: a propagation wave, or a clock toggle once settled. */
function advance(e: EngineExports, toggleClock: boolean): boolean {
  if (!e.wasm_circuit_is_settled()) {
    e.wasm_circuit_run_wave();
    vgaTickIfSettled(e);
    return true;
  }
  if (toggleClock && clockWire !== -1) {
    // Everything is stable right before a clock edge: the moment worth recording.
    recordSample(e);
    e.wasm_circuit_set_input(clockWire, wireValue(e, clockWire) ? 0 : 1);
    noteClockEdge(e);
    vgaTickIfSettled(e);
    return true;
  }
  return false;
}

function sendFrame(e: EngineExports, withState: boolean) {
  const transfer: Transferable[] = [];
  const message: EventMessage = { kind: 'frame' };
  if (withState) {
    message.state = readState(e);
    transfer.push(message.state.wireData.buffer);
  }
  if (hasVga) {
    message.vga = readVga(e);
    transfer.push(message.vga.pixels.buffer);
  }
  if (watched.length > 0) {
    message.trace = readTrace();
    transfer.push(message.trace.samples.buffer);
  }
  emit(message, transfer);
  lastFrameTime = performance.now();
}

function simLoop(myGeneration: number) {
  if (!running || myGeneration !== generation || !engine) return;
  const e = engine;
  const now = performance.now();
  const unthrottled = speed >= 100;

  let budget = 0;
  if (unthrottled) {
    budget = 100000;
  } else if (speed > 0) {
    // Log scale: speed 1 → 1 wave/s, speed 99 → 10,000 waves/s. The delta is
    // clamped so a tab that was asleep does not burst when it wakes.
    const delta = Math.min(now - lastLoopTime, 100);
    waveBudget += (delta / 1000) * Math.pow(10, ((speed - 1) / 98) * 4);
    budget = Math.floor(waveBudget);
    waveBudget -= budget;
  }
  lastLoopTime = now;

  // Leave most of each 16 ms slice free so requests are handled promptly.
  const deadline = now + (unthrottled ? 12 : 2);
  let worked = false;
  while (budget > 0 && performance.now() < deadline) {
    if (!advance(e, autoClock)) break;
    worked = true;
    budget--;
  }

  if (worked) stateDirty = true;
  // Cap frames at ~60/s, and always deliver the final state once things go quiet.
  if (stateDirty && now - lastFrameTime >= 16) {
    sendFrame(e, true);
    stateDirty = false;
  }
  setTimeout(() => simLoop(myGeneration), worked ? 0 : 8);
}

function configure(params: RequestMap['configure']['params']): SimState {
  const e = requireEngine();
  speed = Math.max(0, Math.min(100, params.speed));
  autoClock = params.autoClock;
  const shouldRun = speed > 0;
  if (shouldRun && !running) {
    running = true;
    waveBudget = 0;
    lastLoopTime = performance.now();
    const myGeneration = generation;
    setTimeout(() => simLoop(myGeneration));
  } else if (!shouldRun) {
    running = false;
  }
  return readState(e);
}

function step(params: RequestMap['step']['params']): SimState {
  const e = requireEngine();
  for (let i = 0; i < params.waves; i++) {
    if (!advance(e, params.tickClock)) break;
  }
  sendFrame(e, false);
  return readState(e);
}

function setInputs(params: RequestMap['setInputs']['params']): SimState {
  const e = requireEngine();
  for (const { wire, value } of params.inputs) {
    e.wasm_circuit_set_input(wire, value);
    if (wire === clockWire) noteClockEdge(e);
  }
  vgaTickIfSettled(e);
  stateDirty = true;
  return readState(e);
}

// ── Waveforms ───────────────────────────────────────────────────────────────

const TRACE_LENGTH = 256;
let watched: number[] = [];
/** Ring buffer: one row of TRACE_LENGTH samples per watched wire. */
let history = new Uint8Array(0);
let historyCount = 0;

function recordSample(e: EngineExports) {
  if (watched.length === 0) return;
  const wires = new Uint8Array(e.memory.buffer, e.wasm_wireData_ptr(), e.wasm_wireData_size());
  const slot = historyCount % TRACE_LENGTH;
  for (let row = 0; row < watched.length; row++) {
    history[row * TRACE_LENGTH + slot] = wires[watched[row]] & 1;
  }
  historyCount++;
}

/** The ring buffer unrolled so that the oldest sample comes first. */
function readTrace(): Trace {
  const length = Math.min(historyCount, TRACE_LENGTH);
  const samples = new Uint8Array(watched.length * length);
  const start = historyCount > TRACE_LENGTH ? historyCount % TRACE_LENGTH : 0;
  for (let row = 0; row < watched.length; row++) {
    for (let i = 0; i < length; i++) {
      samples[row * length + i] = history[row * TRACE_LENGTH + ((start + i) % TRACE_LENGTH)];
    }
  }
  return { wires: [...watched], samples, length };
}

// ── Circuit queries ─────────────────────────────────────────────────────────

/** Each FET record is 20 bytes: gate, two terminals (uint32 each), type, instance. */
const FET_WORDS = 5;

function connections(e: EngineExports, wire: number): Connections {
  const fets = new Uint32Array(e.memory.buffer, e.wasm_fets_ptr(), e.wasm_fets_size() / 4);
  const controlledBy = new Set<number>();
  const connectsTo = new Set<number>();
  const controls = new Set<number>();
  let transistorsOn = 0;
  let transistorsGated = 0;
  for (let i = 0; i + FET_WORDS <= fets.length; i += FET_WORDS) {
    const gate = fets[i];
    const a = fets[i + 1];
    const b = fets[i + 2];
    if (a === wire || b === wire) {
      transistorsOn++;
      controlledBy.add(gate);
      connectsTo.add(a === wire ? b : a);
    }
    if (gate === wire) {
      transistorsGated++;
      // Power and ground are on almost every transistor; they say nothing here.
      if (a > 1) controls.add(a);
      if (b > 1) controls.add(b);
    }
  }
  controls.delete(wire);
  connectsTo.delete(wire);
  const sorted = (set: Set<number>) => [...set].sort((x, y) => x - y);
  return {
    wire,
    controlledBy: sorted(controlledBy),
    connectsTo: sorted(connectsTo),
    controls: sorted(controls),
    transistorsOn,
    transistorsGated,
  };
}

const CELLS_LAYER_ID = 19;
/** Instance record: bounding box (4 × int32), cell id, instance id, 2×3 transform. */
const INSTANCE_WORDS = 12;

function isFillerCell(name: string): boolean {
  if (name.startsWith('sg13g2_') && (name.includes('_fill_') || name.includes('_decap_'))) return true;
  return ['__fill', '__decap', '__tap', '__endcap'].some((part) => name.includes(part));
}
const isStandardCell = (name: string) => /^(sg13g2_|sky130_|gf180mcu_)/.test(name);

/** `sky130_fd_sc_hd__nand2_1` → `nand2`: drop the library prefix and the drive-strength suffix. */
function cellFamily(name: string): string {
  return name.replace(/^.*__/, '').replace(/^sg13g2_/, '').replace(/_\d+$/, '');
}

/**
 * Work out which standard cell each rect of the cell-outline layer is. The
 * engine writes those rects in instance order, skipping fillers and anything
 * that is not a library cell, so the same walk over its instance records gives
 * the mapping. If the counts disagree the layout is unusual and we return nothing.
 */
function readCells(e: EngineExports, cellRects: number): { cellTypes: CellType[]; cellOfRect: Int32Array } {
  const none = { cellTypes: [], cellOfRect: new Int32Array(0) };
  if (cellRects === 0) return none;
  const names: string[] = [];
  for (let i = 0, n = e.wasm_cell_count(); i < n; i++) names.push(readString(e, e.wasm_cell_name(i)));

  // Every placed cell shows up in at least one layer's instance list.
  const cellOfInstance = new Map<number, number>();
  for (let layer = 0; layer < CELLS_LAYER_ID; layer++) {
    const bytes = e.wasm_layer_instances_size(layer);
    if (!bytes || bytes % (INSTANCE_WORDS * 4) !== 0) continue;
    const words = new Int32Array(e.memory.buffer, e.wasm_layer_instances_ptr(layer), bytes / 4);
    for (let i = 0; i < words.length; i += INSTANCE_WORDS) cellOfInstance.set(words[i + 5], words[i + 4]);
  }

  const families = new Map<string, number>();
  const cellTypes: CellType[] = [];
  const cellOfRect: number[] = [];
  for (const instance of [...cellOfInstance.keys()].sort((a, b) => a - b)) {
    const name = names[cellOfInstance.get(instance)!];
    if (!name || isFillerCell(name) || !isStandardCell(name)) continue;
    const family = cellFamily(name);
    let index = families.get(family);
    if (index === undefined) {
      index = cellTypes.length;
      families.set(family, index);
      cellTypes.push({ name: family, count: 0 });
    }
    cellTypes[index].count++;
    cellOfRect.push(index);
  }
  if (cellOfRect.length !== cellRects) return none;
  return { cellTypes, cellOfRect: Int32Array.from(cellOfRect) };
}

// ── Message loop ────────────────────────────────────────────────────────────

async function handle(message: RequestMessage): Promise<[unknown, Transferable[]]> {
  switch (message.type) {
    case 'load':
      return load(message.params);
    case 'step':
      return withState(step(message.params));
    case 'setInputs':
      return withState(setInputs(message.params));
    case 'configure':
      return withState(configure(message.params));
    case 'reset':
      return withState(await reset());
    case 'getState':
      return withState(readState(requireEngine()));
    case 'connections':
      return [connections(requireEngine(), message.params.wire), []];
    case 'watch': {
      watched = message.params.wires.slice(0, 24);
      history = new Uint8Array(watched.length * TRACE_LENGTH);
      historyCount = 0;
      const trace = readTrace();
      return [trace, [trace.samples.buffer]];
    }
  }
}

function withState(state: SimState): [SimState, Transferable[]] {
  return [state, [state.wireData.buffer]];
}

scope.onmessage = (event) => {
  const message = event.data;
  handle(message).then(
    ([result, transfer]) =>
      scope.postMessage(
        { kind: 'result', id: message.id, result: result as LoadedDesign | SimState },
        transfer,
      ),
    (error: unknown) =>
      scope.postMessage({
        kind: 'failure',
        id: message.id,
        message: error instanceof Error ? error.message : String(error),
      }),
  );
};
