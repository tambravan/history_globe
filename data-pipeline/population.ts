// Builds public/data/population.json (state populations: HYDE 3.3 summed inside Cliopatria borders)
// and public/data/cities.json (city sizes from Reba et al. 2016) from data/raw/hyde and data/raw/cities.
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import bbox from '@turf/bbox';
import { cityColumnYear, hydeYear, parseAscGrid, parseCsv, pointInGeometry, rasterize } from './lib.ts';
import { cityPop, formatPop, topStates } from '../src/lib/population.ts';
import type { City, PopSeries, PopulationEntry } from '../shared/types.ts';

const ROOT = join(import.meta.dirname, '..');
const RAW = join(ROOT, 'data/raw');
const HYDE = join(RAW, 'hyde');
const CITIES = join(RAW, 'cities');

type Feature = { properties: Record<string, any>; geometry: any };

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
const ranked = clio
  .filter((f) => !String(f.properties.MemberOf || '').split(';').some((m) => composites.has(m.trim())))
  .map((f) => {
    const p = f.properties;
    const name = p.Name.replace(/^\((.*)\)$/, '$1');
    // Timesteps bracketing the shape's years, so every year in it can be interpolated.
    const lo = steps.findLast((s) => s.year <= p.FromYear)?.year ?? steps[0]?.year ?? 0;
    const hi = steps.find((s) => s.year >= p.ToYear)?.year ?? steps.at(-1)?.year ?? 0;
    return {
      f, name, from: p.FromYear as number, to: p.ToYear as number, lo, hi,
      box: bbox(f as any) as [number, number, number, number], cells: rasterize(f.geometry), series: [] as PopSeries,
    };
  });
console.log(`population: ${ranked.length} state shapes (${composites.size} composites), ${steps.length} HYDE timesteps`);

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
      let sum = 0;
      for (const c of r.cells) sum += grid[c];
      r.series.push([year, sig3(sum)]);
    }
    console.log(`  ${file}: ${users.length} shapes (${((Date.now() - t) / 1000).toFixed(1)}s)`);
  }

  const entries = new Map<string, PopulationEntry & { peak: number }>();
  for (const r of ranked) {
    const p = r.f.properties;
    const area = p.Area || 0;
    let e = entries.get(r.name);
    if (!e) {
      e = { name: r.name, wikipedia: p.Wikipedia || '', wikidata: p.Wikidata || '', from: r.from, to: r.to, bbox: r.box, spans: [], peak: area };
      entries.set(r.name, e);
    }
    e.from = Math.min(e.from, r.from);
    e.to = Math.max(e.to, r.to);
    if (area > e.peak) { e.peak = area; e.bbox = r.box; }
    e.spans.push([r.from, r.to, r.series]);
  }
  const population = [...entries.values()].map(({ peak, ...e }) => ({ ...e, bbox: e.bbox.map((n) => +n.toFixed(2)) as PopulationEntry['bbox'] }));
  writeFileSync(join(ROOT, 'public/data/population.json'), JSON.stringify(population));
  console.log(`wrote public/data/population.json (${population.length} states)`);
  for (const y of [-1000, 117, 1500, 1900]) {
    console.log(`  ${y}: ${topStates(population, y, 6).map((s) => `${s.entry.name} ${formatPop(s.pop)}`).join(', ')}`);
  }
}

// --- Cities -------------------------------------------------------------------
const csvs = existsSync(CITIES) ? readdirSync(CITIES).filter((f) => f.toLowerCase().endsWith('.csv')) : [];
if (!csvs.length) {
  console.warn('cities: no CSV in data/raw/cities, skipping (see README)');
  process.exit(0);
}

// Rows are either one per city and year (`year`, `pop` columns, as in the SEDAC spreadsheet exported
// to CSV) or one per city with a column per year (`BC_3700` … `AD_2000`).
const cities = new Map<string, City>();
const records = new Map<City, Map<number, number[]>>();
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

const SHORE = 0.2; // about 20 km
const AROUND = Array.from({ length: 8 }, (_, k) => [SHORE * Math.cos((k * Math.PI) / 4), SHORE * Math.sin((k * Math.PI) / 4)]);
let unruled = 0;
const out = [...cities.values()].filter((c) => c.pops.length);
for (const c of out) {
  const near = (r: (typeof ranked)[number]) =>
    r.box[0] - SHORE <= c.lon && c.lon <= r.box[2] + SHORE && r.box[1] - SHORE <= c.lat && c.lat <= r.box[3] + SHORE;
  const candidates = ranked.filter(near);
  const exact = candidates.filter((r) => pointInGeometry(r.f.geometry, c.lon, c.lat));
  // Port cities often geocode just offshore of the simplified coastline (Istanbul, Venice): in years
  // when no state contains the point itself, take states whose border is within SHORE degrees.
  const offshore = candidates.filter((r) =>
    !exact.includes(r) &&
    !exact.some((e) => e.from <= r.to && r.from <= e.to) &&
    AROUND.some(([dx, dy]) => pointInGeometry(r.f.geometry, c.lon + dx, c.lat + dy)));
  const spans = [...exact, ...offshore]
    .map((r) => [r.from, r.to, r.name] as [number, number, string])
    .sort((a, b) => a[0] - b[0]);
  // Join consecutive shapes of the same state into one span.
  for (const s of spans) {
    const last = c.rulers.find((x) => x[2] === s[2] && x[1] + 1 >= s[0] && x[0] <= s[0]);
    if (last) last[1] = Math.max(last[1], s[1]);
    else c.rulers.push([...s]);
  }
  if (!c.rulers.length) unruled++;
}
writeFileSync(join(ROOT, 'public/data/cities.json'), JSON.stringify(out));
console.log(`wrote public/data/cities.json (${out.length} cities; ${unruled} never inside a mapped state)`);
for (const y of [117, 1500]) {
  const big = out.map((c) => ({ c, p: cityPop(c, y) ?? 0 })).sort((a, b) => b.p - a.p).slice(0, 5);
  console.log(`  ${y}: ${big.map(({ c, p }) => `${c.name} ${formatPop(p)}`).join(', ')}`);
}
