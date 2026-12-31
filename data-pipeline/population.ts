// Builds public/data/population.json (state populations: HYDE 3.3 summed inside Cliopatria borders) and
// public/data/cities.json (city sizes: Reba et al. 2016 before 1950, UN World Urbanization Prospects 2018
// from 1950) from data/raw/hyde, data/raw/cities and data/raw/wup2018. Every rule here that affects the
// numbers is explained in docs/DATA.md; keep the two in step.
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import bbox from '@turf/bbox';
import {
  assignRulers, cityColumnYear, distanceKm, GRID_H, GRID_W, hydeYear, parseAscGrid, parseCsv, pointInGeometry, rasterize,
} from './lib.ts';
import { CITY_NAMES, OCCUPATIONS } from './corrections.ts';
import { CITY_HOLD, MODERN_CITIES, citiesOf, cityPop, formatPop, topStates } from '../src/lib/population.ts';
import type { City, PopSeries, PopulationEntry } from '../shared/types.ts';

const ROOT = join(import.meta.dirname, '..');
const RAW = join(ROOT, 'data/raw');
const HYDE = join(RAW, 'hyde');
const CITIES = join(RAW, 'cities');
const WUP = join(RAW, 'wup2018');

type Feature = { properties: Record<string, any>; geometry: any };
type Box = [number, number, number, number];
const boxesOverlap = (a: Box, b: Box) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
const strip = (name: string) => name.replace(/^\((.*)\)$/, '$1');

// --- HYDE timesteps ---------------------------------------------------------
// Either the downloaded `<year>_pop.zip` files or the `popc_<year>.asc` grids extracted from them.
const byYear = new Map<number, string>();
for (const f of existsSync(HYDE) ? readdirSync(HYDE) : []) {
  const year = hydeYear(f);
  if (year === null || !(/^popc_.*\.asc$/i.test(f) || /_pop\.zip$/i.test(f))) continue;
  if (!byYear.has(year) || f.endsWith('.asc')) byYear.set(year, f); // prefer extracted grids
}
const steps = [...byYear].map(([year, file]) => ({ year, file })).sort((a, b) => a.year - b.year);

function loadGrid(file: string): Float32Array {
  const path = join(HYDE, file);
  if (file.endsWith('.asc')) return parseAscGrid(readFileSync(path));
  const entry = execFileSync('unzip', ['-Z1', path], { encoding: 'utf8' }).split('\n').find((e) => /(^|\/)popc_[^/]*\.asc$/i.test(e));
  if (!entry) throw new Error(`no popc_*.asc in ${file}`);
  return parseAscGrid(execFileSync('unzip', ['-p', path, entry], { maxBuffer: 1 << 30 }));
}

// --- States to rank -----------------------------------------------------------
// Composite states (e.g. "(British Empire)") have their own union shape; rank them instead of their
// members, so an empire isn't listed alongside its own colonies. Alliances (RELATION) aren't states.
const clioFile = readdirSync(RAW).find((f) => f.startsWith('cliopatria') && f.endsWith('.geojson'));
if (!clioFile) throw new Error('Cliopatria geojson not found in data/raw');
const clio = (JSON.parse(readFileSync(join(RAW, clioFile), 'utf8')).features as Feature[]).filter((f) => f.geometry && f.properties.Type === 'POLITY');
const composites = new Set(clio.filter((f) => f.properties.Name.startsWith('(') && f.properties.Components).map((f) => f.properties.Name));

// Occupied land is removed from the occupier's shapes (see corrections.ts).
const masks = OCCUPATIONS.map((o) => {
  let geom: any;
  if ('box' in o.mask) {
    const [w, s, e, n] = o.mask.box;
    geom = { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] };
  } else {
    const { name, year } = o.mask;
    const f = clio.find((x) => strip(x.properties.Name) === name && x.properties.FromYear <= year && year <= x.properties.ToYear);
    if (!f) throw new Error(`correction mask not found: ${name} in ${year}`);
    geom = f.geometry;
  }
  return { ...o, geom, cells: new Set(rasterize(geom)), used: 0 };
});

const ranked = clio
  .filter((f) => !String(f.properties.MemberOf || '').split(';').some((m) => composites.has(m.trim())))
  .map((f) => {
    const p = f.properties;
    const name = strip(p.Name);
    const occ = masks.filter((m) => m.state === name && m.from <= p.ToYear && p.FromYear <= m.to);
    let cells = rasterize(f.geometry);
    if (occ.length) {
      const before = cells.length;
      cells = cells.filter((c) => !occ.some((m) => m.cells.has(c)));
      for (const m of occ) m.used += before - cells.length > 0 ? 1 : 0;
    }
    // Timesteps bracketing the shape's years, so every year in it can be interpolated.
    const lo = steps.findLast((s) => s.year <= p.FromYear)?.year ?? steps[0]?.year ?? 0;
    const hi = steps.find((s) => s.year >= p.ToYear)?.year ?? steps.at(-1)?.year ?? 0;
    return {
      f, name, from: p.FromYear as number, to: p.ToYear as number, lo, hi, area: (p.Area as number) || 0, occ,
      box: bbox(f as any) as Box, cells, series: [] as PopSeries,
    };
  });
