# Tapescope

Look inside real chips and watch them run. Tapescope opens any design manufactured through
[Tiny Tapeout](https://tinytapeout.com), shows its layers in 2D or 3D, and simulates its actual
transistors in the browser.

Built by [Paolo Nessim](https://paolonessim.com). The layout parser, circuit extractor and
simulator are the engine from [Tiny Tapeout Explorer](https://github.com/znah/tiny_explorer) by
Alexander Mordvintsev (Apache-2.0); see [NOTICE](NOTICE).

## What it does

- **Directory:** every Tiny Tapeout shuttle and project, searchable across all shuttles, with a
  live chip running on the landing page. You can also open your own GDS or OASIS file.
- **Viewer:** flat or 3D view, layer toggles and presets, a browser of the logic gates the chip is
  built from, and links that restore an exact view.
- **Simulation:** run, step or restart the chip; wires light up as they carry a 1, and chips that
  drive a VGA screen show their picture as it is drawn.
- **Tracing:** hover or click any wire to identify it, hop to the wires that switch it, and plot
  its history in the waveform panel.

## Run it

```bash
cd app
pnpm install
pnpm dev
```

The compiled engine is checked in, so nothing else is needed.

## Rebuild the engine

Only needed if you want to recompile `explorer.wasm` from source. Requires [Zig](https://ziglang.org).

```bash
git clone --recurse-submodules --depth 1 https://github.com/znah/tiny_explorer vendor/tiny_explorer
./scripts/build-wasm.sh
```

How the pieces fit together is in [ARCHITECTURE.md](ARCHITECTURE.md).
