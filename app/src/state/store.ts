import { create } from 'zustand';
import {
  getEngine,
  type CellType,
  type Connections,
  type LabeledWire,
  type LoadStats,
  type SimState,
  type Trace,
  type VgaFrame,
} from '@/engine';
import { CELLS_LAYER, LAYER_STYLES } from '@/engine/layers';
import { drivesVga, type Design } from '@/lib/tinytapeout';

export interface LayerInfo {
  id: number;
  rects: number;
}

/** Geometry is large and only the renderer needs it, so it stays out of React state. */
export interface Geometry {
  rects: Int32Array;
  layerOffsets: Uint32Array;
  wireCount: number;
}

interface State {
  status: 'idle' | 'loading' | 'ready' | 'error';
  progress: string;
  error: string | null;
  design: Design | null;
  geometry: Geometry | null;
  stats: LoadStats | null;

  layers: LayerInfo[];
  visibleLayers: number[];

  wires: LabeledWire[];
  clockWire: number;
  hasVga: boolean;
  wireData: Uint8Array | null;
  settled: boolean;
  vga: VgaFrame | null;
  selectedWire: number | null;
  /** Transistor-level neighbours of the selected wire. */
  connections: Connections | null;
  /** Wires shown in the waveform panel, and their recent history. */
  watched: number[];
  trace: Trace | null;
  showWaveforms: boolean;
  cellTypes: CellType[];
  cellOfRect: Int32Array | null;
  /** Index into `cellTypes` of the kind of cell being highlighted. */
  selectedCell: number | null;
  /** Current step of the guided tour, or null when it is closed. */
  tourStep: number | null;
  /** First label of every labelled wire, by wire id. */
  wireNames: Record<number, string>;
  hover: { net: number; layer: number; x: number; y: number } | null;
  /** Simulated clock ticks per second of real time, while running. */
  clockRate: number;
  clockTicks: number;

  speed: number;
  running: boolean;
  autoClock: boolean;

  tilted: boolean;
  showSignals: boolean;
  showPower: boolean;
  /** Vertical spread between layers in the 3D view. */
  explode: number;
  vgaExpanded: boolean;
  /** A file picked from disk on the directory page, waiting for the viewer to open it. */
  localDesign: Design | null;

  loadDesign: (design: Design) => Promise<void>;
  toggleLayer: (id: number) => void;
  setAllLayers: (visible: boolean) => void;
  selectWire: (id: number | null) => void;
  setWire: (id: number, value: 0 | 1) => Promise<void>;
  step: () => Promise<void>;
  setRunning: (running: boolean) => Promise<void>;
  setSpeed: (speed: number) => Promise<void>;
  setAutoClock: (autoClock: boolean) => Promise<void>;
  setTilted: (tilted: boolean) => void;
  setShowSignals: (show: boolean) => void;
  setShowPower: (show: boolean) => void;
  setExplode: (explode: number) => void;
  setVgaExpanded: (expanded: boolean) => void;
  setHover: (hover: State['hover']) => void;
  /** Show these layers and nothing else. */
  showOnly: (ids: number[]) => void;
  /** Power-cycle the chip. */
  restart: () => Promise<void>;
  openLocalFile: (file: File) => Design;
  toggleWatch: (wire: number) => Promise<void>;
  setShowWaveforms: (show: boolean) => void;
  selectCell: (index: number | null) => void;
  setTourStep: (step: number | null) => void;
}

let subscribed = false;

