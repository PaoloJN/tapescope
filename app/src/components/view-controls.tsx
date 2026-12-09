'use client';

import { useState } from 'react';
import { ActivityIcon, CheckIcon, CircleHelpIcon, LinkIcon, MinusIcon, PlusIcon, ScanIcon, ZapIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Toggle } from '@/components/ui/toggle';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { viewerCamera, viewerCommand } from '@/components/layout-viewer';
import { useStore } from '@/state/store';

/** The current page address plus everything needed to restore this exact view. */
function shareLink(): string {
  const state = useStore.getState();
  const url = new URL(window.location.href);
  for (const key of ['w', 'l', 'v', 'live', 'c', 'cell']) url.searchParams.delete(key);
  const camera = viewerCamera.get();
  if (camera) url.searchParams.set('c', camera.join(','));
  url.searchParams.set('l', [...state.visibleLayers].sort((a, b) => a - b).join(','));
  if (state.tilted) url.searchParams.set('v', '3d');
  if (state.showSignals) url.searchParams.set('live', '1');
  if (state.selectedWire !== null) url.searchParams.set('w', String(state.selectedWire));
  if (state.selectedCell !== null) url.searchParams.set('cell', String(state.selectedCell));
  return url.href;
}

export default function ViewControls() {
  const [copied, setCopied] = useState(false);
  const canShare = useStore((s) => !!s.design && !s.design.filename);
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareLink());
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard access can be refused; leave the button as it was.
    }
  };

  const ready = useStore((s) => s.status === 'ready');
  const tilted = useStore((s) => s.tilted);
  const showSignals = useStore((s) => s.showSignals);
  const showPower = useStore((s) => s.showPower);
  const { setTilted, setShowSignals, setShowPower } = useStore.getState();

  return (
    <div className="absolute top-4 left-1/2 -translate-x-1/2">
      <div className="bg-background text-muted-foreground rounded-md border p-2">
        <div className="flex gap-2">
          <ToggleGroup
            variant="outline"
            type="single"
            value={tilted ? '3d' : '2d'}
            onValueChange={(value) => value && setTilted(value === '3d')}
            disabled={!ready}
          >
            <ToggleGroupItem value="2d" className="px-3" title="Look straight down (2)">
              Flat
            </ToggleGroupItem>
            <ToggleGroupItem value="3d" className="px-3" title="Tilt to see the layers stacked (3)">
              3D
            </ToggleGroupItem>
          </ToggleGroup>

          <Toggle
            variant="outline"
            className="px-3"
            pressed={showSignals}
            onPressedChange={setShowSignals}
            disabled={!ready}
            title="Light up wires that are at 1 instead of colouring by layer (L)"
          >
            <ActivityIcon />
            Live signals
          </Toggle>
          <Toggle
            variant="outline"
            className="px-3"
            pressed={showPower}
            onPressedChange={setShowPower}
            disabled={!ready}
            title="Show the power and ground rails"
          >
            <ZapIcon />
            Power rails
          </Toggle>

          <div className="flex">
            <Button variant="outline" size="icon" className="rounded-r-none" title="Zoom out" aria-label="Zoom out" disabled={!ready} onClick={() => viewerCommand('zoom-out')}>
              <MinusIcon />
            </Button>
            <Button variant="outline" size="icon" className="rounded-l-none border-l-0" title="Zoom in" aria-label="Zoom in" disabled={!ready} onClick={() => viewerCommand('zoom-in')}>
              <PlusIcon />
            </Button>
          </div>
          <Button variant="outline" className="px-3" title="Fit the whole chip on screen (F)" disabled={!ready} onClick={() => viewerCommand('reset')}>
            <ScanIcon />
            Fit
          </Button>
          {canShare && (
            <Button variant="outline" className="px-3" title="Copy a link that opens this chip with this exact view, selection and layers" disabled={!ready} onClick={copyLink}>
              {copied ? <CheckIcon /> : <LinkIcon />}
              {copied ? 'Copied' : 'Share view'}
            </Button>
          )}
          <Button variant="outline" size="icon" title="Show the quick tour" aria-label="Show the quick tour" disabled={!ready} onClick={() => useStore.getState().setTourStep(0)}>
            <CircleHelpIcon />
          </Button>
        </div>
      </div>
    </div>
  );
}
