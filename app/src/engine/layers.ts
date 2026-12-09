/**
 * Per-layer drawing parameters, indexed by the engine's layer id. Heights and
 * colours follow the reference viewer's sky130-style stack (z and h are in
 * layout database units, exaggerated for legibility).
 */
export interface LayerStyle {
  name: string;
  label: string;
  color: [number, number, number, number];
  z: number;
  h: number;
  /** Device terminals and contacts stay visible when power nets are hidden. */
  keepWhenPowerHidden: boolean;
  group: 'Devices' | 'Metal' | 'Vias' | 'Other';
}

const MET = 200;
const VIA = 500;

function buildStack(): LayerStyle[] {
  let z = 0;
  let h = 100;
  const at = (
    name: string,
    label: string,
    group: LayerStyle['group'],
    color: [number, number, number],
    zz: number,
    hh: number,
  ): LayerStyle => ({
    name,
    label,
    group,
    color: [...color, 1],
    z: zz,
    h: hh,
    keepWhenPowerHidden: name.endsWith('TERM') || name === 'LICON',
  });

  const layers: LayerStyle[] = [];
  layers.push(at('ERROR', 'Errors', 'Other', [1.0, 0.5, 0.0], 5000, 500));
  layers.push(at('NWELL', 'N-well', 'Devices', [0.3, 0.1, 0.2], z, h));
  z += h;
  layers.push(at('DIFF', 'Diffusion', 'Devices', [0.2, 0.8, 0.2], z, h));
  layers.push(at('CHANNEL', 'Channel', 'Devices', [0.8, 0.6, 0.6], z, h));
  layers.push(at('N_TERM', 'N terminal', 'Devices', [0.2, 0.6, 0.2], z, h));
  layers.push(at('P_TERM', 'P terminal', 'Devices', [0.8, 0.8, 0.2], z, h));
  z += h;
  layers.push(at('POLY', 'Poly', 'Devices', [0.8, 0.2, 0.2], z, h));
  h = VIA + MET - 5;
  layers.push(at('LICON', 'Contact', 'Vias', [0.5, 0.5, 0.5], z + 5, h));
  z += h;
  h = MET;
  layers.push(at('LI1', 'Local interconnect', 'Metal', [0.3, 0.3, 0.9], z, h));
  const metals: [string, string, [number, number, number]][] = [
    ['MET1', 'Metal 1', [0.7, 0.4, 0.8]],
    ['MET2', 'Metal 2', [0.4, 0.8, 0.8]],
    ['MET3', 'Metal 3', [0.8, 0.8, 0.2]],
    ['MET4', 'Metal 4', [0.2, 0.6, 0.2]],
    ['MET5', 'Metal 5', [0.6, 0.2, 0.6]],
  ];
  const vias = ['MCON', 'VIA1', 'VIA2', 'VIA3', 'VIA4'];
  let met1Z = 0;
  metals.forEach(([name, label, color], i) => {
    z += h;
    h = VIA;
    const shade = i === 0 ? 0.6 : i === 1 ? 0.8 : 0.9;
    layers.push(at(vias[i], i === 0 ? 'Metal contact' : `Via ${i}`, 'Vias', [shade, shade, shade], z, h));
    z += h;
    h = MET;
    if (i === 0) met1Z = z;
    layers.push(at(name, label, 'Metal', color, z, h));
  });
  layers.push(at('CELLS', 'Cell outlines', 'Other', [0.3, 0.7, 0.7], 0, met1Z));
  return layers;
}

export const LAYER_STYLES: LayerStyle[] = buildStack();

/** The CELLS layer is an overlay of standard-cell boxes, hidden by default. */
export const CELLS_LAYER = LAYER_STYLES.findIndex((l) => l.name === 'CELLS');
export const ERROR_LAYER = 0;

export function layerCss(style: LayerStyle): string {
  const [r, g, b] = style.color;
  return `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`;
}
