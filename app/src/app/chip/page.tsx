import { Suspense } from 'react';
import type { Metadata } from 'next';
import LayoutViewer from '@/components/layout-viewer';
import UIOverlay from '@/components/ui-overlay';

export const metadata: Metadata = { title: 'Chip viewer · Tapescope' };

export default function ChipPage() {
  return (
    <main className="relative h-dvh w-full overflow-hidden">
      <LayoutViewer />
      <Suspense>
        <UIOverlay />
      </Suspense>
    </main>
  );
}