type Shape = (typeof ranked)[number];
console.log(`population: ${ranked.length} state shapes (${composites.size} composites), ${steps.length} HYDE timesteps`);
for (const m of masks) if (!m.used) console.warn(`  correction had no effect: ${m.state} ${m.from}–${m.to} (${m.note})`);

// Where two states' shapes overlap in the same year, the land counts only for the smaller (more
// local) one, so nobody is counted twice. Record, per shape, the cells smaller shapes share with it.
const mark = new Uint8Array(GRID_W * GRID_H);
const overlaps = new Map<Shape, Array<{ from: number; to: number; cells: Uint32Array }>>();
for (const s of ranked) {
  let marked = false;
  for (const o of ranked) {
    if (o.area >= s.area || o.name === s.name || o.to < s.from || s.to < o.from || !boxesOverlap(s.box, o.box)) continue;
    if (!marked) { for (const c of s.cells) mark[c] = 1; marked = true; }
    const shared = o.cells.filter((c) => mark[c] === 1);
    if (shared.length) (overlaps.get(s) ?? overlaps.set(s, []).get(s)!).push({ from: o.from, to: o.to, cells: shared });
  }
  if (marked) for (const c of s.cells) mark[c] = 0;
}
console.log(`  ${overlaps.size} shapes overlap a smaller state at some point; shared land goes to the smaller one`);

// Cities only need the borders, so they're still built without HYDE grids.
if (!steps.length) console.warn('population: no HYDE grids in data/raw/hyde, skipping state totals (see README)');
else {
  const sig3 = (n: number) => (n > 0 ? Number(n.toPrecision(3)) : 0);
  for (const { year, file } of steps) {
    const users = ranked.filter((r) => r.lo <= year && year <= r.hi);
    if (!users.length) continue;
    const t = Date.now();
    const grid = loadGrid(file);
    for (const r of users) {
      // Overlaps are judged within the shape's own years (timesteps outside them only bracket it).
      const y = Math.min(Math.max(year, r.from), r.to);
      const shared = overlaps.get(r)?.filter((o) => o.from <= y && y <= o.to) ?? [];
      for (const o of shared) for (const c of o.cells) mark[c] = 1;
      let sum = 0;
      for (const c of r.cells) if (!mark[c]) sum += grid[c];
      for (const o of shared) for (const c of o.cells) mark[c] = 0;
      r.series.push([year, sig3(sum)]);
    }
    console.log(`  ${file}: ${users.length} shapes (${((Date.now() - t) / 1000).toFixed(1)}s)`);
  }

  const entries = new Map<string, PopulationEntry & { peak: number }>();
  for (const r of ranked) {
    const p = r.f.properties;
    let e = entries.get(r.name);
    if (!e) {
      e = { name: r.name, wikipedia: p.Wikipedia || '', wikidata: p.Wikidata || '', from: r.from, to: r.to, bbox: r.box, spans: [], peak: r.area };
      entries.set(r.name, e);
    }
    e.from = Math.min(e.from, r.from);
    e.to = Math.max(e.to, r.to);
    if (r.area > e.peak) { e.peak = r.area; e.bbox = r.box; }
    e.spans.push([r.from, r.to, r.series]);
  }
  const population = [...entries.values()].map(({ peak, ...e }) => ({ ...e, bbox: e.bbox.map((n) => +n.toFixed(2)) as PopulationEntry['bbox'] }));
  writeFileSync(join(ROOT, 'public/data/population.json'), JSON.stringify(population));
  console.log(`wrote public/data/population.json (${population.length} states)`);
  for (const y of [-1000, 117, 1500, 1900, 1950, 2000, 2020]) {
    console.log(`  ${y}: ${topStates(population, y, 6).map((s) => `${s.entry.name} ${formatPop(s.pop)}`).join(', ')}`);
  }
}

// --- Cities: historical estimates (Reba et al. 2016), before 1950 ---------------
const csvs = existsSync(CITIES) ? readdirSync(CITIES).filter((f) => f.toLowerCase().endsWith('.csv')) : [];
if (!csvs.length) {
  console.warn('cities: no CSV in data/raw/cities, skipping (see README)');
  process.exit(0);
}

