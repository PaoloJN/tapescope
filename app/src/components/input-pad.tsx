'use client';

import { useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { pinLabel } from '@/lib/tinytapeout';
import { cn } from '@/lib/utils';
import { useStore } from '@/state/store';

/**
 * The chip's input pins as buttons, labelled the way its author described
 * them. Hold a button to press it, or switch to latching to leave pins set.
 */
export default function InputPad() {
  const wires = useStore((s) => s.wires);
  const pinout = useStore((s) => s.design?.pinout);
  const wireData = useStore((s) => s.wireData);
  const setWire = useStore((s) => s.setWire);
  const [latch, setLatch] = useState(false);

  const seen = new Set<number>();
  const buttons = wires
    .filter((w) => /^ui_in\[\d\]$/.test(w.name) && !seen.has(w.id) && seen.add(w.id))
    .map((w) => ({ ...w, label: pinLabel(pinout, w.name) }))
    .filter((w) => w.label)
    .sort((a, b) => a.name.localeCompare(b.name));
  if (buttons.length === 0) return null;

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-xs">
        <span className="text-foreground font-medium">Controls</span>
        <label className="flex cursor-pointer items-center gap-1.5">
          <Checkbox checked={latch} onCheckedChange={(checked) => setLatch(checked === true)} className="size-3.5" />
          Stay pressed
        </label>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {buttons.map((button) => {
          const pressed = ((wireData?.[button.id] ?? 0) & 1) === 1;
          const release = () => !latch && pressed && setWire(button.id, 0);
          return (
            <button
              key={button.id}
              type="button"
              aria-pressed={pressed}
              title={`${button.name}: ${latch ? 'click to toggle' : 'hold to press'}`}
              onPointerDown={() => setWire(button.id, latch ? (pressed ? 0 : 1) : 1)}
              onPointerUp={release}
              onPointerLeave={release}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && !e.repeat && setWire(button.id, latch ? (pressed ? 0 : 1) : 1)}
              onKeyUp={(e) => (e.key === 'Enter' || e.key === ' ') && release()}
              className={cn(
                'focus-visible:ring-ring/50 truncate rounded-md border px-2 py-1.5 text-xs outline-none select-none focus-visible:ring-[3px]',
                pressed
                  ? 'border-amber-300/50 bg-amber-300/15 text-amber-100'
                  : 'border-input text-foreground hover:bg-accent/50',
              )}
            >
              {button.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
