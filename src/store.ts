import { create } from 'zustand';
import type { Migration } from './lib/migrations.ts';
import type { City, PopulationEntry } from '../shared/types.ts';
import { normalizeYear } from './lib/year.ts';

/** Something the user can open in the info panel. */
export type Entity = {
  kind: 'polity' | 'cultural' | 'migration' | 'article';
  name: string;
  qid?: string;
  wikipedia?: string;
  from?: number;
  to?: number;
  /** Map dataset the shape came from. */
  src?: string;
  precision?: number;
  partOf?: string;
  migration?: Migration;
  /** Other features under the clicked point, for drilling down. */
  alsoHere?: Entity[];
};

export type Layers = { polities: boolean; cultural: boolean; relations: boolean; migrations: boolean; labels: boolean };
export type Projection = 'globe' | 'flat';

const PROJECTION_KEY = 'history-globe:projection';
function savedProjection(): Projection {
  try { return localStorage.getItem(PROJECTION_KEY) === 'flat' ? 'flat' : 'globe'; } catch { return 'globe'; }
}

type State = {
  year: number;
  setYear: (y: number) => void;
  playing: boolean;
  setPlaying: (p: boolean) => void;
  speed: number;
  setSpeed: (s: number) => void;
  layers: Layers;
  toggleLayer: (k: keyof Layers) => void;
  projection: Projection;
  setProjection: (p: Projection) => void;
  /** Breadcrumb trail; the last entry is the one shown. */
  trail: Entity[];
  open: (e: Entity, opts?: { push?: boolean }) => void;
  back: (index: number) => void;
  close: () => void;
  flyTo: { bbox: [number, number, number, number]; nonce: number } | null;
  requestFly: (bbox: [number, number, number, number]) => void;
  migrations: Migration[];
  setMigrations: (m: Migration[]) => void;
  population: PopulationEntry[];
  cities: City[];
  setPopulation: (population: PopulationEntry[], cities: City[]) => void;
};

export const useStore = create<State>((set) => ({
  year: 117,
  setYear: (year) => set({ year: normalizeYear(year) }),
  playing: false,
  setPlaying: (playing) => set({ playing }),
  speed: 10,
  setSpeed: (speed) => set({ speed }),
  layers: { polities: true, cultural: true, relations: false, migrations: true, labels: true },
  toggleLayer: (k) => set((s) => ({ layers: { ...s.layers, [k]: !s.layers[k] } })),
  projection: savedProjection(),
  setProjection: (projection) => {
    try { localStorage.setItem(PROJECTION_KEY, projection); } catch {}
    set({ projection });
  },
  trail: [],
  open: (e, opts) => set((s) => ({ trail: opts?.push ? [...s.trail, e] : [e] })),
  back: (index) => set((s) => ({ trail: s.trail.slice(0, index + 1) })),
  close: () => set({ trail: [] }),
  flyTo: null,
  requestFly: (bbox) => set({ flyTo: { bbox, nonce: Math.random() } }),
  migrations: [],
  setMigrations: (migrations) => set({ migrations }),
  population: [],
  cities: [],
  setPopulation: (population, cities) => set({ population, cities }),
}));
