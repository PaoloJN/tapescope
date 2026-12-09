'use client';

import { LAYER_STYLES } from '@/engine/layers';
import { useStore } from '@/state/store';

export function wireTitle(names: Record<number, string>, id: number): string {
  return names[id] ?? `Unnamed wire #${id}`;
}

/** Follows the pointer and names the wire under it. */
export default function WireTooltip() {
  const hover = useStore((s) => s.hover);
  const names = useStore((s) => s.wireNames);
  const value = useStore((s) => (s.hover ? (s.wireData?.[s.hover.net] ?? 0) & 1 : 0));
  if (!hover) return null;

  return (
    <div
      className="bg-popover text-popover-foreground !pointer-events-none absolute z-20 rounded-md border px-2 py-1 text-xs whitespace-nowrap shadow-md"
      style={{ left: hover.x + 14, top: hover.y + 14 }}
    >
      <span className="font-mono">{wireTitle(names, hover.net)}</span>
      <span className="text-muted-foreground">
        {' · '}
        {LAYER_STYLES[hover.layer]?.label ?? 'layer'}
        {hover.net > 1 && ` · at ${value}`}
      </span>
    </div>
  );
}