// Rows are either one per city and year (`year`, `pop` columns, as in the SEDAC spreadsheet exported
// to CSV) or one per city with a column per year (`BC_3700` … `AD_2000`).
const cities = new Map<string, City>();
const records = new Map<City, Map<number, number[]>>();
let modernDropped = 0;
for (const file of csvs) {
  const [head, ...rows] = parseCsv(readFileSync(join(CITIES, file), 'utf8'));
  const col = (re: RegExp) => head.findIndex((h) => re.test(h.trim()));
  const iName = col(/^city$/i), iLat = col(/^lat/i), iLon = col(/^(lon|lng)/i), iId = col(/^cityid$/i);
  const iYear = col(/^year$/i), iPop = col(/^pop(ulation)?$/i);
  if (iName < 0 || iLat < 0 || iLon < 0) { console.warn(`cities: ${file} has no City/Latitude/Longitude columns, skipped`); continue; }
  const yearCols = head.map(cityColumnYear);
  for (const row of rows) {
    const name = row[iName]?.trim(), lat = Number(row[iLat]), lon = Number(row[iLon]);
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) continue;
    const key = row[iId] || `${name.toLowerCase()}|${Math.round(lat)}|${Math.round(lon)}`;
    let c = cities.get(key);
    if (!c) {
      cities.set(key, (c = { name, lon: +lon.toFixed(2), lat: +lat.toFixed(2), pops: [], rulers: [] }));
      records.set(c, new Map());
    }
    const byYear = records.get(c)!;
    const add = (y: number | null, pop: number) => {
      if (y === null || !(pop > 0)) return;
      // Its 1950+ figures mix metro areas and city limits; the UN series replaces them.
      if (y >= MODERN_CITIES) { modernDropped++; return; }
      byYear.set(y, [...(byYear.get(y) ?? []), pop]);
    };
    if (iYear >= 0 && iPop >= 0) add(Number(row[iYear]), Number(row[iPop]));
    else yearCols.forEach((y, i) => add(y, Number(row[i])));
  }
}
// The Chandler and Modelski tables overlap; where both give a figure for a year, use their mean.
for (const [c, byYear] of records) {
  c.pops = [...byYear].map(([y, ps]) => [y, Math.round(ps.reduce((a, b) => a + b, 0) / ps.length)] as [number, number]).sort((a, b) => a[0] - b[0]);
}
const historical = [...cities.values()];

// --- Cities: UN World Urbanization Prospects 2018, from 1950 ----------------------
// Urban agglomerations of 300,000+ in 2018, every 5 years. Each is joined to the historical city it
// grew from: one the UN name mentions within 40 km (the first-mentioned if several), else, for a city
// with a record since 1800, the largest within 6 km. Ancient sites near a modern city stay separate.
const norm = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '').replace(/city$/, '');
const named = (n: string) => CITY_NAMES[n] ?? n;
/** "Kinki M.M.A. (Osaka)" → Osaka, "Guangzhou, Guangdong" → Guangzhou, "Dubayy (Dubai)" → Dubai. */
function displayName(n: string): string {
  if (CITY_NAMES[n]) return CITY_NAMES[n];
  const paren = /\((.+)\)\s*$/.exec(n);
  if (/M\.M\.A\./.test(n)) return paren ? paren[1].trim() : n.replace(/\s*M\.M\.A\.\s*$/, '');
  const s = n.replace(/,.*$/, '').trim();
  const m = /^(.+?)\s*\((.+)\)$/.exec(s);
  // Usually the local name comes first with the English one in brackets; brackets describing the area are dropped.
  if (m) return /^(incl|including|the )/i.test(m[2]) ? m[1].trim() : m[2].trim();
  return s;
}

