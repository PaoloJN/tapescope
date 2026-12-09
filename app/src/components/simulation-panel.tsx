'use client';

import { useMemo, useState } from 'react';
import { PauseIcon, PlayIcon, RotateCcwIcon, SearchIcon, StepForwardIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { Slider } from '@/components/ui/slider';
import InputPad from '@/components/input-pad';
import VgaMonitor, { VgaWindow } from '@/components/vga-monitor';
import { pinLabel } from '@/lib/tinytapeout';
import { cn } from '@/lib/utils';
import { useStore } from '@/state/store';

const INPUT_PATTERN = /^(clk|rst_n|ena|ui_in\[\d+\]|uio_in\[\d+\])$/i;
const BUILT_IN: Record<string, string> = {
  clk: 'Clock',
  rst_n: 'Reset (0 = held in reset)',
  ena: 'Enable',
};
const number = new Intl.NumberFormat('en');
const collator = new Intl.Collator('en', { numeric: true });

function speedLabel(speed: number): string {
  if (speed >= 100) return 'Full speed';
  const perSecond = Math.pow(10, ((speed - 1) / 98) * 4);
  const rounded = perSecond < 10 ? Math.round(perSecond * 10) / 10 : Math.round(perSecond);
  return `${number.format(rounded)} steps/s`;
}

function rateLabel(hz: number): string {
  if (hz >= 1e6) return `${(hz / 1e6).toFixed(hz >= 1e7 ? 0 : 1)} MHz`;
  if (hz >= 1000) return `${(hz / 1000).toFixed(hz >= 10000 ? 0 : 1)} kHz`;
  return `${Math.round(hz)} Hz`;
}

export default function SimulationPanel() {
  const ready = useStore((s) => s.status === 'ready');
  const wires = useStore((s) => s.wires);
  const wireData = useStore((s) => s.wireData);
  const settled = useStore((s) => s.settled);
  const stats = useStore((s) => s.stats);
  const hasVga = useStore((s) => s.hasVga);
  const clockWire = useStore((s) => s.clockWire);
  const clockTicks = useStore((s) => s.clockTicks);
  const clockRate = useStore((s) => s.clockRate);
  const running = useStore((s) => s.running);
  const speed = useStore((s) => s.speed);
  const autoClock = useStore((s) => s.autoClock);
  const showSignals = useStore((s) => s.showSignals);
  const selectedWire = useStore((s) => s.selectedWire);
  const pinout = useStore((s) => s.design?.pinout);
  const realClockHz = useStore((s) => s.design?.clockHz);
  const { setRunning, setSpeed, setAutoClock, step, restart, selectWire, setWire } = useStore.getState();
  const [filter, setFilter] = useState('');

  // Power and ground are always wires 1 and 0; they are not interesting as signals.
  const { inputs, others } = useMemo(() => {
    const seen = new Set<number>();
    const needle = filter.trim().toLowerCase();
    const unique = wires
      .filter((w) => w.id > 1 && !seen.has(w.id) && seen.add(w.id))
      .map((w) => ({ ...w, note: BUILT_IN[w.name.toLowerCase()] ?? pinLabel(pinout, w.name) }))
      .filter((w) => !needle || w.name.toLowerCase().includes(needle) || w.note?.toLowerCase().includes(needle))
      .sort((a, b) => collator.compare(a.name, b.name));
    return {
      inputs: unique.filter((w) => INPUT_PATTERN.test(w.name)),
      others: unique.filter((w) => !INPUT_PATTERN.test(w.name)),
    };
  }, [wires, pinout, filter]);

  if (!ready) return null;

  const value = (id: number) => ((wireData?.[id] ?? 0) & 1) as 0 | 1;
  const status = running ? 'Running' : settled ? 'Paused' : 'Mid-step';
  const hasSignals = inputs.length + others.length > 0 || filter !== '';

  return (
    <>
      <VgaWindow />
      <div className="absolute top-4 right-4 flex max-h-[calc(100dvh-2rem)] w-72 flex-col">
        <div className="bg-background text-muted-foreground flex min-h-0 flex-col rounded-md border">
          <div className="p-3 pb-2">
            <div className="flex items-center justify-between">
              <div className="text-foreground text-sm font-semibold">Run the chip</div>
              <div className="flex items-center gap-1.5 text-xs">
                <span
                  className={cn(
                    'size-1.5 rounded-full',
                    running ? 'animate-pulse bg-emerald-400' : settled ? 'bg-muted-foreground' : 'bg-amber-400',
                  )}
                />
                {status}
              </div>
            </div>
            <p className="mt-1 text-xs">
              This simulates the chip’s {stats ? number.format(stats.fets) : ''} real transistors, switch by switch.
            </p>
          </div>

          <div className="flex flex-col gap-3 px-3 pb-3">
            <div className="flex gap-2">
              <Button
                variant={running ? 'outline' : 'default'}
                size="sm"
                className="flex-1"
                title="Space"
                onClick={() => setRunning(!running)}
              >
                {running ? <PauseIcon /> : <PlayIcon />}
                {running ? 'Pause' : 'Run'}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={running}
                onClick={step}
                title="Let signals travel one step further. Once everything is stable, this ticks the clock. (S)"
              >
                <StepForwardIcon />
                Step
              </Button>
              <Button variant="outline" size="sm" onClick={restart} title="Switch the chip off and on again">
                <RotateCcwIcon />
                Restart
              </Button>
            </div>

            <div>
              <div className="mb-2 flex justify-between text-xs">
                <span>Speed</span>
                <span className="tabular-nums">{speedLabel(speed)}</span>
              </div>
              <Slider min={1} max={100} step={1} value={[speed]} onValueChange={([v]) => setSpeed(v)} aria-label="Speed" />
            </div>

            {clockWire !== -1 && (
              <div>
                <label className="text-foreground flex cursor-pointer items-center gap-2 text-sm">
                  <Checkbox checked={autoClock} onCheckedChange={(checked) => setAutoClock(checked === true)} />
                  Tick the clock for me
                </label>
                <div className="mt-1.5 flex justify-between text-xs tabular-nums">
                  <span>{number.format(clockTicks)} clock ticks</span>
                  <span>
                    {running && clockRate > 0 ? `${rateLabel(clockRate)} here` : ''}
                    {running && clockRate > 0 && realClockHz ? ` · ${rateLabel(realClockHz)} on the real chip` : ''}
                  </span>
                </div>
              </div>
            )}

            {showSignals && (
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                <Swatch color="#f5d27a" label="at 1" />
                <Swatch color="#16283a" label="at 0" />
                <Swatch color="#fff7d6" label="just changed" />
              </div>
            )}

            {hasVga && <VgaMonitor />}
            <InputPad />
          </div>

          {hasSignals && (
            <>
              <Separator />
              <div className="px-3 pt-2.5">
                <div className="text-foreground text-xs font-medium">Pins</div>
                <p className="text-xs">Click a name to find it on the chip. Click an input’s value to change it.</p>
                <div className="relative mt-2">
                  <SearchIcon className="pointer-events-none absolute top-2 left-2 size-3.5" />
                  <Input
                    type="search"
                    placeholder="Filter pins"
                    aria-label="Filter pins"
                    className="h-7 pl-7 text-xs"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  />
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                <div className="p-2">
                  <SignalGroup title="Inputs">
                    {inputs.map((w) => (
                      <SignalRow
                        key={w.id}
                        name={w.name}
                        note={w.note}
                        value={value(w.id)}
                        selected={selectedWire === w.id}
                        onSelect={() => selectWire(w.id)}
                        onToggle={() => setWire(w.id, value(w.id) ? 0 : 1)}
                      />
                    ))}
                  </SignalGroup>
                  <SignalGroup title="Outputs">
                    {others.map((w) => (
                      <SignalRow
                        key={w.id}
                        name={w.name}
                        note={w.note}
                        value={value(w.id)}
                        selected={selectedWire === w.id}
                        onSelect={() => selectWire(w.id)}
                      />
                    ))}
                  </SignalGroup>
                  {inputs.length + others.length === 0 && <p className="px-1 text-xs">No pin matches “{filter}”.</p>}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

function Swatch({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="size-2.5 rounded-[3px] border border-white/20" style={{ background: color }} />
      {label}
    </span>
  );
}

function SignalGroup({ title, children }: { title: string; children: React.ReactNode[] }) {
  if (children.length === 0) return null;
  return (
    <div className="mb-2 last:mb-0">
      <div className="px-1 pb-1 text-xs font-medium">{title}</div>
      <ul>{children}</ul>
    </div>
  );
}

function SignalRow({
  name,
  note,
  value,
  selected,
  onSelect,
  onToggle,
}: {
  name: string;
  note?: string;
  value: 0 | 1;
  selected: boolean;
  onSelect: () => void;
  onToggle?: () => void;
}) {
  const pill = cn(
    'w-7 shrink-0 rounded-sm border text-center font-mono text-xs leading-5 tabular-nums',
    value ? 'border-amber-300/40 bg-amber-300/15 text-amber-200' : 'border-input text-muted-foreground',
  );
  return (
    <li
      className={cn(
        'hover:bg-accent/50 flex h-7 items-center gap-2 rounded-sm pr-1',
        selected && 'bg-accent text-accent-foreground',
      )}
    >
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        title="Find this wire on the chip"
        className="focus-visible:ring-ring/50 flex h-full min-w-0 flex-1 items-baseline gap-2 rounded-sm px-1 text-left outline-none focus-visible:ring-[3px]"
      >
        <span className="text-foreground shrink-0 font-mono text-xs">{name}</span>
        {note && <span className="truncate text-xs">{note}</span>}
      </button>
      {onToggle ? (
        <button
          type="button"
          onClick={onToggle}
          aria-label={`${name} is ${value}, change it to ${value ? 0 : 1}`}
          className={cn(pill, 'hover:border-ring focus-visible:ring-ring/50 cursor-pointer outline-none focus-visible:ring-[3px]')}
        >
          {value}
        </button>
      ) : (
        <span className={pill}>{value}</span>
      )}
    </li>
  );
}
