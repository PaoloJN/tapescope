import type {
  Connections,
  EventMessage,
  Trace,
  LoadedDesign,
  RequestMap,
  RequestType,
  SimConfig,
  SimState,
  VgaFrame,
  WorkerMessage,
} from './protocol';

export interface EngineEvents {
  progress: string;
  log: string;
  /** Wire state pushed by the running simulation, at most ~60 times a second. */
  state: SimState;
  vga: VgaFrame;
  /** History of the watched wires; arrives with frames while any wire is watched. */
  trace: Trace;
}

type Listener<K extends keyof EngineEvents> = (payload: EngineEvents[K]) => void;

interface Pending {
  resolve: (value: never) => void;
  reject: (reason: Error) => void;
}

/**
 * Promise-based, typed front end to the engine worker. One client owns one
 * worker; every method resolves with the worker's answer to that request.
 */
export class EngineClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private listeners: { [K in keyof EngineEvents]: Set<Listener<K>> } = {
    progress: new Set(),
    log: new Set(),
    state: new Set(),
    vga: new Set(),
    trace: new Set(),
  };

  constructor(private wasmUrl = '/engine/explorer.wasm') {
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event: MessageEvent<WorkerMessage>) => this.receive(event.data);
    this.worker.onerror = (event) => this.failAll(new Error(event.message || 'Engine worker crashed'));
  }

  /** Fetch a GDS/OASIS layout, parse it and extract its circuit. */
  load(url: string, options: { pdk?: string; filename?: string } = {}): Promise<LoadedDesign> {
    return this.request('load', {
      url: new URL(url, location.href).href,
      wasmUrl: new URL(this.wasmUrl, location.href).href,
      ...options,
    });
  }

  /** Run up to `waves` propagation waves; on a settled circuit, toggle the clock instead. */
  step(waves = 1): Promise<SimState> {
    return this.request('step', { waves, tickClock: true });
  }

  /** Run waves until nothing is left to propagate, without touching the clock. */
  settle(maxWaves = 200): Promise<SimState> {
    return this.request('step', { waves: maxWaves, tickClock: false });
  }

  setInput(wire: number, value: 0 | 1): Promise<SimState> {
    return this.request('setInputs', { inputs: [{ wire, value }] });
  }

  setInputs(inputs: { wire: number; value: 0 | 1 }[]): Promise<SimState> {
    return this.request('setInputs', { inputs });
  }

  configure(config: SimConfig): Promise<SimState> {
    return this.request('configure', config);
  }

  /** Power-cycle the chip: back to its state right after loading, paused. */
  reset(): Promise<SimState> {
    return this.request('reset', {});
  }

  /** The wires this one interacts with through transistors. */
  connections(wire: number): Promise<Connections> {
    return this.request('connections', { wire });
  }

  /** Record the history of these wires (at most 24) from now on. */
  watch(wires: number[]): Promise<Trace> {
    return this.request('watch', { wires });
  }

  getState(): Promise<SimState> {
    return this.request('getState', {});
  }

  on<K extends keyof EngineEvents>(event: K, listener: Listener<K>): () => void {
    this.listeners[event].add(listener);
    return () => {
      this.listeners[event].delete(listener);
    };
  }

  dispose() {
    this.worker.terminate();
    this.failAll(new Error('Engine was disposed'));
  }

  private request<K extends RequestType>(
    type: K,
    params: RequestMap[K]['params'],
  ): Promise<RequestMap[K]['result']> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, type, params });
    });
  }

  private receive(message: WorkerMessage) {
    if (message.kind === 'result' || message.kind === 'failure') {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.kind === 'result') pending.resolve(message.result as never);
      else pending.reject(new Error(message.message));
      return;
    }
    this.dispatch(message);
  }

  private dispatch(message: EventMessage) {
    if (message.kind === 'progress') this.emit('progress', message.message);
    else if (message.kind === 'log') this.emit('log', message.text);
    else {
      if (message.state) this.emit('state', message.state);
      if (message.vga) this.emit('vga', message.vga);
      if (message.trace) this.emit('trace', message.trace);
    }
  }

  private emit<K extends keyof EngineEvents>(event: K, payload: EngineEvents[K]) {
    this.listeners[event].forEach((listener) => listener(payload));
  }

  private failAll(error: Error) {
    this.pending.forEach((pending) => pending.reject(error));
    this.pending.clear();
  }
}
