'use client';

import { useEffect, useRef } from 'react';
import { ChevronDownIcon, XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { wireTitle } from '@/components/wire-tooltip';
import { cn } from '@/lib/utils';
import { useStore } from '@/state/store';

const ROW = 22;

/** A logic analyser: the recent history of the watched wires, newest on the right. */
export default function WaveformPanel() {
  const watched = useStore((s) => s.watched);
  const trace = useStore((s) => s.trace);
  const names = useStore((s) => s.wireNames);
  const selected = useStore((s) => s.selectedWire);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { toggleWatch, selectWire, setShowWaveforms } = useStore.getState();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = watched.length * ROW;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    const context = canvas.getContext('2d');
    if (!context) return;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    if (!trace || trace.length === 0) return;

    // Samples are right-aligned so new ones enter from the right edge.
    const step = width / 256;
    const x0 = width - trace.length * step;
    watched.forEach((wire, row) => {
      const source = trace.wires.indexOf(wire);
      if (source === -1) return;
      const top = row * ROW + 4;
      const bottom = (row + 1) * ROW - 4;
      const base = source * trace.length;
      // Fill under the high stretches, then stroke the edge on top.
      context.fillStyle = 'rgba(245, 210, 122, 0.14)';
      for (let i = 0; i < trace.length; i++) {
        if (trace.samples[base + i]) context.fillRect(x0 + i * step, top, step + 0.5, bottom - top);
      }
      context.beginPath();
      context.strokeStyle = '#f5d27a';
      context.lineWidth = 1.25;
      for (let i = 0; i < trace.length; i++) {
        const y = trace.samples[base + i] ? top : bottom;
        const x = x0 + i * step;
        if (i === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
        context.lineTo(x + step, y);
      }
      context.stroke();
    });
  }, [trace, watched]);

  return (
    <div className="bg-background text-muted-foreground w-full max-w-2xl rounded-md border">
      <div className="flex items-center justify-between py-1 pr-1 pl-3">
        <div className="text-xs">
          <span className="text-foreground font-medium">Waveforms</span>
          {' · '}
          {watched.length === 0
            ? 'select a wire and press Watch to follow it here'
            : `last ${trace?.length ?? 0} clock edges, newest on the right`}
        </div>
        <Button variant="ghost" size="icon" className="size-6" aria-label="Hide waveforms" title="Hide" onClick={() => setShowWaveforms(false)}>
          <ChevronDownIcon />
        </Button>
      </div>
      {watched.length > 0 && (
        <div className="flex max-h-40 overflow-y-auto border-t">
          <ul className="w-36 shrink-0 border-r">
            {watched.map((wire) => (
              <li key={wire} className={cn('group flex items-center', selected === wire && 'bg-accent')} style={{ height: ROW }}>
                <button
                  type="button"
                  onClick={() => selectWire(wire)}
                  title="Find this wire on the chip"
                  className="text-foreground focus-visible:ring-ring/50 h-full min-w-0 flex-1 truncate px-2 text-left font-mono text-xs outline-none focus-visible:ring-[3px]"
                >
                  {names[wire] ?? `#${wire}`}
                </button>
                <button
                  type="button"
                  onClick={() => toggleWatch(wire)}
                  aria-label={`Stop watching ${wireTitle(names, wire)}`}
                  className="hover:text-foreground focus-visible:ring-ring/50 hidden h-full px-1 outline-none group-hover:block focus-visible:block focus-visible:ring-[3px]"
                >
                  <XIcon className="size-3" />
                </button>
              </li>
            ))}
          </ul>
          <canvas ref={canvasRef} className="min-w-0 flex-1" style={{ height: watched.length * ROW }} />
        </div>
      )}
    </div>
  );
}
