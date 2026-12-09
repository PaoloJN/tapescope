'use client';

import { ActivityIcon, ScanSearchIcon, XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { wireTitle } from '@/components/wire-tooltip';
import { viewerCommand } from '@/components/layout-viewer';
import { pinLabel } from '@/lib/tinytapeout';
import { cn } from '@/lib/utils';
import { useStore } from '@/state/store';

const SHOWN = 10;

/** Details of the selected wire, and the wires it talks to through transistors. */
export default function WireInspector() {
  const selected = useStore((s) => s.selectedWire);
  const names = useStore((s) => s.wireNames);
  const pinout = useStore((s) => s.design?.pinout);
  const connections = useStore((s) => s.connections);
  const watching = useStore((s) => s.selectedWire !== null && s.watched.includes(s.selectedWire));
  const value = useStore((s) => (s.selectedWire === null ? 0 : (s.wireData?.[s.selectedWire] ?? 0) & 1)) as 0 | 1;
  if (selected === null) return null;

  const { setWire, selectWire, toggleWatch } = useStore.getState();
  const name = wireTitle(names, selected);
  const described = names[selected] ? pinLabel(pinout, names[selected]) : undefined;
  const isPower = selected <= 1;

  return (
    <div className="bg-background text-muted-foreground w-full max-w-2xl rounded-md border px-3 py-2">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-foreground truncate font-mono text-sm">
            {name}
            {described && <span className="text-muted-foreground font-sans"> · {described}</span>}
          </div>
          <div className="text-xs">
            {isPower ? 'Supply rail, shared by the whole chip' : `Currently at ${value}. The rest of the chip is dimmed.`}
          </div>
        </div>
        {!isPower && (
          <>
            <Button variant="outline" size="sm" title="Force this wire to the other value" onClick={() => setWire(selected, value ? 0 : 1)}>
              Set to {value ? 0 : 1}
            </Button>
            <Button
              variant="outline"
              size="sm"
              aria-pressed={watching}
              className={cn(watching && 'bg-accent text-accent-foreground')}
              title="Show this wire’s history in the waveform panel"
              onClick={() => toggleWatch(selected)}
            >
              <ActivityIcon />
              {watching ? 'Watching' : 'Watch'}
            </Button>
          </>
        )}
        <Button variant="outline" size="sm" onClick={() => viewerCommand('focus')}>
          <ScanSearchIcon />
          Zoom to it
        </Button>
        <Button variant="ghost" size="icon" className="size-8" aria-label="Clear selection" onClick={() => selectWire(selected)}>
          <XIcon />
        </Button>
      </div>

      {!isPower && connections?.wire === selected && (
        <div className="mt-2 grid gap-1.5 border-t pt-2 text-xs">
          <Neighbours
            title="Switched by"
            hint={`${connections.transistorsOn} transistors sit on this wire; these wires turn them on and off`}
            wires={connections.controlledBy}
          />
          <Neighbours
            title="Gets its value from"
            hint="The other side of those transistors"
            wires={connections.connectsTo}
          />
          <Neighbours
            title="Switches"
            hint={`This wire is the gate of ${connections.transistorsGated} transistors, which drive these wires`}
            wires={connections.controls}
          />
        </div>
      )}
    </div>
  );
}

function Neighbours({ title, hint, wires }: { title: string; hint: string; wires: number[] }) {
  const names = useStore((s) => s.wireNames);
  const wireData = useStore((s) => s.wireData);
  const selectWire = useStore((s) => s.selectWire);
  if (wires.length === 0) return null;
  return (
    <div className="flex items-baseline gap-2">
      <span className="w-28 shrink-0" title={hint}>
        {title}
      </span>
      <span className="flex flex-wrap gap-1">
        {wires.slice(0, SHOWN).map((wire) => {
          const high = ((wireData?.[wire] ?? 0) & 1) === 1;
          return (
            <button
              key={wire}
              type="button"
              onClick={() => selectWire(wire)}
              title={`Go to ${wireTitle(names, wire)} (at ${high ? 1 : 0})`}
              className={cn(
                'hover:border-ring focus-visible:ring-ring/50 rounded-sm border px-1.5 font-mono leading-5 outline-none focus-visible:ring-[3px]',
                high ? 'border-amber-300/40 bg-amber-300/15 text-amber-200' : 'border-input text-foreground',
              )}
            >
              {names[wire] ?? `#${wire}`}
            </button>
          );
        })}
        {wires.length > SHOWN && <span className="leading-5">and {wires.length - SHOWN} more</span>}
      </span>
    </div>
  );
}
