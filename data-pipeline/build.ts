// Builds public/tiles/borders.pmtiles and public/data/polity-index.json from
// the raw datasets in data/raw (see README for download commands).
import { createWriteStream, readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import bbox from '@turf/bbox';
import turfArea from '@turf/area';
import intersect from '@turf/intersect';
import { featureCollection } from '@turf/helpers';
import polylabel from 'polylabel';
import { colorFor, nameKey, snapshotRanges, snapshotYear } from './lib.ts';

/** Visual centre of the largest ring-set of a (Multi)Polygon. */
function labelPoint(geom: any): [number, number] | null {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
  let best: any = null, bestArea = -1;
  for (const p of polys) {
    const b = bbox({ type: 'Polygon', coordinates: p } as any);
    const a = (b[2] - b[0]) * (b[3] - b[1]);
    if (a > bestArea) { bestArea = a; best = p; }
  }
  if (!best) return null;
  const pt = polylabel(best.map((r: any) => r.map((c: number[]) => [c[0], c[1]])), 0.05);
  return [pt[0], pt[1]];
}
const labels: Feature[] = [];
function addLabel(f: Feature, props: Record<string, any>, minzoom: number) {
  const pt = labelPoint(f.geometry);
  if (pt) labels.push({ type: 'Feature', geometry: { type: 'Point', coordinates: pt }, properties: props, tippecanoe: { minzoom } });
}

const ROOT = join(import.meta.dirname, '..');
const RAW = join(ROOT, 'data/raw');
const TMP = join(ROOT, 'data/tmp');
const END_YEAR = 2024;
mkdirSync(TMP, { recursive: true });
mkdirSync(join(ROOT, 'public/tiles'), { recursive: true });
mkdirSync(join(ROOT, 'public/data'), { recursive: true });

type Feature = { type: 'Feature'; properties: Record<string, any>; geometry: any; tippecanoe?: { minzoom: number } };

/** Small shapes only appear once zoomed in; the low-zoom tiles hold every year at once. */
function minzoomFor(areaKm2: number): number {
  if (areaKm2 >= 300_000) return 0;
  if (areaKm2 >= 100_000) return 2;
  if (areaKm2 >= 20_000) return 3;
  return 4;
}

function writeNdjson(path: string, features: Feature[]) {
  const out = createWriteStream(path);
  for (const f of features) out.write(JSON.stringify(f) + '\n');
  return new Promise<void>((res) => out.end(res));
}

// --- Cliopatria ---------------------------------------------------------
const clioFile = readdirSync(RAW).find((f) => f.startsWith('cliopatria') && f.endsWith('.geojson'));
if (!clioFile) throw new Error('Cliopatria geojson not found in data/raw');
const clio = JSON.parse(readFileSync(join(RAW, clioFile), 'utf8')).features as Feature[];

const polities: Feature[] = [];
const relations: Feature[] = [];
type IndexEntry = {
  name: string; wikipedia: string; wikidata: string; from: number; to: number;
  bbox: [number, number, number, number]; peakYear: number; peakArea: number; source: string;
};
const index = new Map<string, IndexEntry>();

for (const f of clio) {
  const p = f.properties;
  if (!f.geometry) continue;
  // Parenthesised POLITY names, e.g. "(British Empire)", are Cliopatria composites that
  // group member polities which are drawn separately; show them as outlines, not fills.
  const isGrouping = p.Type === 'RELATION' || (p.Name.startsWith('(') && Boolean(p.Components));
  const name = p.Name.replace(/^\((.*)\)$/, '$1');
  // Cliopatria's Wikipedia titles are more reliable than its Wikidata ids (several ids point
  // at the wrong item), so keep both and let the server resolve by title first.
  const props: Record<string, any> = {
    name,
    from: p.FromYear,
    to: p.ToYear,
    wikipedia: p.Wikipedia || '',
    wikidata: p.Wikidata || '',
    area: Math.round(p.Area || 0),
    color: colorFor(name),
  };
  const minzoom = minzoomFor(props.area);
  (isGrouping ? relations : polities).push({ type: 'Feature', properties: props, geometry: f.geometry, tippecanoe: { minzoom } });
  if (p.Type === 'RELATION') continue; // alliances aren't search targets
  if (!isGrouping) addLabel(f, { name, from: p.FromYear, to: p.ToYear, area: props.area, kind: 'polity' }, minzoom);

  // Searchable: states and composite states (e.g. the British Empire as a whole).
  const b = bbox(f) as [number, number, number, number];
  const e = index.get(name);
  if (!e) {
    index.set(name, {
      name, wikipedia: props.wikipedia, wikidata: props.wikidata,
      from: p.FromYear, to: p.ToYear, bbox: b, peakYear: p.FromYear, peakArea: props.area, source: 'cliopatria',
    });
  } else {
    e.from = Math.min(e.from, p.FromYear);
    e.to = Math.max(e.to, p.ToYear);
    if (props.area > e.peakArea) { e.peakArea = props.area; e.peakYear = p.FromYear; e.bbox = b; }
  }
}

// --- historical-basemaps (cultural / tribal areas, deep prehistory) -----
const bmDir = join(RAW, 'basemaps');
const snapFiles = readdirSync(bmDir)
  .map((f) => ({ f, y: snapshotYear(f) }))
  .filter((s): s is { f: string; y: number } => s.y !== null);
const ranges = new Map(snapshotRanges(snapFiles.map((s) => s.y), END_YEAR).map(([a, b]) => [a, b]));
const cultural: Feature[] = [];

// historical-basemaps also draws many states. Where Cliopatria has the same state in
// the same period, keep only Cliopatria's (finer-grained) version to avoid duplicates.
const clioSpans = new Map<string, Array<[number, number]>>();
for (const f of polities) {
  const k = nameKey(f.properties.name);
  if (!k) continue;
  const spans = clioSpans.get(k) ?? [];
  spans.push([f.properties.from, f.properties.to]);
  clioSpans.set(k, spans);
}
const duplicatesClio = (name: string, from: number, to: number) =>
  (clioSpans.get(nameKey(name)) ?? []).some(([a, b]) => a <= to && b >= from);
let skippedDuplicates = 0;

// Where Cliopatria (year-level, peer-reviewed) maps a state, it takes precedence over the
// coarser snapshots: drop basemap shapes that mostly lie inside Cliopatria states of that
// moment (this also removes stale labels, e.g. "Fatimid Caliphate" in the 1200 snapshot).
const boxes = new Map<Feature, [number, number, number, number]>();
const boxOf = (f: Feature) => {
  let b = boxes.get(f);
  if (!b) boxes.set(f, (b = bbox(f) as [number, number, number, number]));
  return b;
};
const overlaps = (a: number[], b: number[]) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
function coveredByClio(ft: Feature, year: number, areaKm2: number): boolean {
  if (year < -3400 || areaKm2 <= 0) return false;
  const box = boxOf(ft);
  let covered = 0;
  for (const pf of polities) {
    if (pf.properties.from > year || pf.properties.to < year || !overlaps(box, boxOf(pf))) continue;
    try {
      const hit = intersect(featureCollection([ft as any, pf as any]));
      if (hit) covered += turfArea(hit) / 1e6;
    } catch {
      // Invalid geometry in either dataset: skip this pair rather than fail the build.
    }
    if (covered > areaKm2 * 0.5) return true;
  }
  return false;
}
let skippedCovered = 0;

for (const { f, y } of snapFiles) {
  const feats = JSON.parse(readFileSync(join(bmDir, f), 'utf8')).features as Feature[];
  for (const ft of feats) {
    const p = ft.properties;
    if (!p.NAME || !ft.geometry) continue;
    const to = ranges.get(y)!;
    if (duplicatesClio(p.NAME, y, to)) { skippedDuplicates++; continue; }
    const areaKm2 = Math.round(turfArea(ft) / 1e6);
    if (coveredByClio(ft, y, areaKm2)) { skippedCovered++; continue; }
    const minzoom = minzoomFor(areaKm2);
    cultural.push({
      type: 'Feature',
      geometry: ft.geometry,
      tippecanoe: { minzoom },
      properties: {
        name: p.NAME,
        from: y,
        to,
        partOf: p.PARTOF && p.PARTOF !== p.NAME ? p.PARTOF : '',
        precision: p.BORDERPRECISION ?? 1,
        color: colorFor(p.SUBJECTO || p.NAME),
      },
    });
    addLabel(ft, { name: p.NAME, from: y, to, area: areaKm2, kind: 'cultural' }, minzoom);
    // Index names that Cliopatria lacks (tribes, cultures, prehistoric groups).
    if (!index.has(p.NAME)) {
      index.set(p.NAME, {
        name: p.NAME, wikipedia: '', wikidata: '', from: y, to, bbox: bbox(ft) as any,
        peakYear: y, peakArea: 0, source: 'historical-basemaps',
      });
    } else {
      const e = index.get(p.NAME)!;
      if (e.source === 'historical-basemaps') { e.from = Math.min(e.from, y); e.to = Math.max(e.to, to); }
    }
  }
}

console.log(`polities: ${polities.length}, relations: ${relations.length}, cultural: ${cultural.length}`);
console.log(`labels: ${labels.length}; basemap features skipped: ${skippedDuplicates} same-name duplicates, ${skippedCovered} mostly inside Cliopatria states`);
console.log(`snapshots: ${snapFiles.length}, index entries: ${index.size}`);

await writeNdjson(join(TMP, 'polities.ndjson'), polities);
await writeNdjson(join(TMP, 'relations.ndjson'), relations);
await writeNdjson(join(TMP, 'cultural.ndjson'), cultural);
await writeNdjson(join(TMP, 'labels.ndjson'), labels);

writeFileSync(
  join(ROOT, 'public/data/polity-index.json'),
  JSON.stringify([...index.values()].map((e) => ({ ...e, bbox: e.bbox.map((n) => +n.toFixed(2)) }))),
);

// --- Tiles ---------------------------------------------------------------
const out = join(ROOT, 'public/tiles/borders.pmtiles');
const args = [
  '-o', out, '--force',
  '-Z0', '-z7',
  '--generate-ids',
  // Low zooms hold every year at once, so keep them light: coarser geometry,
  // and if a tile is still too big, drop the smallest polygons (invisible at that scale).
  '--low-detail=11',
  '--simplification=2',
  '--maximum-tile-bytes=1500000',
  '--drop-smallest-as-needed',
  '--no-feature-limit',
  '-L', `polities:${join(TMP, 'polities.ndjson')}`,
  '-L', `relations:${join(TMP, 'relations.ndjson')}`,
  '-L', `cultural:${join(TMP, 'cultural.ndjson')}`,
  '-L', `labels:${join(TMP, 'labels.ndjson')}`,
  '-r1',
];
if (!existsSync(join(TMP, 'polities.ndjson'))) throw new Error('missing ndjson');
console.log('running tippecanoe…');
execFileSync('tippecanoe', args, { stdio: 'inherit' });
console.log(`wrote ${out}`);
