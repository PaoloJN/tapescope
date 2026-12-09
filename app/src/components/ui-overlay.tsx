'use client';

import { useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import DesignPanel from '@/components/design-panel';
import SimulationPanel from '@/components/simulation-panel';
import ViewControls from '@/components/view-controls';
import LoadingStatus from '@/components/loading-status';
import WireTooltip from '@/components/wire-tooltip';
import BottomDock from '@/components/bottom-dock';
import Tour, { TOUR_KEY } from '@/components/tour';
import { viewerCamera, viewerCommand } from '@/components/layout-viewer';
import { fetchDesign } from '@/lib/tinytapeout';
import { useStore } from '@/state/store';

export default function UIOverlay() {
  const router = useRouter();
  const params = useSearchParams();
  const shuttle = params.get('shuttle');
  const macro = params.get('macro');
  const local = params.get('local');

  // Open whatever the address bar names.
  useEffect(() => {
    const { design, status, localDesign, loadDesign } = useStore.getState();
    if (local) {
      if (!localDesign) router.replace('/'); // a local file does not survive a reload
      else if (design !== localDesign) loadDesign(localDesign);
      return;
    }
    if (!shuttle || !macro) {
      router.replace('/');
      return;
    }
    const id = `${shuttle}/${macro}`;
    if (design?.id === id && status !== 'error') return;
    let stale = false;
    useStore.setState({ status: 'loading', progress: 'Looking up the project…', error: null, design: null, geometry: null });
    fetchDesign(shuttle, macro).then(
      (found) => {
        if (!stale) void loadDesign(found);
      },
      (error) => {
        if (!stale) useStore.setState({ status: 'error', error: error instanceof Error ? error.message : String(error) });
      },
    );
    return () => {
      stale = true;
    };
  }, [shuttle, macro, local, router]);

  // Once the chip is ready: restore a shared view from the link, or greet a first-time visitor.
  useEffect(() => {
    const shared = new URLSearchParams(window.location.search);
    let applied = false;
    const apply = (state: ReturnType<typeof useStore.getState>) => {
      if (applied || state.status !== 'ready') return;
      applied = true;
      const has = ['w', 'l', 'v', 'live', 'c', 'cell'].some((key) => shared.has(key));
      if (!has) {
        let seen = true;
        try {
          seen = localStorage.getItem(TOUR_KEY) === '1';
        } catch {}
        if (!seen) state.setTourStep(0);
        return;
      }
      const numbers = (key: string) =>
        (shared.get(key) ?? '').split(',').filter(Boolean).map(Number).filter(Number.isFinite);
      if (shared.has('l')) {
        const known = new Set(state.layers.map((layer) => layer.id));
        state.showOnly(numbers('l').filter((id) => known.has(id)));
      }
      if (shared.get('v') === '3d') state.setTilted(true);
      if (shared.get('live') === '1') state.setShowSignals(true);
      const [wire] = numbers('w');
      if (wire !== undefined && wire >= 0 && wire < (state.wireData?.length ?? 0)) state.selectWire(wire);
      const [cell] = numbers('cell');
      if (cell !== undefined && cell >= 0 && cell < state.cellTypes.length) state.selectCell(cell);
      // After the view mode, which resets pan and tilt.
      const camera = numbers('c');
      if (camera.length === 5) requestAnimationFrame(() => viewerCamera.set(camera));
    };
    apply(useStore.getState());
    return useStore.subscribe(apply);
  }, []);

  // Stop simulating when leaving the viewer.
  useEffect(() => () => void useStore.getState().setRunning(false).catch(() => {}), []);

  useEffect(() => {
    let tabbing = false;
    const onPointer = () => {
      tabbing = false;
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Tab') tabbing = true;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, [role=slider]') || event.metaKey || event.ctrlKey || event.altKey) return;
      const store = useStore.getState();
      if (store.status !== 'ready') return;
      // Space belongs to a button reached with Tab. One that merely kept focus
      // after a mouse click should not swallow the shortcut.
      if (event.key === ' ' && tabbing && target?.closest('button, a')) return;
      const actions: Record<string, () => void> = {
        ' ': () => store.setRunning(!store.running),
        s: () => !store.running && store.step(),
        f: () => viewerCommand('reset'),
        '2': () => store.setTilted(false),
        '3': () => store.setTilted(true),
        l: () => store.setShowSignals(!store.showSignals),
        Escape: () => {
          if (store.tourStep !== null) store.setTourStep(null);
          else if (store.selectedWire !== null) store.selectWire(store.selectedWire);
          else if (store.selectedCell !== null) store.selectCell(null);
        },
      };
      const action = actions[event.key.length === 1 ? event.key.toLowerCase() : event.key];
      if (!action) return;
      event.preventDefault();
      action();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointer, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer, true);
    };
  }, []);

  return (
    <div className="pointer-events-none absolute inset-0 z-10 [&>*]:pointer-events-auto">
      <DesignPanel />
      <ViewControls />
      <SimulationPanel />
      <BottomDock />
      <Tour />
      <LoadingStatus />
      <WireTooltip />
    </div>
  );
}
