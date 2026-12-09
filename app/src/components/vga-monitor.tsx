'use client';

import { useEffect, useRef } from 'react';
import { Maximize2Icon, Minimize2Icon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { VgaFrame } from '@/engine';
import { useStore } from '@/state/store';

/** Paint a captured VGA frame onto a canvas, resizing the canvas to the frame. */
export function drawVga(canvas: HTMLCanvasElement, vga: VgaFrame | null) {
  const context = canvas.getContext('2d');
  if (!context) return;
  if (!vga || vga.width <= 0 || vga.height <= 0) {
    context.clearRect(0, 0, canvas.width, canvas.height);
    return;
  }
  if (canvas.width !== vga.width || canvas.height !== vga.height) {
    canvas.width = vga.width;
    canvas.height = vga.height;
  }
  const image = context.createImageData(vga.width, vga.height);
  const out = image.data;
  for (let y = 0; y < vga.height; y++) {
    let src = y * vga.stride * 3;
    let dst = y * vga.width * 4;
    for (let x = 0; x < vga.width; x++) {
      out[dst++] = vga.pixels[src++];
      out[dst++] = vga.pixels[src++];
      out[dst++] = vga.pixels[src++];
      out[dst++] = 255;
    }
  }
  context.putImageData(image, 0, 0);
}

/** Whatever the chip has drawn so far on its VGA pins, as the engine captured it. */
export function VgaScreen({ className }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const vga = useStore((s) => s.vga);

  useEffect(() => {
    if (canvasRef.current) drawVga(canvasRef.current, vga);
  }, [vga]);

  return <canvas ref={canvasRef} className={className} />;
}

export function VgaCaption() {
  const vga = useStore((s) => s.vga);
  const running = useStore((s) => s.running);
  if (!vga) return <span>{running ? 'Waiting for the first pixels…' : 'Press Run to start drawing'}</span>;
  // A full frame is `height` lines; the beam's line number is how far along it is.
  const percent = Math.min(100, Math.round((vga.rayY / Math.max(vga.height, 1)) * 100));
  return <span className="tabular-nums">Drawing line {vga.rayY} of {vga.height} · {percent}%</span>;
}

/** The screen as it sits in the simulation panel. */
export default function VgaMonitor() {
  const expanded = useStore((s) => s.vgaExpanded);
  const setExpanded = useStore((s) => s.setVgaExpanded);
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-xs">
        <span className="text-foreground font-medium">Screen the chip is driving</span>
        <Button
          variant="ghost"
          size="icon"
          className="size-6"
          onClick={() => setExpanded(!expanded)}
          aria-label={expanded ? 'Shrink the screen' : 'Enlarge the screen'}
          title={expanded ? 'Shrink' : 'Enlarge'}
        >
          {expanded ? <Minimize2Icon /> : <Maximize2Icon />}
        </Button>
      </div>
      {!expanded && <VgaScreen className="aspect-[4/3] w-full rounded-sm border bg-black" />}
      <div className="mt-1 text-xs">
        <VgaCaption />
      </div>
    </div>
  );
}

/** The enlarged screen, floating beside the simulation panel. */
export function VgaWindow() {
  const expanded = useStore((s) => s.vgaExpanded);
  const hasVga = useStore((s) => s.hasVga && s.status === 'ready');
  if (!expanded || !hasVga) return null;
  return (
    <div className="absolute top-20 right-[19.5rem] w-[min(36rem,calc(100vw-38rem))]">
      <div className="bg-background rounded-md border p-2">
        <VgaScreen className="aspect-[4/3] w-full rounded-sm bg-black" />
      </div>
    </div>
  );
}
