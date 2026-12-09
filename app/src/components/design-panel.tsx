'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeftIcon, ArrowUpRightIcon, CpuIcon, ExternalLinkIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Separator } from '@/components/ui/separator';
import { Slider } from '@/components/ui/slider';
import { LAYER_STYLES, layerCss, type LayerStyle } from '@/engine/layers';
import { describeCell } from '@/lib/cells';
import { cn } from '@/lib/utils';
import { useStore } from '@/state/store';

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

const PRESETS: { label: string; title: string; groups: LayerStyle['group'][] | null }[] = [
  { label: 'All', title: 'Show every layer', groups: null },
  { label: 'Wiring', title: 'Only the metal wires and the vias joining them', groups: ['Metal', 'Vias'] },
  { label: 'Transistors', title: 'Only the silicon layers that form transistors', groups: ['Devices'] },
];

export default function DesignPanel() {
  const design = useStore((s) => s.design);
  const layers = useStore((s) => s.layers);
  const visibleLayers = useStore((s) => s.visibleLayers);
  const tilted = useStore((s) => s.tilted);
  const explode = useStore((s) => s.explode);
  const cellTypes = useStore((s) => s.cellTypes);
  const selectedCell = useStore((s) => s.selectedCell);
  const selectCell = useStore((s) => s.selectCell);
  const [tab, setTab] = useState<'layers' | 'cells'>('layers');
  const showCells = tab === 'cells' && cellTypes.length > 0;
  const totalCells = cellTypes.reduce((sum, cell) => sum + cell.count, 0);
  const { toggleLayer, showOnly, setExplode } = useStore.getState();

  const applyPreset = (groups: LayerStyle['group'][] | null) =>
    showOnly(
      layers
        .map((l) => l.id)
        .filter((id) => (groups ? groups.includes(LAYER_STYLES[id]?.group) : LAYER_STYLES[id]?.group !== 'Other')),
    );

  return (
    <div className="absolute top-4 left-4 flex max-h-[calc(100dvh-2rem)] w-64 flex-col">
      <div className="bg-background text-muted-foreground flex min-h-0 flex-col rounded-md border">
        <div className="flex items-center justify-between px-3 pt-3 pb-1">
          <Link
            href="/"
            className="text-foreground focus-visible:ring-ring/50 flex items-center gap-2 rounded-sm text-sm font-semibold outline-none focus-visible:ring-[3px]"
          >
            <CpuIcon className="size-4" />
            Tapescope
          </Link>
          <a
            href="https://paolonessim.com"
            target="_blank"
            rel="noreferrer"
            title="Built by Paolo Nessim"
            className="hover:text-foreground inline-flex items-center gap-0.5 text-xs"
          >
            Paolo Nessim
            <ArrowUpRightIcon className="size-3" />
          </a>
        </div>
        <div className="p-2 pt-1">
          <Button asChild variant="ghost" size="sm" className="-ml-0.5 h-7 px-2">
            <Link href={design?.shuttleId ? `/?shuttle=${encodeURIComponent(design.shuttleId)}` : '/'}>
              <ArrowLeftIcon />
              All designs
            </Link>
          </Button>
          {design && (
            <div className="px-2 pt-1 pb-1">
              <div className="text-foreground text-sm font-semibold break-words">{design.title}</div>
              <div className="text-xs">
                {[design.author, design.shuttleName].filter(Boolean).join(' · ')}
              </div>
              {design.description && <p className="mt-1.5 line-clamp-4 text-xs">{design.description}</p>}
              {design.repo && (
                <a
                  href={design.repo}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-foreground mt-1.5 inline-flex items-center gap-1 text-xs underline"
                >
                  Source code <ExternalLinkIcon className="size-3" />
                </a>
              )}
            </div>
          )}
        </div>

        {layers.length > 0 && (
          <>
            <Separator />
            {cellTypes.length > 0 && (
              <div className="flex gap-1 px-2 pt-2">
                {(['layers', 'cells'] as const).map((name) => (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={tab === name}
                    onClick={() => setTab(name)}
                    className={cn(
                      'focus-visible:ring-ring/50 flex-1 rounded-sm py-1 text-xs font-medium outline-none focus-visible:ring-[3px]',
                      tab === name ? 'bg-accent text-foreground' : 'hover:bg-accent/50',
                    )}
                  >
                    {name === 'layers' ? 'Layers' : `Cells · ${compact.format(totalCells)}`}
                  </button>
                ))}
              </div>
            )}
            {showCells ? (
              <>
                <p className="px-3 pt-2 text-xs">
                  The chip is assembled from these ready-made logic gates. Click one to see every copy of it.
                </p>
                <div className="min-h-0 flex-1 overflow-y-auto">
                  <ul className="p-2">
                    {cellTypes
                      .map((cell, index) => ({ ...cell, index }))
                      .sort((x, y) => y.count - x.count)
                      .map((cell) => (
                        <li key={cell.index}>
                          <button
                            type="button"
                            aria-pressed={selectedCell === cell.index}
                            onClick={() => selectCell(cell.index)}
                            className={cn(
                              'hover:bg-accent/50 focus-visible:ring-ring/50 flex w-full items-baseline gap-2 rounded-sm px-1.5 py-1 text-left outline-none focus-visible:ring-[3px]',
                              selectedCell === cell.index && 'bg-accent',
                            )}
                          >
                            <span className="min-w-0 flex-1">
                              <span className="text-foreground block truncate font-mono text-xs">{cell.name}</span>
                              <span className="block truncate text-xs">{describeCell(cell.name)}</span>
                            </span>
                            <span className="text-xs tabular-nums">{compact.format(cell.count)}</span>
                          </button>
                        </li>
                      ))}
                  </ul>
                </div>
              </>
            ) : (
              <>
            <div className="px-3 pt-2.5">
              <p className="text-xs">A chip is built bottom-up. Top of the list is the top of the chip.</p>
              <div className="mt-2 flex gap-1">
                {PRESETS.map((preset) => (
                  <Button
                    key={preset.label}
                    variant="outline"
                    size="sm"
                    className="h-6 flex-1 px-0 text-xs"
                    title={preset.title}
                    onClick={() => applyPreset(preset.groups)}
                  >
                    {preset.label}
                  </Button>
                ))}
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <ul className="px-2 pb-2">
                {layers.map(({ id, rects }) => {
                  const style = LAYER_STYLES[id];
                  const label = style?.label ?? `Layer ${id}`;
                  const only = visibleLayers.length === 1 && visibleLayers[0] === id;
                  return (
                    <li key={id} className="group hover:bg-accent/50 flex h-7 items-center rounded-sm pr-1">
                      <label className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 px-1 text-sm">
                        <Checkbox checked={visibleLayers.includes(id)} onCheckedChange={() => toggleLayer(id)} />
                        <span
                          className="size-3 shrink-0 rounded-[3px] border border-white/20"
                          style={{ background: style ? layerCss(style) : undefined }}
                        />
                        <span className="text-foreground truncate">{label}</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => (only ? applyPreset(null) : showOnly([id]))}
                        aria-label={only ? 'Show all layers again' : `Show only ${label}`}
                        className="hover:text-foreground focus-visible:ring-ring/50 hidden rounded-sm px-1 text-xs outline-none group-hover:block focus-visible:block focus-visible:ring-[3px]"
                      >
                        {only ? 'all' : 'only'}
                      </button>
                      <span className="w-9 text-right text-xs tabular-nums group-hover:hidden">{compact.format(rects)}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
              </>
            )}
            {tilted && (
              <>
                <Separator />
                <div className="p-3">
                  <div className="mb-2 flex justify-between text-xs">
                    <span>Pull layers apart</span>
                    <span className="tabular-nums">{explode.toFixed(1)}×</span>
                  </div>
                  <Slider min={1} max={6} step={0.1} value={[explode]} onValueChange={([v]) => setExplode(v)} aria-label="Pull layers apart" />
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
