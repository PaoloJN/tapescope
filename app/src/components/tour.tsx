'use client';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useStore } from '@/state/store';

export const TOUR_KEY = 'tapescope:tour-seen';

const STEPS: { title: string; body: string; place: string }[] = [
  {
    title: 'This is a real chip',
    body: 'Every coloured shape is a strip of metal or silicon that was actually manufactured. Drag to move around, scroll to zoom, and right-drag to tilt and rotate.',
    place: 'top-24 left-1/2 -translate-x-1/2',
  },
  {
    title: 'Peel it apart',
    body: 'A chip is a stack of layers: transistors at the bottom, wiring above. Switch layers off here, or open Cells to see which logic gates it is built from.',
    place: 'top-28 left-[18rem]',
  },
  {
    title: 'Switch it on',
    body: 'Press Run to simulate the chip’s transistors. Wires carrying a 1 light up, and if the chip drives a screen you’ll see the picture appear line by line.',
    place: 'top-16 right-[19.5rem]',
  },
  {
    title: 'Follow a wire',
    body: 'Click any wire to trace it across the chip and see which wires switch it. Press Watch to plot its history down here.',
    place: 'bottom-28 left-1/2 -translate-x-1/2',
  },
];

/** A short first-visit walkthrough. Replay it from the ? button in the toolbar. */
export default function Tour() {
  const step = useStore((s) => s.tourStep);
  const ready = useStore((s) => s.status === 'ready');
  const setStep = useStore((s) => s.setTourStep);
  if (step === null || !ready) return null;
  const current = STEPS[step];
  const last = step === STEPS.length - 1;

  return (
    <div className={cn('absolute z-30 w-80', current.place)} role="dialog" aria-label="Quick tour">
      <div className="bg-popover text-popover-foreground rounded-md border p-4 shadow-lg">
        <div className="text-muted-foreground text-xs tabular-nums">
          {step + 1} of {STEPS.length}
        </div>
        <div className="mt-1 text-sm font-semibold">{current.title}</div>
        <p className="text-muted-foreground mt-1 text-sm text-pretty">{current.body}</p>
        <div className="mt-3 flex items-center justify-between">
          <Button variant="ghost" size="sm" className="-ml-2" onClick={() => setStep(null)}>
            Skip
          </Button>
          <div className="flex gap-2">
            {step > 0 && (
              <Button variant="outline" size="sm" onClick={() => setStep(step - 1)}>
                Back
              </Button>
            )}
            <Button size="sm" onClick={() => setStep(last ? null : step + 1)} autoFocus>
              {last ? 'Done' : 'Next'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
