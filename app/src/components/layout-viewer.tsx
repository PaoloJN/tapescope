'use client';

import { useEffect, useRef } from 'react';
import { LayoutRenderer } from '@/engine/renderer';
import { useStore } from '@/state/store';

/**
 * The chip itself: a full-bleed WebGL canvas. It owns the renderer and mirrors
 * the store into it; all controls live in the overlay panels.
 */
export default function LayoutViewer() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let renderer: LayoutRenderer;
    try {
      // Leave room for the side panels and the bars above and below.
      renderer = new LayoutRenderer(canvas, { padding: { x: 300, y: 76 } });
    } catch (error) {
      // Reported through the same error card as a failed load.
      useStore.setState({ status: 'error', error: error instanceof Error ? error.message : String(error) });
      return;
    }

    // Push every relevant slice of state into the renderer, now and on change.
    const sync = (state: ReturnType<typeof useStore.getState>, prev?: ReturnType<typeof useStore.getState>) => {
      if (state.geometry && state.geometry !== prev?.geometry) {
        const { rects, layerOffsets, wireCount } = state.geometry;
        renderer.setGeometry(rects, layerOffsets, wireCount);
        prev = undefined; // new geometry resets everything below
      }
      if (state.visibleLayers !== prev?.visibleLayers) renderer.setVisibleLayers(state.visibleLayers);
      if (state.wireData && state.wireData !== prev?.wireData) renderer.setWireData(state.wireData);
      if (state.selectedWire !== prev?.selectedWire) {
        renderer.setSelectedNets(state.selectedWire === null ? [] : [state.selectedWire]);
      }
      if (
        state.showSignals !== prev?.showSignals ||
        state.showPower !== prev?.showPower ||
        state.explode !== prev?.explode
      ) {
        renderer.setOptions({
          stateMix: state.showSignals ? 1 : 0,
          showPower: state.showPower,
          explode: state.explode,
        });
      }
      if (state.tilted !== prev?.tilted) renderer.setTilted(state.tilted);
      if (state.selectedCell !== prev?.selectedCell || state.cellOfRect !== prev?.cellOfRect) {
        const matches: number[] = [];
        if (state.selectedCell !== null && state.cellOfRect) {
          state.cellOfRect.forEach((cell, rect) => cell === state.selectedCell && matches.push(rect));
        }
        renderer.setCellHighlight(matches);
      }
    };
    sync(useStore.getState());
    const unsubscribe = useStore.subscribe(sync);

    renderer.onHover = (hit, x, y) => {
      const current = useStore.getState().hover;
      if (!hit && !current) return;
      useStore.getState().setHover(hit ? { ...hit, x, y } : null);
    };
    renderer.onPick = (hit) => {
      const { selectedWire, selectWire } = useStore.getState();
      // Clicking empty space clears the selection; clicking a wire selects it.
      if (!hit) {
        if (selectedWire !== null) selectWire(selectedWire);
      } else if (hit.net !== selectedWire) selectWire(hit.net);
    };

    const onCommand = (event: Event) => {
      const command = (event as CustomEvent<string>).detail;
      if (command === 'focus') {
        const wire = useStore.getState().selectedWire;
        if (wire !== null) renderer.focusNet(wire);
        return;
      }
      if (command === 'reset') {
        renderer.resetView();
        renderer.setTilted(useStore.getState().tilted);
      } else if (command === 'zoom-in') renderer.zoomBy(1.5);
      else if (command === 'zoom-out') renderer.zoomBy(1 / 1.5);
    };
    window.addEventListener('viewer-command', onCommand);
    activeRenderer = renderer;

    return () => {
      window.removeEventListener('viewer-command', onCommand);
      activeRenderer = null;
      unsubscribe();
      renderer.dispose();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="absolute inset-0 h-full w-full touch-none"
    />
  );
}

let activeRenderer: LayoutRenderer | null = null;

/** The viewer's camera, for building and applying shareable links. */
export const viewerCamera = {
  get: () => activeRenderer?.getCamera() ?? null,
  set: (values: number[]) => activeRenderer?.setCamera(values),
};

export function viewerCommand(command: 'reset' | 'zoom-in' | 'zoom-out' | 'focus') {
  window.dispatchEvent(new CustomEvent('viewer-command', { detail: command }));
}
