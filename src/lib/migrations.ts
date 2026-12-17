// Turns curated migration records into GeoJSON for a given year.
import type { Feature, FeatureCollection } from 'geojson';

export type Migration = {
  id: string;
  name: string;
  kind: 'migration' | 'conquest' | 'forced';
  /** route: one movement advancing over time; flow: repeated movement along fixed arcs. */
  style: 'route' | 'flow';
  fromYear: number;
  toYear: number;
  peoples: string[];
  confidence: 'strong' | 'moderate' | 'debated';
  confidenceNote?: string;
  wikipedia: string;
  summary: string;
  paths: Array<Array<[number, number, number]>>;
  sources: Array<{ title: string; url: string }>;
};

type Pt = [number, number, number]; // lon, lat, year
const xy = (p: Pt): [number, number] => [p[0], p[1]];

const RAD = Math.PI / 180;

/** Great-circle interpolation between two lon/lat points. */
function slerp(a: [number, number], b: [number, number], t: number): [number, number] {
  const [l1, p1] = [a[0] * RAD, a[1] * RAD];
  const [l2, p2] = [b[0] * RAD, b[1] * RAD];
  const v1 = [Math.cos(p1) * Math.cos(l1), Math.cos(p1) * Math.sin(l1), Math.sin(p1)];
  const v2 = [Math.cos(p2) * Math.cos(l2), Math.cos(p2) * Math.sin(l2), Math.sin(p2)];
  const dot = Math.min(1, Math.max(-1, v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]));
  const w = Math.acos(dot);
  if (w < 1e-9) return a;
  const s1 = Math.sin((1 - t) * w) / Math.sin(w);
  const s2 = Math.sin(t * w) / Math.sin(w);
  const v = [s1 * v1[0] + s2 * v2[0], s1 * v1[1] + s2 * v2[1], s1 * v1[2] + s2 * v2[2]];
  return [Math.atan2(v[1], v[0]) / RAD, Math.atan2(v[2], Math.hypot(v[0], v[1])) / RAD];
}

/** Densify along great circles (~1° steps); years interpolate linearly per segment. */
export function densify(path: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i];
    const b = path[i + 1];
    const deg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(deg));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      const [lon, lat] = slerp([a[0], a[1]], [b[0], b[1]], t);
      out.push([lon, lat, a[2] + (b[2] - a[2]) * t]);
    }
  }
  out.push([...path[path.length - 1]]); // copy: unwrap() mutates points
  return unwrap(out);
}

/** Make longitudes continuous so lines crossing the antimeridian don't wrap around the globe. */
function unwrap(pts: Pt[]): Pt[] {
  for (let i = 1; i < pts.length; i++) {
    let d = pts[i][0] - pts[i - 1][0];
    while (d > 180) { pts[i][0] -= 360; d -= 360; }
    while (d < -180) { pts[i][0] += 360; d += 360; }
  }
  return pts;
}

/** Portion of a densified route travelled by `year`, plus the head position. */
export function routeProgress(pts: Pt[], year: number): { line: Pt[]; head: Pt | null } {
  if (!pts.length || year < pts[0][2]) return { line: [], head: null };
  const line: Pt[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (b[2] <= year) {
      line.push(b);
      continue;
    }
    const t = b[2] === a[2] ? 0 : (year - a[2]) / (b[2] - a[2]);
    const head: Pt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, year];
    line.push(head);
    return { line, head };
  }
  return { line, head: pts[pts.length - 1] };
}

type Leg = { pts: Pt[]; line: [number, number][] };

/** Densified legs and their full lines, computed once per migration. */
const legsById = new Map<string, Leg[]>();
function legs(m: Migration): Leg[] {
  let d = legsById.get(m.id);
  if (!d) {
    d = m.paths.map((p) => {
      const pts = densify(p as Pt[]);
      return { pts, line: pts.map(xy) };
    });
    legsById.set(m.id, d);
  }
  return d;
}

/** [west, south, east, north] around all of a migration's waypoints. */
export function migrationBBox(m: Migration): [number, number, number, number] {
  const pts = m.paths.flat();
  const lons = pts.map((p) => p[0]);
  const lats = pts.map((p) => p[1]);
  return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
}

export function activeMigrations(all: Migration[], year: number) {
  return all.filter((m) => year >= m.fromYear && year <= m.toYear);
}


/** GeoJSON for the migrations layer at `year`. */
export function migrationGeoJSON(all: Migration[], year: number): FeatureCollection {
  const features: Feature[] = [];
  for (const m of activeMigrations(all, year)) {
    const props = { id: m.id, name: m.name, kind: m.kind, style: m.style };
    let labelled = false; // name the first leg still under way
    legs(m).forEach(({ pts, line: full }) => {
      if (m.style === 'flow') {
        if (year < pts[0][2]) return;
        features.push({ type: 'Feature', properties: { ...props, part: 'flow' }, geometry: { type: 'LineString', coordinates: full } });
        return;
      }
      features.push({ type: 'Feature', properties: { ...props, part: 'plan' }, geometry: { type: 'LineString', coordinates: full } });
      const { line, head } = routeProgress(pts, year);
      if (line.length >= 2) {
        features.push({ type: 'Feature', properties: { ...props, part: 'done' }, geometry: { type: 'LineString', coordinates: line.map(xy) } });
      }
      // A head marks movement still under way; finished legs keep their line only.
      const legDone = year > pts[pts.length - 1][2];
      if (head && !legDone) {
        features.push({ type: 'Feature', properties: { ...props, part: 'head', label: labelled ? '' : m.name }, geometry: { type: 'Point', coordinates: xy(head) } });
        labelled = true;
      }
    });
  }
  return { type: 'FeatureCollection', features };
}

/** Moving particles along flow arcs; `phase` in [0,1). */
export function flowParticles(all: Migration[], year: number, phase: number): FeatureCollection {
  const features: Feature[] = [];
  for (const m of activeMigrations(all, year)) {
    if (m.style !== 'flow') continue;
    legs(m).forEach(({ pts }) => {
      if (year < pts[0][2] || pts.length < 2) return;
      for (const offset of [0, 0.5]) {
        const f = ((phase + offset) % 1) * (pts.length - 1);
        const i = Math.floor(f);
        const t = f - i;
        const a = pts[i];
        const b = pts[Math.min(i + 1, pts.length - 1)];
        features.push({
          type: 'Feature',
          properties: { id: m.id, kind: m.kind },
          geometry: { type: 'Point', coordinates: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] },
        });
      }
    });
  }
  return { type: 'FeatureCollection', features };
}
