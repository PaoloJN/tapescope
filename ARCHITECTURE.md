# Tapescope architecture

Tapescope is a new front end for the engine from
[Tiny Tapeout Explorer](https://github.com/znah/tiny_explorer) (Apache-2.0, Alexander Mordvintsev).

- **Kept as-is:** the C++ engine (`vendor/tiny_explorer/src`), compiled to `engine/explorer.wasm`.
  It parses GDS/OASIS, extracts the transistor-level circuit and simulates it at switch level.
- **Rewritten in TypeScript:** the worker, the worker client, the WebGL renderer and all UI.
  The reference versions are in `vendor/tiny_explorer/web` and are described in part 1 below.

`vendor/tiny_explorer` is an untouched clone and is not committed.

## 1. How the reference app works

### Worker protocol (`web/gds_worker.js`)

Messages are plain objects with a `type`. There are no request ids: replies are matched by type.

| Sent to worker | Payload | Comes back |
| --- | --- | --- |
| `start` | `gdsUrl`, `pdk`, `options: { filename?, returnGeometry? }` | A stream of `progress` and `log`, then `done` or `error` |
| `call` | `name` (any WASM export), `args[]`, `returnArrays[]` | `callResult { name, result, isSettled, <array>… }`; each name in `returnArrays` is read through `wasm_<name>_ptr/_size` and attached as a `Uint8Array` |
| `sim_config` | `speed` (0–100), `autoClock` | Nothing directly. Starts or stops the loop that emits `simUpdate`; stopping sends one last `simUpdate` |
| `ack_request` | none | `ack_response`, used as a "you have processed everything before this" barrier |

| Sent by worker | Payload |
| --- | --- |
| `progress` | `message` |
| `log` | `message`: engine stdout plus timing lines |
| `done` | `file`, `pdk`, `wireNames: [{ id, name }]`, `stats` (timings, counts parsed out of stdout, and `rectData: Int32Array`, `layerOffsets: Uint32Array`) |
| `error` | `file?`, `message` |
| `simUpdate` | `wireData?: Uint8Array`, `isSettled?`, `vga?: { stride, width, height, rayX, rayY, buffer }` |

On `start` the worker fetches the file (gunzips or un-brotlis it by extension), mounts it in an
in-memory WASI directory, instantiates a fresh WASM module, then calls `wasm_load_file(path, pdk)`
and `wasm_process()`.

### Renderer (`web/circuit_viewer.js`)

`new CircuitViewer(canvasId)` creates a WebGL2 context, one shader program and a unit cube.
`loadGDS(url, pdk)` creates the worker itself and posts `start`. The viewer owns the worker,
which is why the UI could not be swapped without replacing it.

On `done`, `processParsedData` slices `rectData` by `layerOffsets` into one vertex buffer per
layer. Each rect is 6 int32: `x1, y1, x2, y2, net, tree`. A rect is drawn as one instanced cube,
placed at its layer's `z` and extruded by its `h` from the `LAYER_CONFIG` table. Layers are drawn
bottom to top with alpha blending.

Per-net state is a `R8UI` texture, 2048 wide, indexed by net id. Bit 0 is the logic value, bit 6
is "changed since the last update", bit 7 is "selected". The vertex shader looks a rect's net up
in that texture, so a simulation frame is a single texture upload.

### Simulation

The circuit is a set of wires joined by FETs. Wire 0 is ground and wire 1 is power.
`wasm_wireData` holds one byte per wire, with bit 0 the logic value.

- `wasm_circuit_set_input(wire, value)` forces a wire and marks the wires its gates control dirty.
- `wasm_circuit_run_wave()` re-evaluates every currently dirty wire once. This is one "wave".
- `wasm_circuit_is_settled()` is true when nothing is dirty.
- `wasm_vga_tick(n)` samples `uo_out[0..7]` as VGA colour and sync pins into an RGB buffer.

The worker's loop runs waves until settled, then (with auto-clock on) toggles `clk`. After each
settled rising clock edge it calls `wasm_vga_tick(1)`. Speed 1–99 maps to 1–10,000 waves per
second on a log scale; 100 runs unthrottled inside a time slice. `wasm_process()` already applies
a power-on reset when the design has `clk` and `rst_n`.

## 2. How Tapescope works

```
app/src/engine/protocol.ts   message and data types shared by both sides
app/src/engine/worker.ts     hosts explorer.wasm, runs the simulation loop
app/src/engine/client.ts     EngineClient: Promise-based wrapper around the worker
app/src/engine/renderer.ts   LayoutRenderer: WebGL2, picking, camera; no React, no worker knowledge
app/src/engine/layers.ts     layer names, colours and stack heights
app/src/lib/tinytapeout.ts   client for the public Tiny Tapeout index (shuttles, projects, pin lists)
app/src/state/store.ts       Zustand store; the viewer's only caller of the engine
app/src/components/          directory page, LayoutViewer, floating panels (Satgaze's shadcn components and theme)
```

Routes: `/` is the directory (live demo, featured chips, every shuttle and project, open a local
file). `/chip?shuttle=<id>&macro=<name>` is the viewer; `/chip?local=1` shows a file picked on the
directory page. The demo on `/` runs its own `EngineClient` and `LayoutRenderer`, separate from
the viewer's.

### Protocol

Every request has an `id` and gets exactly one `result` or `failure` with that id. Events have no id.

| `EngineClient` method | Request | Resolves with |
| --- | --- | --- |
| `load(url, { pdk?, filename? })` | `load` | `LoadedDesign`: rects, layer offsets and names, labelled wires, clock wire, stats, initial state |
| `step(waves)` / `settle(maxWaves)` | `step` (`tickClock` true / false) | `SimState { wireData, settled, clockTicks }` |
| `setInput(wire, value)` / `setInputs([...])` | `setInputs` | `SimState` |
| `configure({ speed, autoClock })` | `configure` | `SimState` |
| `reset()` | `reset` | `SimState`: the chip power-cycled from the cached file, paused |
| `getState()` | `getState` | `SimState` |
| `connections(wire)` | `connections` | `Connections`: the wires that switch this one, feed it, and are switched by it (read from the FET list) |
| `watch(wires)` | `watch` | `Trace`; from then on every frame carries the last 256 settled samples of those wires |

| Event (`client.on`) | Payload |
| --- | --- |
| `progress` | text for the loading indicator |
| `log` | one line of engine stdout |
| `state` | `SimState`, at most about 60 per second while running |
| `vga` | `VgaFrame { pixels, stride, width, height, rayX, rayY }` |
| `trace` | `Trace { wires, samples, length }` for the waveform panel |

### What changed from the reference

- The renderer no longer owns the worker. The store loads a design, hands the geometry to the
  renderer and forwards simulation frames to it.
- Requests are answered by id, so the `ack_request` barrier and the pause-set-resume sequence the
  reference uses to change an input are gone: a `setInputs` message is simply handled between two
  slices of the simulation loop.
- The WASM module is compiled once and re-instantiated per design.
- A newer `load` cancels an older one that is still in flight.
- Brotli (`.gds.br`) is not supported yet. Plain and gzipped GDS/OASIS are.
- Picking is done on the CPU in the renderer (ray against each visible layer's top face, then a
  scan of that layer's rects) instead of the engine's BVH exports.
- Cell types are not exported by the engine as a list of placed cells, so the worker rebuilds
  the mapping from the per-layer instance records and checks it against the number of cell
  outlines. If the counts disagree the Cells tab is simply not offered.
- A view (camera, layers, selected wire or cell, 3D, live colouring) can be restored from URL
  parameters `c`, `l`, `w`, `cell`, `v`, `live`.
- The fit-to-view scale is corrected for wide canvases and leaves room for the side panels.
- Not ported yet: the cell hierarchy tree and the layout animator.

## 3. Building the engine

`scripts/build-wasm.sh` compiles the vendor sources with `zig c++` and copies the result to
`app/public/engine/explorer.wasm`. It exists because the upstream `build.zig` does not run on
Zig 0.17 (`no field or member function named 'addIncludePath' in 'Build.Step.Compile'`). The
compiler flags are the same as upstream's.