export const useStore = create<State>((set, get) => {
  // Clock rate is measured over half-second windows so the number is readable.
  let rateWindow = { time: 0, ticks: 0 };
  const applyState = (state: SimState) => {
    const now = performance.now();
    const patch: Partial<State> = { wireData: state.wireData, settled: state.settled, clockTicks: state.clockTicks };
    const elapsed = now - rateWindow.time;
    if (state.clockTicks < rateWindow.ticks) rateWindow = { time: now, ticks: state.clockTicks };
    else if (elapsed >= 500) {
      patch.clockRate = get().running ? ((state.clockTicks - rateWindow.ticks) / elapsed) * 1000 : 0;
      rateWindow = { time: now, ticks: state.clockTicks };
    }
    set(patch);
  };

  const subscribe = () => {
    if (subscribed) return;
    subscribed = true;
    const engine = getEngine();
    engine.on('progress', (progress) => set({ progress }));
    engine.on('state', applyState);
    engine.on('vga', (vga) => set({ vga }));
    engine.on('trace', (trace) => set({ trace }));
  };

  const pushConfig = async () => {
    const { running, speed, autoClock } = get();
    applyState(await getEngine().configure({ speed: running ? speed : 0, autoClock }));
  };

  return {
    status: 'idle',
    progress: '',
    error: null,
    design: null,
    geometry: null,
    stats: null,
    layers: [],
    visibleLayers: [],
    wires: [],
    clockWire: -1,
    hasVga: false,
    wireData: null,
    settled: true,
    vga: null,
    selectedWire: null,
    connections: null,
    watched: [],
    trace: null,
    showWaveforms: false,
    cellTypes: [],
    cellOfRect: null,
    selectedCell: null,
    tourStep: null,
    wireNames: {},
    hover: null,
    clockRate: 0,
    clockTicks: 0,
    explode: 1,
    vgaExpanded: false,
    localDesign: null,
    speed: 100,
    running: false,
    autoClock: true,
    tilted: false,
    showSignals: false,
    showPower: true,

    async loadDesign(design) {
      subscribe();
      set({ status: 'loading', progress: 'Starting…', error: null, design, running: false, vga: null, selectedWire: null, connections: null, hover: null, clockRate: 0, geometry: null, layers: [], wires: [], watched: [], trace: null, cellTypes: [], cellOfRect: null, selectedCell: null });
      try {
        const loaded = await getEngine().load(design.url, { pdk: design.pdk, filename: design.filename });
        const layers: LayerInfo[] = [];
        for (let id = 0; id < loaded.layerOffsets.length - 1; id++) {
          const rects = loaded.layerOffsets[id + 1] - loaded.layerOffsets[id];
          if (rects > 0) layers.push({ id, rects });
        }
        // Top of the stack first, the way a layer list reads.
        layers.sort((a, b) => (LAYER_STYLES[b.id]?.z ?? 0) - (LAYER_STYLES[a.id]?.z ?? 0));
        const wireNames: Record<number, string> = { 0: 'Ground', 1: 'Power' };
        for (const wire of loaded.labeledWires) wireNames[wire.id] ??= wire.name;
        // A newer load may have started while this one was in flight.
        if (get().design !== design) return;
        // Start by watching the clock and the first few outputs, so the waveform
        // panel has something in it.
        const byName = (pattern: RegExp) => loaded.labeledWires.filter((w) => pattern.test(w.name));
        const watched = [
          ...new Set([...byName(/^clk$/i), ...byName(/^uo_out\[\d\]$/i).sort((a, b) => a.name.localeCompare(b.name))].map((w) => w.id)),
        ].slice(0, 9);
        set({
          status: 'ready',
          wireNames,
          watched,
          trace: await getEngine().watch(watched),
          cellTypes: loaded.cellTypes,
          cellOfRect: loaded.cellOfRect,
          clockTicks: 0,
          geometry: { rects: loaded.rects, layerOffsets: loaded.layerOffsets, wireCount: loaded.wireCount },
          stats: loaded.stats,
          layers,
          visibleLayers: layers.map((l) => l.id).filter((id) => id !== CELLS_LAYER),
          wires: loaded.labeledWires,
          clockWire: loaded.clockWire,
          // Trust the author's pin list when there is one; otherwise guess from the pins.
          hasVga: design.pinout ? drivesVga(design.pinout) && loaded.hasVga : loaded.hasVga,
          wireData: loaded.state.wireData,
          settled: loaded.state.settled,
        });
      } catch (error) {
        if (get().design !== design) return;
        set({ status: 'error', error: error instanceof Error ? error.message : String(error) });
      }
    },

    toggleLayer(id) {
      const visible = get().visibleLayers;
      set({ visibleLayers: visible.includes(id) ? visible.filter((l) => l !== id) : [...visible, id] });
    },

    setAllLayers(visible) {
      set({ visibleLayers: visible ? get().layers.map((l) => l.id) : [] });
    },

    selectWire(id) {
      const selected = get().selectedWire === id ? null : id;
      set({ selectedWire: selected, connections: null });
      if (selected === null) return;
      getEngine()
        .connections(selected)
        .then((connections) => {
          if (get().selectedWire === selected) set({ connections });
        })
        .catch(() => {});
    },

    async toggleWatch(wire) {
      const current = get().watched;
      const watched = current.includes(wire) ? current.filter((w) => w !== wire) : [...current, wire].slice(-24);
      set({ watched, showWaveforms: true });
      set({ trace: await getEngine().watch(watched) });
    },
    setShowWaveforms: (showWaveforms) => set({ showWaveforms }),
    setTourStep(tourStep) {
      set({ tourStep });
      try {
        // Seen once it has been opened; closing it never brings it back by itself.
        localStorage.setItem('tapescope:tour-seen', '1');
      } catch {}
    },
    selectCell: (index) => set({ selectedCell: get().selectedCell === index ? null : index }),

    async setWire(id, value) {
      applyState(await getEngine().setInput(id, value));
      // While paused, let the change ripple through so the list shows its effect.
      if (!get().running) applyState(await getEngine().settle());
    },

    async step() {
      applyState(await getEngine().step(1));
    },

    async setRunning(running) {
      // Running is only worth watching with the wires lit up.
      set(running ? { running, showSignals: true } : { running, clockRate: 0 });
      await pushConfig();
    },

    async setSpeed(speed) {
      set({ speed });
      if (get().running) await pushConfig();
    },

    async setAutoClock(autoClock) {
      set({ autoClock });
      if (get().running) await pushConfig();
    },

    setTilted: (tilted) => set({ tilted }),
    setShowSignals: (showSignals) => set({ showSignals }),
    setShowPower: (showPower) => set({ showPower }),
    setExplode: (explode) => set({ explode }),
    setVgaExpanded: (vgaExpanded) => set({ vgaExpanded }),
    setHover: (hover) => set({ hover }),
    showOnly: (ids) => set({ visibleLayers: ids }),

    async restart() {
      set({ running: false, clockRate: 0, vga: null });
      applyState(await getEngine().reset());
    },

    openLocalFile(file) {
      const design: Design = {
        id: `local/${file.name}`,
        title: file.name,
        description: 'Opened from your computer.',
        url: URL.createObjectURL(file),
        filename: file.name,
      };
      set({ localDesign: design });
      return design;
    },
  };
});
