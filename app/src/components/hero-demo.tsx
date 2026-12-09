'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRightIcon } from 'lucide-react';
import { EngineClient } from '@/engine';
import { CELLS_LAYER } from '@/engine/layers';
import { LayoutRenderer } from '@/engine/renderer';
import { drawVga } from '@/components/vga-monitor';
import { chipHref } from '@/lib/tinytapeout';

const DEMO = {
  shuttle: 'tt09',
  macro: 'tt_um_znah_vga_ca',
  name: 'Cellular automaton, by Alexander Mordvintsev',
  url: 'https://raw.githubusercontent.com/TinyTapeout/tinytapeout-09/main/projects/tt_um_znah_vga_ca/tt_um_znah_vga_ca.gds',
};
const number = new Intl.NumberFormat('en');

/**
 * A real chip, running on the landing page: its own engine and renderer, no
 * controls. Clicking it opens the same chip in the full viewer.
 */
export default function HeroDemo() {
  const chipRef = useRef<HTMLCanvasElement>(null);
  const screenRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<{ state: 'loading' | 'failed' } | { state: 'running'; transistors: number }>({
    state: 'loading',
  });

  useEffect(() => {
    const canvas = chipRef.current;
    if (!canvas) return;
    let renderer: LayoutRenderer;
    try {
      renderer = new LayoutRenderer(canvas, { interactive: false, padding: { x: 24, y: 32 } });
    } catch {
      // No WebGL2: hide the demo. Deferred so the effect itself stays free of state updates.
      queueMicrotask(() => setStatus({ state: 'failed' }));
      return;
    }
    const engine = new EngineClient();
    let disposed = false;

    engine.on('state', (state) => renderer.setWireData(state.wireData));
    engine.on('vga', (vga) => screenRef.current && drawVga(screenRef.current, vga));

    engine
      .load(DEMO.url)
      .then(async (design) => {
        if (disposed) return;
        const counts = renderer.setGeometry(design.rects, design.layerOffsets, design.wireCount);
        renderer.setVisibleLayers([...counts.keys()].filter((id) => id !== CELLS_LAYER));
        renderer.setOptions({ stateMix: 1 });
        renderer.setWireData(design.state.wireData);
        await engine.configure({ speed: 100, autoClock: true });
        if (!disposed) setStatus({ state: 'running', transistors: design.stats.fets });
      })
      .catch(() => !disposed && setStatus({ state: 'failed' }));

    return () => {
      disposed = true;
      engine.dispose();
      renderer.dispose();
    };
  }, []);

  if (status.state === 'failed') return null;

  const running = status.state === 'running';
  return (
    <Link
      href={chipHref(DEMO.shuttle, DEMO.macro)}
      className="group bg-background hover:border-ring focus-visible:ring-ring/50 mt-8 block overflow-hidden rounded-md border transition-colors outline-none focus-visible:ring-[3px]"
    >
      <div className="grid h-72 grid-cols-2 divide-x overflow-hidden">
        <figure className="relative">
          <canvas ref={chipRef} className="absolute inset-0 h-full w-full" />
          <figcaption className="text-muted-foreground absolute top-3 left-4 text-xs">The chip · {DEMO.name}</figcaption>
        </figure>
        <figure className="relative bg-black">
          <canvas ref={screenRef} className="absolute inset-x-6 top-9 h-[calc(100%-3.75rem)] w-[calc(100%-3rem)] object-contain" />
          <figcaption className="text-muted-foreground absolute top-3 left-4 text-xs">What it’s drawing</figcaption>
        </figure>
      </div>
      <div className="bg-background relative flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t px-4 py-2.5 text-sm">
        <div className="flex items-center gap-2">
          {running && <span className="size-1.5 animate-pulse rounded-full bg-emerald-400" />}
          <span className="text-foreground font-medium">
            {running ? 'Running right now in Tapescope' : 'Starting a chip…'}
          </span>
          <span className="text-muted-foreground">
            {status.state === 'running'
              ? `${number.format(status.transistors)} transistors · bright wires are at 1`
              : 'downloading its layout'}
          </span>
        </div>
        <span className="text-foreground inline-flex items-center gap-1 underline-offset-4 group-hover:underline">
          Open this chip <ArrowRightIcon className="size-3.5" />
        </span>
      </div>
    </Link>
  );
}
