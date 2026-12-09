/**
 * The public Tiny Tapeout index: every shuttle (a manufacturing run) and the
 * projects on it. Read-only, CORS-enabled JSON.
 */
const API = 'https://index.tinytapeout.com';

export interface Shuttle {
  id: string;
  name: string;
  pdk: string;
  projects: number;
  repo?: string;
  project_gds_url_template?: string;
}

export interface Project {
  macro: string;
  title: string;
  author: string;
  description: string;
  tiles?: string;
  clock_hz?: number;
  repo?: string;
  subtile_group?: string;
  pinout?: Record<string, string>;
}

/** Everything the viewer needs to open one chip. */
export interface Design {
  id: string;
  title: string;
  author?: string;
  description?: string;
  /** Where the layout file is fetched from. */
  url: string;
  /** Original file name, when the URL does not end in one (local files). */
  filename?: string;
  /** Leave empty to let the engine detect the process from the layer numbers. */
  pdk?: string;
  shuttleId?: string;
  shuttleName?: string;
  macro?: string;
  repo?: string;
  clockHz?: number;
  /** What the author says each pin does, keyed like `ui[0]`, `uo[3]`, `uio[7]`. */
  pinout?: Record<string, string>;
}

const PDK_NAMES: Record<string, string> = {
  sky130A: 'SkyWater 130 nm',
  gf180mcuD: 'GlobalFoundries 180 nm',
  'ihp-sg13g2': 'IHP 130 nm',
  'ihp-sg13cmos5l': 'IHP 130 nm CMOS',
};
/** The engine knows the layer numbers of these processes only. */
const SUPPORTED_PDKS = new Set(['sky130A', 'gf180mcuD', 'ihp-sg13g2']);

export const pdkName = (pdk: string) => PDK_NAMES[pdk] ?? pdk;
export const isSupported = (shuttle: Shuttle) => SUPPORTED_PDKS.has(shuttle.pdk);

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(`${API}/${path}`);
  if (!response.ok) throw new Error(`The Tiny Tapeout index answered ${response.status} for ${path}`);
  return response.json() as Promise<T>;
}

let shuttles: Promise<Shuttle[]> | null = null;
const projects = new Map<string, Promise<Project[]>>();

/** All shuttles, newest first. */
export function fetchShuttles(): Promise<Shuttle[]> {
  shuttles ??= getJson<{ shuttles: Shuttle[] }>('index.json')
    .then((data) => [...data.shuttles].reverse())
    .catch((error) => {
      shuttles = null;
      throw error;
    });
  return shuttles;
}

export function fetchProjects(shuttleId: string): Promise<Project[]> {
  let pending = projects.get(shuttleId);
  if (!pending) {
    pending = getJson<{ projects: Project[] }>(`${encodeURIComponent(shuttleId)}.json`)
      .then((data) => data.projects ?? [])
      .catch((error) => {
        projects.delete(shuttleId);
        throw error;
      });
    projects.set(shuttleId, pending);
  }
  return pending;
}

export function toDesign(shuttle: Shuttle, project: Project): Design {
  // Projects that share a tile are laid out together under the group's name.
  const macro = project.subtile_group || project.macro;
  const template =
    shuttle.project_gds_url_template ??
    `https://raw.githubusercontent.com/TinyTapeout/tinytapeout-${shuttle.id}/main/projects/{macro}/{macro}.gds`;
  return {
    id: `${shuttle.id}/${project.macro}`,
    title: project.title || project.macro,
    author: project.author,
    description: project.description,
    url: template.replace(/{macro}/g, macro),
    pdk: shuttle.pdk,
    shuttleId: shuttle.id,
    shuttleName: shuttle.name,
    macro: project.macro,
    repo: project.repo,
    clockHz: project.clock_hz,
    pinout: project.pinout,
  };
}

export async function fetchDesign(shuttleId: string, macro: string): Promise<Design> {
  const shuttle = (await fetchShuttles()).find((s) => s.id === shuttleId);
  if (!shuttle) throw new Error(`There is no shuttle called “${shuttleId}”`);
  const project = (await fetchProjects(shuttleId)).find((p) => p.macro === macro);
  if (!project) throw new Error(`${shuttle.name} has no project called “${macro}”`);
  return toDesign(shuttle, project);
}

export const chipHref = (shuttleId: string, macro: string) =>
  `/chip?shuttle=${encodeURIComponent(shuttleId)}&macro=${encodeURIComponent(macro)}`;

/** Chips that draw to a VGA monitor, so there is something to watch straight away. */
export const FEATURED: { shuttle: string; macro: string; title: string; blurb: string }[] = [
  { shuttle: 'tt09', macro: 'tt_um_znah_vga_ca', title: 'Cellular automaton', blurb: 'Draws a growing triangle pattern on a VGA screen. Small and quick to load.' },
  { shuttle: 'tt09', macro: 'tt_um_rebeccargb_colorbars', title: 'Color bars', blurb: 'The classic TV test pattern, with buttons to change it. Small and quick to load.' },
  { shuttle: 'tt08', macro: 'tt_um_a1k0n_nyancat', title: 'Nyan Cat', blurb: 'The animated cat, generated entirely by logic gates.' },
  { shuttle: 'tt08', macro: 'tt_um_2048_vga_game', title: '2048', blurb: 'The sliding-tile game, playable through the input pins.' },
];

/** Does the author's pin list mention VGA sync signals? */
export function drivesVga(pinout: Record<string, string> | undefined): boolean {
  if (!pinout) return false;
  return Object.values(pinout).some((label) => /hsync|vsync|vga/i.test(label));
}

/** Engine wire label (`ui_in[3]`) → the author's description of that pin, if any. */
export function pinLabel(pinout: Record<string, string> | undefined, wireName: string): string | undefined {
  if (!pinout) return undefined;
  const match = /^(ui_in|uo_out|uio_in|uio_out)\[(\d+)\]$/.exec(wireName);
  if (!match) return undefined;
  const prefix = match[1] === 'ui_in' ? 'ui' : match[1] === 'uo_out' ? 'uo' : 'uio';
  return pinout[`${prefix}[${match[2]}]`] || undefined;
}
