'use client';

import { ActivityIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import WireInspector from '@/components/wire-inspector';
import WaveformPanel from '@/components/waveform-panel';
import { useStore } from '@/state/store';

/** Everything that lives along the bottom edge, between the two side panels. */
export default function BottomDock() {
  const ready = useStore((s) => s.status === 'ready');
  const showWaveforms = useStore((s) => s.showWaveforms);
  if (!ready) return null;
  return (
    <div className="!pointer-events-none absolute right-[19.5rem] bottom-4 left-[18rem] flex flex-col items-center gap-2 [&>*]:pointer-events-auto">
      <WireInspector />
      {showWaveforms ? (
        <WaveformPanel />
      ) : (
        <Button variant="outline" size="sm" className="bg-background" onClick={() => useStore.getState().setShowWaveforms(true)}>
          <ActivityIcon />
          Waveforms
        </Button>
      )}
    </div>
  );
}
