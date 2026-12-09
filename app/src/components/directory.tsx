'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowUpRightIcon, CpuIcon, FolderOpenIcon, Loader2Icon, MonitorIcon, SearchIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import HeroDemo from '@/components/hero-demo';
import {
  FEATURED,
  chipHref,
  drivesVga,
  fetchProjects,
  fetchShuttles,
  isSupported,
  pdkName,
  type Project,
  type Shuttle,
} from '@/lib/tinytapeout';
import { cn } from '@/lib/utils';
import { useStore } from '@/state/store';

type Loadable<T> = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; data: T };

const MAX_RESULTS = 150;
const number = new Intl.NumberFormat('en');

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export default function Directory() {
  const router = useRouter();
  const params = useSearchParams();
  const fileInput = useRef<HTMLInputElement>(null);
  const [shuttles, setShuttles] = useState<Loadable<Shuttle[]>>({ state: 'loading' });
  const [projects, setProjects] = useState<Loadable<{ shuttle: string; list: Project[] }>>({ state: 'loading' });
  const [query, setQuery] = useState('');
  // Every project of every shuttle, fetched the first time the search box is used.
  const [everything, setEverything] = useState<{ loaded: number; list: { shuttle: Shuttle; project: Project }[] } | null>(null);
  const searching = query.trim() !== '';

  const loadEverything = () => {
    if (everything || shuttles.state !== 'ready') return;
    const all = shuttles.data;
    setEverything({ loaded: 0, list: [] });
    for (const s of all) {
      // A shuttle that fails to load is skipped; it still counts as done.
      fetchProjects(s.id)
        .catch(() => [] as Project[])
        .then((list) =>
          setEverything((previous) => ({
            loaded: (previous?.loaded ?? 0) + 1,
            list: [...(previous?.list ?? []), ...list.map((project) => ({ shuttle: s, project }))],
          })),
        );
    }
  };

  useEffect(() => {
    fetchShuttles().then(
      (data) => setShuttles({ state: 'ready', data }),
      (error) => setShuttles({ state: 'error', message: message(error) }),
    );
  }, []);

  // The shuttle in the URL, or the newest one the engine can read.
  const shuttleId =
    params.get('shuttle') ??
    (shuttles.state === 'ready' ? (shuttles.data.find((s) => isSupported(s) && s.projects > 0)?.id ?? null) : null);
  const shuttle = shuttles.state === 'ready' ? shuttles.data.find((s) => s.id === shuttleId) : undefined;

  useEffect(() => {
    if (!shuttleId) return;
    let stale = false;
    fetchProjects(shuttleId).then(
      (list) => {
        if (!stale) setProjects({ state: 'ready', data: { shuttle: shuttleId, list } });
      },
      (error) => {
        if (!stale) setProjects({ state: 'error', message: message(error) });
      },
    );
    return () => {
      stale = true;
    };
  }, [shuttleId]);

  const current = projects.state === 'ready' && projects.data.shuttle === shuttleId ? projects.data.list : null;
  const byTitle = (a: Project, b: Project) => (a.title || a.macro).localeCompare(b.title || b.macro);
  // Browsing shows the chosen shuttle; searching looks through all of them.
  const { visible, total } = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) {
      const list = current && shuttle ? [...current].sort(byTitle).map((project) => ({ shuttle, project })) : [];
      return { visible: list, total: list.length };
    }
    const matches = (everything?.list ?? [])
      .filter(({ project: p, shuttle: s }) =>
        [p.title, p.author, p.description, p.macro, s.name].some((field) => field?.toLowerCase().includes(needle)),
      )
      .sort((a, b) => byTitle(a.project, b.project));
    return { visible: matches.slice(0, MAX_RESULTS), total: matches.length };
  }, [current, shuttle, query, everything]);
  const allLoaded = shuttles.state === 'ready' && everything?.loaded === shuttles.data.length;

  const openFile = (file: File | undefined) => {
    if (!file) return;
    useStore.getState().openLocalFile(file);
    router.push('/chip?local=1');
  };

  return (
    <div className="h-dvh overflow-y-auto">
      <div className="mx-auto max-w-6xl px-6 py-10">
        <div className="flex items-center justify-between gap-4">
          <div className="text-foreground flex items-center gap-2 text-lg font-semibold">
            <CpuIcon className="size-5" />
            Tapescope
          </div>
          <a
            href="https://paolonessim.com"
            target="_blank"
            rel="noreferrer"
            className="text-muted-foreground hover:text-foreground hover:border-ring focus-visible:ring-ring/50 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors outline-none focus-visible:ring-[3px]"
          >
            Built by <span className="text-foreground font-medium">Paolo Nessim</span>
            <ArrowUpRightIcon className="size-3" />
          </a>
        </div>

        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-foreground mt-6 max-w-xl text-3xl font-semibold tracking-tight text-balance">
              Look inside real chips, and watch them run.
            </h1>
            <p className="text-muted-foreground mt-3 max-w-xl text-pretty">
              Every design here was made by a hobbyist or student and manufactured through Tiny Tapeout. Open one to
              see its layers, follow its wires, and simulate its actual transistors in your browser.
            </p>
            <ul className="text-muted-foreground mt-4 flex flex-wrap gap-x-5 gap-y-1 text-sm">
              {[
                [shuttles.state === 'ready' ? number.format(shuttles.data.reduce((sum, s) => sum + s.projects, 0)) : '…', 'chips to open'],
                [shuttles.state === 'ready' ? String(shuttles.data.length) : '…', 'manufacturing runs'],
                ['0', 'installs, it all runs in this tab'],
              ].map(([figure, label]) => (
                <li key={label}>
                  <span className="text-foreground font-medium tabular-nums">{figure}</span> {label}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <input
              ref={fileInput}
              type="file"
              accept=".gds,.oas,.gz"
              className="hidden"
              onChange={(e) => openFile(e.target.files?.[0])}
            />
            <Button variant="outline" onClick={() => fileInput.current?.click()}>
              <FolderOpenIcon />
              Open a GDS or OASIS file
            </Button>
          </div>
        </header>

        <HeroDemo />

        <section className="mt-10">
          <h2 className="text-foreground text-sm font-medium">Start here</h2>
          <p className="text-muted-foreground text-sm">These draw to a screen, so there’s something to watch right away.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURED.map((f) => (
              <Link
                key={f.macro}
                href={chipHref(f.shuttle, f.macro)}
                className="group/card bg-background hover:border-ring focus-visible:ring-ring/50 overflow-hidden rounded-md border transition-colors outline-none focus-visible:ring-[3px]"
              >
                <Preview shuttle={f.shuttle} macro={f.macro} />
                <div className="p-3">
                  <div className="text-foreground flex items-center gap-2 text-sm font-medium">
                    <MonitorIcon className="text-muted-foreground size-4" />
                    {f.title}
                  </div>
                  <p className="text-muted-foreground mt-1 text-sm">{f.blurb}</p>
                </div>
              </Link>
            ))}
          </div>
        </section>

        <section className="mt-12 grid gap-6 lg:grid-cols-[15rem_1fr]">
          <nav aria-label="Shuttles">
            <h2 className="text-foreground text-sm font-medium">Shuttles</h2>
            <p className="text-muted-foreground text-sm">Each one is a manufacturing run.</p>
            <div className="mt-3 flex flex-col gap-0.5">
              {shuttles.state === 'loading' && <Spinner label="Loading shuttles…" />}
              {shuttles.state === 'error' && <p className="text-muted-foreground text-sm">{shuttles.message}</p>}
              {shuttles.state === 'ready' &&
                shuttles.data.map((s) => {
                  const supported = isSupported(s);
                  return (
                    <Link
                      key={s.id}
                      href={`/?shuttle=${encodeURIComponent(s.id)}`}
                      scroll={false}
                      aria-current={s.id === shuttleId ? 'page' : undefined}
                      className={cn(
                        'hover:bg-accent/50 focus-visible:ring-ring/50 flex items-baseline justify-between gap-2 rounded-md px-2 py-1.5 text-sm outline-none focus-visible:ring-[3px]',
                        s.id === shuttleId ? 'bg-accent text-foreground' : 'text-muted-foreground',
                        !supported && 'opacity-50',
                      )}
                    >
                      <span className="truncate">{s.name.replace(/^Tiny Tapeout /, 'TT ')}</span>
                      <span className="shrink-0 text-xs tabular-nums">{s.projects}</span>
                    </Link>
                  );
                })}
            </div>
          </nav>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-foreground text-sm font-medium">
                  {searching ? 'Search results' : (shuttle?.name ?? 'Projects')}
                </h2>
                {searching && (
                  <p className="text-muted-foreground text-sm tabular-nums">
                    {allLoaded
                      ? `${total} ${total === 1 ? 'match' : 'matches'} across all shuttles${total > MAX_RESULTS ? `, showing the first ${MAX_RESULTS}` : ''}`
                      : `Searching… ${everything?.loaded ?? 0} of ${shuttles.state === 'ready' ? shuttles.data.length : '?'} shuttles loaded`}
                  </p>
                )}
                {!searching && shuttle && (
                  <p className="text-muted-foreground text-sm">
                    {pdkName(shuttle.pdk)} · {shuttle.projects} projects
                  </p>
                )}
              </div>
              <div className="relative w-full sm:w-72">
                <SearchIcon className="text-muted-foreground pointer-events-none absolute top-2.5 left-2.5 size-4" />
                <Input
                  type="search"
                  placeholder="Search every shuttle"
                  aria-label="Search projects"
                  className="pl-8"
                  value={query}
                  onFocus={loadEverything}
                  onChange={(e) => {
                    loadEverything();
                    setQuery(e.target.value);
                  }}
                />
              </div>
            </div>

            {!searching && shuttle && !isSupported(shuttle) && (
              <p className="text-muted-foreground mt-4 rounded-md border p-3 text-sm">
                This shuttle uses the {pdkName(shuttle.pdk)} process, which the engine can’t read yet. Its chips will
                most likely fail to open.
              </p>
            )}

            <div className="mt-4">
              {!searching && projects.state === 'error' && <p className="text-muted-foreground text-sm">{projects.message}</p>}
              {!searching && projects.state !== 'error' && !current && <Spinner label="Loading projects…" />}
              {!searching && current && visible.length === 0 && (
                <p className="text-muted-foreground text-sm">This shuttle has no projects listed yet.</p>
              )}
              {searching && allLoaded && visible.length === 0 && (
                <p className="text-muted-foreground text-sm">Nothing matches “{query}” on any shuttle.</p>
              )}
              {visible.length > 0 && (
                <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {visible.map(({ shuttle: from, project: p }) => (
                    <li key={`${from.id}/${p.macro}`}>
                      <Link
                        href={chipHref(from.id, p.macro)}
                        className="bg-background hover:border-ring focus-visible:ring-ring/50 group/card flex h-full flex-col overflow-hidden rounded-md border transition-colors outline-none focus-visible:ring-[3px]"
                      >
                        <Preview shuttle={from.id} macro={p.subtile_group || p.macro} />
                        <div className="flex flex-1 flex-col p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-foreground min-w-0 text-sm font-medium break-words">
                            {p.title || p.macro}
                          </div>
                          {drivesVga(p.pinout) && (
                            <Badge variant="secondary" className="shrink-0">
                              VGA
                            </Badge>
                          )}
                        </div>
                        <div className="text-muted-foreground text-xs">
                          {p.author || 'Unknown author'}
                          {searching && ` · ${from.name}`}
                        </div>
                        <p className="text-muted-foreground mt-2 line-clamp-3 text-sm">
                          {p.description || 'No description.'}
                        </p>
                        {p.tiles && p.tiles !== '1x1' && (
                          <div className="text-muted-foreground mt-auto pt-2 text-xs">{p.tiles} tiles · larger chip</div>
                        )}
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>

        <section className="mt-16 border-t pt-8">
          <h2 className="text-foreground text-sm font-medium">About Tapescope</h2>
          <div className="text-muted-foreground mt-3 grid gap-6 text-sm sm:grid-cols-3">
            <div>
              <div className="text-foreground font-medium">Nothing is faked</div>
              <p className="mt-1 text-pretty">
                Tapescope reads the same layout file that was sent to the factory, finds every transistor and wire in
                it, and simulates them switch by switch.
              </p>
            </div>
            <div>
              <div className="text-foreground font-medium">It all runs on your machine</div>
              <p className="mt-1 text-pretty">
                The layout is downloaded straight from Tiny Tapeout and processed in your browser. There is no server
                doing the work and nothing to install.
              </p>
            </div>
            <div>
              <div className="text-foreground font-medium">Built by Paolo Nessim</div>
              <p className="mt-1 text-pretty">
                I made Tapescope to make chips easier to explore and understand. More of my work is at{' '}
                <a className="text-foreground underline underline-offset-4" href="https://paolonessim.com" target="_blank" rel="noreferrer">
                  paolonessim.com
                </a>
                , and I’m{' '}
                <a className="text-foreground underline underline-offset-4" href="https://x.com/PaoloJNN" target="_blank" rel="noreferrer">
                  @PaoloJNN
                </a>{' '}
                on X.
              </p>
            </div>
          </div>
        </section>

        <footer className="text-muted-foreground mt-10 text-xs">
          Tapescope by Paolo Nessim. Layout parsing, circuit extraction and simulation by{' '}
          <a className="hover:text-foreground underline" href="https://github.com/znah/tiny_explorer" target="_blank" rel="noreferrer">
            Tiny Tapeout Explorer
          </a>{' '}
          (Alexander Mordvintsev, Apache-2.0). Project data and renders from Tiny Tapeout.
        </footer>
      </div>
    </div>
  );
}

/**
 * Tiny Tapeout's own rendering of the finished layout. Not every project has
 * one, so a missing image just leaves the dark strip.
 */
function Preview({ shuttle, macro }: { shuttle: string; macro: string }) {
  const [missing, setMissing] = useState(false);
  return (
    <div className="relative aspect-[16/9] w-full overflow-hidden border-b bg-[#0d0d0d]">
      {!missing && (
        <>
          {/* Plain <img>: these come from GitHub at their original size and are lazy-loaded.
              The stock render is a rainbow on white. Inverting and desaturating it leaves
              bright wires on black, and the tint on top gives them the colours of the live
              view: amber, with patches of blue. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`https://raw.githubusercontent.com/TinyTapeout/tinytapeout-project-renders/main/shuttles/${encodeURIComponent(shuttle)}/${encodeURIComponent(macro)}/render.png`}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setMissing(true)}
            className="absolute inset-0 h-full w-full object-contain p-3 brightness-90 contrast-150 grayscale invert transition-[filter] duration-300 group-hover/card:brightness-110"
          />
          <div
            className="absolute inset-0 mix-blend-multiply"
            style={{
              background:
                'radial-gradient(circle at 22% 62%, #4f9be0 0, transparent 38%), radial-gradient(circle at 78% 28%, #4f9be0 0, transparent 30%), #f5d27a',
            }}
          />
        </>
      )}
    </div>
  );
}

function Spinner({ label }: { label: string }) {
  return (
    <div className="text-muted-foreground flex items-center gap-2 text-sm">
      <Loader2Icon className="size-4 animate-spin" />
      {label}
    </div>
  );
}
