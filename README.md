<h1 align="center">Tapescope</h1>

<p align="center">
  Look inside real chips, and watch them run.<br>
  Open any design manufactured through Tiny Tapeout, peel its layers apart,<br>
  and simulate its actual transistors, all in a browser tab.
</p>

<p align="center">
  <a href="#see-it-work">See it work</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#repository-map">Repo map</a> ·
  <a href="#run-it">Run it</a> ·
  <a href="#built-on">Built on</a>
</p>

<p align="center">
  <img src="docs/media/cells-3d.webp" alt="3D view of a chip with every flip-flop highlighted in pink" width="820">
</p>

---

## What this is

A viewer and simulator for the chips people make through
[Tiny Tapeout](https://tinytapeout.com), built by
[Paolo Nessim](https://paolonessim.com). Every design there is a real piece of
silicon made by a hobbyist or a student, and the layout file that went to the
factory is public. Tapescope reads that file and lets you:

- browse and search all 6,000 or so projects across every shuttle,
- see the chip in 2D or tilted into 3D, one layer at a time or all at once,
- press Run and watch the wires light up as the transistors switch,
- see the picture appear, line by line, on chips that drive a screen,
- click any wire to trace it and hop to the wires that control it,
- plot signals over time like a logic analyser,
- press the chip's own buttons, labelled the way its author described them.

Nothing is faked and nothing runs on a server. The layout is downloaded
straight from Tiny Tapeout, and the extraction and simulation happen on your
machine.

## See it work

<p align="center">
  <img src="docs/media/landing.webp" alt="The Tapescope landing page: a chip running live on the left, and the picture it is drawing on a VGA screen on the right" width="820">
</p>

<p align="center">
  <sub>The landing page: a chip running live on the left, and the picture it is drawing on its screen on the right.</sub>
</p>

## How it works

**Engine.** The hard part is not mine. Layout parsing, circuit extraction, and
the switch-level simulator are the C++ engine from
[Tiny Tapeout Explorer](https://github.com/znah/tiny_explorer) by Alexander
Mordvintsev, compiled unmodified to a 260 KB WebAssembly file. It turns a GDS
or OASIS layout into a list of transistors and wires, then simulates them one
wave of switching at a time.

**Worker.** The engine runs in a Web Worker behind a small typed protocol.
Every request gets exactly one answer, and simulation frames are pushed about
60 times a second. The worker also records waveforms, answers "which
transistors touch this wire", and works out which standard cell each placed
gate is.

**Renderer.** A WebGL2 renderer draws every rectangle of the layout as one
instanced box, extruded to its layer's height. Wire state lives in a small
texture indexed by net, so a simulation frame costs one texture upload rather
than a geometry rebuild. Picking a wire is a ray against each layer's top
face.

**App.** Next.js, TypeScript, Tailwind, shadcn/ui, and a Zustand store that is
the only thing allowed to talk to the engine. The directory page reads the
public Tiny Tapeout index for shuttles, projects, and pin descriptions.

The full protocol, and how the original viewer worked before the rewrite, is
in [`ARCHITECTURE.md`](ARCHITECTURE.md).

## Where things stand

| Area | State |
|---|---|
| Directory | Every shuttle and project, search across all of them, live demo on the landing page, open a local file |
| Viewer | 2D and 3D, layer toggles and presets, hover and click to identify wires, shareable view links |
| Simulation | Run, step, restart, speed control, automatic clock, VGA screen capture |
| Tracing | Wire inspector with the wires that switch it, zoom to wire, waveform panel |
| Cells | Lists the logic gates a chip is built from and highlights every copy |
| Input pad | Author-labelled buttons for the input pins. Lightly tested |
| Processes | SkyWater 130 nm, GlobalFoundries 180 nm, and IHP 130 nm work. IHP CMOS shuttles do not |
| Compressed layouts | Plain and gzipped files work. Brotli (`.gds.br`) is not supported yet |
| Speed | Around 30 thousand clock ticks a second, against 25 million on the real chip. One VGA frame takes several seconds |
| Tests | None yet |

## Repository map

```text
tapescope/
├── app/                     the Next.js app
│   ├── src/engine/          worker, typed client, WebGL renderer, layer table
│   ├── src/components/      directory, viewer, panels, shadcn/ui primitives
│   ├── src/state/           the Zustand store
│   ├── src/lib/             Tiny Tapeout index client, cell descriptions
│   └── public/engine/       the compiled engine served to the browser
├── engine/explorer.wasm     the compiled engine (same file as above)
├── scripts/build-wasm.sh    rebuilds the engine from the upstream sources
├── docs/media/              images used in this README
├── ARCHITECTURE.md          worker protocol, renderer, simulation
└── NOTICE                   third-party credits
```

## Run it

```bash
cd app
pnpm install
pnpm dev
```

The compiled engine is checked in, so that is all you need.

**Rebuilding the engine.** Only if you want to recompile `explorer.wasm`
yourself. It needs [Zig](https://ziglang.org).

```bash
git clone --recurse-submodules --depth 1 https://github.com/znah/tiny_explorer vendor/tiny_explorer
./scripts/build-wasm.sh
```

The upstream `build.zig` does not run on Zig 0.17, so the script calls the
compiler directly with the same flags.

## Built on

- [znah/tiny_explorer](https://github.com/znah/tiny_explorer): the engine, and
  the viewer this started as a new front end for.
- [Tiny Tapeout](https://tinytapeout.com): the chips, the project index, and
  the layout renders used for the directory previews.
- [gdstk](https://github.com/heitzmann/gdstk): GDSII and OASIS parsing inside
  the engine.

## Licenses

| Part | License |
|---|---|
| The engine (`explorer.wasm`) | [Apache-2.0](https://github.com/znah/tiny_explorer/blob/main/LICENSE), from Tiny Tapeout Explorer. Details in [`NOTICE`](NOTICE) |
| Tapescope's own code | Not chosen yet |