const out: City[] = [];
const matched = new Set<City>();
let byName = 0, byDistance = 0, unmatchedWup = 0;
const wupFile = existsSync(WUP) ? readdirSync(WUP).find((f) => f.toLowerCase().endsWith('.csv')) : undefined;
if (!wupFile) console.warn('cities: no WUP 2018 CSV in data/raw/wup2018, so no city sizes after 1950 (see README)');
else {
  const rows = parseCsv(readFileSync(join(WUP, wupFile), 'utf8'));
  const hi = rows.findIndex((r) => r[0] === 'Index');
  const head = rows[hi];
  const iName = head.indexOf('Urban Agglomeration'), iLat = head.indexOf('Latitude'), iLon = head.indexOf('Longitude');
  // Figures after the slider's last year are projections; keep the next one so the last years interpolate.
  const years = head.map((h) => (/^\d{4}$/.test(h) && +h <= 2025 ? +h : null));
  const aggs = rows.slice(hi + 1).filter((r) => r[iName]).map((r) => ({
    name: r[iName].trim(), lon: Number(r[iLon]), lat: Number(r[iLat]),
    pops: years.flatMap((y, i) => (y !== null && Number(r[i]) > 0 ? [[y, Math.round(Number(r[i]) * 1000)] as [number, number]] : [])),
  })).sort((a, b) => b.pops.at(-1)![1] - a.pops.at(-1)![1]);

  for (const a of aggs) {
    const aliases = a.name.split(/\s*[(),/]\s*|-/).map(norm).filter(Boolean);
    const near = historical
      .filter((c) => !matched.has(c) && c.pops.length)
      .map((c) => ({ c, d: distanceKm(a.lon, a.lat, c.lon, c.lat), alias: aliases.indexOf(norm(c.name)) }))
      .filter(({ d }) => d <= 40);
    const maxPop = (c: City) => Math.max(...c.pops.map((p) => p[1]));
    const byAlias = near.filter((x) => x.alias >= 0).sort((x, y) => x.alias - y.alias || x.d - y.d)[0];
    const close = byAlias ?? near
      .filter(({ c, d }) => d <= 6 && c.pops.at(-1)![0] >= 1800)
      .sort((x, y) => maxPop(y.c) - maxPop(x.c))[0];
    if (close) {
      if (process.env.DEBUG_CITIES) console.log(`MATCH\t${byAlias ? 'name' : 'dist'}\t${Math.round(close.d)}\t${close.c.name}\t${a.name}\t${displayName(a.name)}`);
      byAlias ? byName++ : byDistance++;
      matched.add(close.c);
      out.push({ ...close.c, name: CITY_NAMES[a.name] ?? named(close.c.name), pops: [...close.c.pops, ...a.pops] });
    } else {
      unmatchedWup++;
      if (process.env.DEBUG_CITIES) console.log(`NEW\t${a.name}\t${displayName(a.name)}`);
      out.push({ name: displayName(a.name), lon: +a.lon.toFixed(2), lat: +a.lat.toFixed(2), pops: a.pops, rulers: [] });
    }
  }
}
for (const c of historical) if (!matched.has(c) && c.pops.length) out.push({ ...c, name: named(c.name) });
console.log(`cities: dropped ${modernDropped} historical records from ${MODERN_CITIES} on; UN agglomerations joined to a historical city by name ${byName}, by distance ${byDistance}, new ${unmatchedWup}`);

// --- Which state each city lay in ---------------------------------------------
const SHORE = 0.2; // about 20 km
const AROUND = Array.from({ length: 8 }, (_, k) => [SHORE * Math.cos((k * Math.PI) / 4), SHORE * Math.sin((k * Math.PI) / 4)]);
const inside = (r: Shape, lon: number, lat: number) =>
  pointInGeometry(r.f.geometry, lon, lat) && !r.occ.some((m) => pointInGeometry(m.geom, lon, lat));
let unruled = 0;
for (const c of out) {
  const candidates = ranked.filter((r) =>
    r.box[0] - SHORE <= c.lon && c.lon <= r.box[2] + SHORE && r.box[1] - SHORE <= c.lat && c.lat <= r.box[3] + SHORE);
  const exact = candidates.filter((r) => inside(r, c.lon, c.lat));
  // Port cities often geocode just offshore of the simplified coastline (Istanbul, Venice): in years
  // when no state contains the point itself, take states whose border is within SHORE degrees.
  const offshore = candidates.filter((r) =>
    !exact.includes(r) &&
    !exact.some((e) => e.from <= r.to && r.from <= e.to) &&
    AROUND.some(([dx, dy]) => inside(r, c.lon + dx, c.lat + dy)));
  c.rulers = assignRulers([...exact, ...offshore], [c.pops[0][0], c.pops.at(-1)![0] + CITY_HOLD]);
  if (!c.rulers.length) unruled++;
}
writeFileSync(join(ROOT, 'public/data/cities.json'), JSON.stringify(out));
console.log(`wrote public/data/cities.json (${out.length} cities; ${unruled} never inside a mapped state)`);
for (const y of [117, 1500, 1900, 2020]) {
  const big = out.map((c) => ({ c, p: cityPop(c, y) ?? 0 })).sort((a, b) => b.p - a.p).slice(0, 6);
  console.log(`  ${y}: ${big.map(({ c, p }) => `${c.name} ${formatPop(p)}`).join(', ')}`);
}
for (const y of [1900, 1950, 2000, 2024]) {
  console.log(`  USA ${y}: ${citiesOf(out, 'United States of America', y, 6).map(({ city, pop }) => `${city.name} ${formatPop(pop)}`).join(', ')}`);
}
