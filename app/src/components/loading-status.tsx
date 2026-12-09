'use client';

import { Loader2Icon, TriangleAlertIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useStore } from '@/state/store';

export default function LoadingStatus() {
  const status = useStore((s) => s.status);
  const progress = useStore((s) => s.progress);
  const error = useStore((s) => s.error);
  const design = useStore((s) => s.design);
  const loadDesign = useStore((s) => s.loadDesign);

  if (status === 'loading') {
    return (
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
        <div className="bg-background text-muted-foreground flex items-center gap-3 rounded-md border px-4 py-3 text-sm">
          <Loader2Icon className="size-4 animate-spin" />
          <span className="tabular-nums">{progress}</span>
        </div>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="absolute top-1/2 left-1/2 w-80 -translate-x-1/2 -translate-y-1/2">
        <div className="bg-background rounded-md border p-4 text-sm">
          <div className="text-foreground flex items-center gap-2 font-medium">
            <TriangleAlertIcon className="text-destructive size-4" />
            Couldn’t load this design
          </div>
          <p className="text-muted-foreground mt-2 break-words select-text">{error}</p>
          {design && (
            <Button variant="outline" size="sm" className="mt-3" onClick={() => loadDesign(design)}>
              Try again
            </Button>
          )}
        </div>
      </div>
    );
  }

  return null;
}
