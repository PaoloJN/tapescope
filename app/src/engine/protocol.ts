/**
 * Message protocol between the main thread (EngineClient) and the engine worker.
 *
 * Every request carries a numeric `id`; the worker answers each request with
 * exactly one `result` or `failure` message carrying the same id. Anything the
 * worker sends on its own initiative (progress, log lines, simulation frames)
 * is an event and has no id.
 */

/** A wire (net) that carries a text label in the layout, e.g. a pin name. */
export interface LabeledWire {
  id: number;
  name: string;
}

export interface LoadStats {
  /** Size of the decompressed layout file in bytes. */
  fileBytes: number;
  /** Time spent parsing the GDS/OASIS file, ms. */
  parseMs: number;
  /** Time spent extracting the circuit, ms. */
  extractMs: number;
  /** Fetch + parse + extract, ms. */
  totalMs: number;
  /** WASM linear memory after extraction, MB. */
  memoryMb: number;
  rects: number;
  wires: number;
  fets: number;
  warnings: number;
}

/** One kind of standard cell (a NAND gate, a flip-flop, …) and how often it is used. */
export interface CellType {
  name: string;
  count: number;
}

/** Transistor-level neighbourhood of one wire. */
export interface Connections {
  wire: number;
  /** Wires on the gates of the transistors attached to this wire: they decide whether it is driven. */
  controlledBy: number[];
  /** Wires on the far side of those transistors: where this wire's value can come from. */
  connectsTo: number[];
  /** Wires switched by transistors whose gate is this wire. */
  controls: number[];
  /** Transistors with this wire on a source/drain terminal. */
  transistorsOn: number;
  /** Transistors with this wire on their gate. */
  transistorsGated: number;
}

/** Recent history of the watched wires, sampled each time the circuit settles. */
export interface Trace {
  wires: number[];
  /** `wires.length` rows of `length` samples (0 or 1), oldest first. */
  samples: Uint8Array;
  length: number;
}

export interface LoadedDesign {
  /**
   * Flattened rectangles, 6 int32 per rect: x1, y1, x2, y2, net, tree.
   * `net` is the wire id the rect belongs to (-1 = none, 0 = ground, 1 = power).
   */
  rects: Int32Array;
  /** Rect index where each layer starts; length = layer count + 1. */
  layerOffsets: Uint32Array;
  /** Engine layer names, indexed by layer id. */
  layerNames: string[];
  labeledWires: LabeledWire[];
  /** Total number of wires in the extracted circuit. */
  wireCount: number;
  /** Wire id of the pin named `clk`, or -1. */
  clockWire: number;
  /** True when the design has the clk + rst_n pins the VGA capture needs. */
  hasVga: boolean;
  /** Standard-cell types, most used first. Empty when the layout has no recognisable cells. */
  cellTypes: CellType[];
  /** For each rect of the cell-outline layer, its index into `cellTypes`. */
  cellOfRect: Int32Array;
  stats: LoadStats;
  /** Wire state right after the engine's power-on reset. */
  state: SimState;
}

export interface SimState {
  /** One byte per wire; bit 0 is the logic value. */
  wireData: Uint8Array;
  /** True when no wire is waiting to be re-evaluated. */
  settled: boolean;
  /** Rising clock edges simulated since load or reset. */
  clockTicks: number;
}

export interface VgaFrame {
  /** RGB bytes, `stride` pixels per row. */
  pixels: Uint8Array;
  stride: number;
  width: number;
  height: number;
  rayX: number;
  rayY: number;
}

export interface SimConfig {
  /** 0 = paused, 1..99 = 1 to 10,000 waves/s (log scale), 100 = unthrottled. */
  speed: number;
  /** Toggle the `clk` wire every time the circuit settles. */
  autoClock: boolean;
}

export interface RequestMap {
  load: {
    params: { url: string; wasmUrl: string; pdk?: string; filename?: string };
    result: LoadedDesign;
  };
  /**
   * Run up to `waves` propagation waves, stopping early once settled. With
   * `tickClock`, a settled circuit gets its clock toggled instead of stopping.
   */
  step: { params: { waves: number; tickClock: boolean }; result: SimState };
  /** Drive wires to fixed values. Propagation happens on later waves. */
  setInputs: { params: { inputs: { wire: number; value: 0 | 1 }[] }; result: SimState };
  /** Start, stop or re-pace the free-running simulation loop. */
  configure: { params: SimConfig; result: SimState };
  /** Power-cycle the chip without re-downloading it. Leaves the simulation paused. */
  reset: { params: Record<string, never>; result: SimState };
  getState: { params: Record<string, never>; result: SimState };
  /** Which wires does this one interact with, through transistors? */
  connections: { params: { wire: number }; result: Connections };
  /** Choose the wires whose history is recorded and sent with each frame. */
  watch: { params: { wires: number[] }; result: Trace };
}

export type RequestType = keyof RequestMap;

export type RequestMessage = {
  [K in RequestType]: { id: number; type: K; params: RequestMap[K]['params'] };
}[RequestType];

export type ResponseMessage =
  | { kind: 'result'; id: number; result: RequestMap[RequestType]['result'] }
  | { kind: 'failure'; id: number; message: string };

export type EventMessage =
  | { kind: 'progress'; message: string }
  | { kind: 'log'; text: string }
  | { kind: 'frame'; state?: SimState; vga?: VgaFrame; trace?: Trace };

export type WorkerMessage = ResponseMessage | EventMessage;
