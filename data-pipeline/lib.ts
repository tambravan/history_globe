// Pure helpers shared by the pipeline (and unit-tested).

/** Parse a historical-basemaps filename like `world_bc323.geojson` → -323. */
export function snapshotYear(filename: string): number | null {
  const m = /^world_(bc)?(\d+)\.geojson$/.exec(filename);
  if (!m) return null;
  const y = Number(m[2]);
  return m[1] ? -y : y;
}

/**
 * Turn sorted snapshot years into [from, to] validity ranges: each snapshot is
 * shown from its own year until the year before the next snapshot. The last
 * snapshot extends to `endYear`.
 */
export function snapshotRanges(years: number[], endYear: number): Array<[number, number]> {
  const sorted = [...years].sort((a, b) => a - b);
  return sorted.map((y, i) => [y, i + 1 < sorted.length ? sorted[i + 1] - 1 : endYear]);
}

/** Stable, pleasant color for a name so a polity keeps its color across years. */
export function colorFor(name: string): string {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h >>>= 0;
  const hue = h % 360;
  const sat = 45 + ((h >>> 9) % 25);
  const light = 52 + ((h >>> 17) % 14);
  return hslToHex(hue, sat, light);
}

function hslToHex(h: number, s: number, l: number): string {
  s /= 100;
  l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const hex = (x: number) => Math.round(x * 255).toString(16).padStart(2, '0');
  return `#${hex(f(0))}${hex(f(8))}${hex(f(4))}`;
}

const GENERIC = /\b(the|of|empire|kingdom|dynasty|caliphate|sultanate|khanate|khaganate|republic|state|states|confederation|polity)\b/g;

/** Loose key for matching the same polity across datasets ("Han Empire" ≈ "Han"). */
export function nameKey(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // strip diacritics
    .replace(/[()'’.,-]/g, ' ')
    .replace(GENERIC, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Population grids are summed at 10 arcminutes (HYDE's 5' grid aggregated 2×2). */
export const GRID_W = 2160;
export const GRID_H = 1080;

/** Parse a HYDE file name like `popc_3000BC.asc` or `1000AD_pop.zip` → -3000 / 1000. */
export function hydeYear(filename: string): number | null {
  const m = /(\d+)(AD|BC)/i.exec(filename);
  if (!m) return null;
  const y = Number(m[1]);
  return m[2].toUpperCase() === 'BC' ? -y : y;
}

/** Fast float parse of buf[start, end) (ASCII grids hold millions of numbers). */
function parseNumber(buf: Uint8Array, start: number, end: number): number {
  let i = start, sign = 1, v = 0;
  if (buf[i] === 45) { sign = -1; i++; } // '-'
  while (i < end && buf[i] >= 48 && buf[i] <= 57) v = v * 10 + buf[i++] - 48;
  if (buf[i] === 46) { // '.'
    let scale = 0.1;
    for (i++; i < end && buf[i] >= 48 && buf[i] <= 57; i++, scale /= 10) v += (buf[i] - 48) * scale;
  }
  if (i < end) return Number(Buffer.from(buf.subarray(start, end)).toString('latin1')); // exponent etc.
  return sign * v;
}

/**
 * Parse a global ESRI ASCII grid of counts (e.g. HYDE `popc_*.asc`, north row first) and sum
 * its cells into a `w`×`h` grid. The source resolution must divide evenly into the target.
 */
export function parseAscGrid(buf: Uint8Array, w = GRID_W, h = GRID_H): Float32Array {
  const header: Record<string, number> = {};
  let pos = 0;
  for (;;) {
    const eol = buf.indexOf(10, pos);
    const line = Buffer.from(buf.subarray(pos, eol < 0 ? buf.length : eol)).toString('latin1').trim();
    const m = /^([a-z_]+)\s+(\S+)$/i.exec(line);
    if (!m) break;
    header[m[1].toLowerCase()] = Number(m[2]);
    pos = eol + 1;
  }
  const { ncols, nrows, xllcorner = -180, yllcorner = -90, nodata_value = -9999 } = header;
  const fx = ncols / w, fy = nrows / h;
  if (!Number.isInteger(fx) || !Number.isInteger(fy) || Math.abs(xllcorner + 180) > 1e-6 || Math.abs(yllcorner + 90) > 1e-6) {
    throw new Error(`unexpected grid: ${ncols}×${nrows} from (${xllcorner}, ${yllcorner})`);
  }
  const out = new Float32Array(w * h);
  const n = ncols * nrows, len = buf.length;
  let idx = 0;
  while (idx < n) {
    while (pos < len && buf[pos] <= 32) pos++;
    if (pos >= len) break;
    const start = pos;
    while (pos < len && buf[pos] > 32) pos++;
    const v = parseNumber(buf, start, pos);
    if (v > 0 && v !== nodata_value) {
      const r = Math.floor(idx / ncols);
      out[Math.floor(r / fy) * w + Math.floor((idx - r * ncols) / fx)] += v;
    }
    idx++;
  }
  if (idx < n) throw new Error(`grid ended after ${idx} of ${n} cells`);
  return out;
}

const ringsOf = (geom: any): number[][][] =>
  geom.type === 'Polygon' ? geom.coordinates : geom.type === 'MultiPolygon' ? geom.coordinates.flat() : [];

/**
 * Indices (row × w + col, north row first) of the `w`×`h` global grid cells whose centres lie
 * inside a (Multi)Polygon, by even-odd scanline fill. A shape too small to contain any cell
 * centre gets the cell under its bbox centre, so tiny states still count.
 */
export function rasterize(geom: any, w = GRID_W, h = GRID_H): Uint32Array {
  const rows = new Map<number, number[]>();
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const ring of ringsOf(geom)) {
    for (let k = 0; k < ring.length; k++) {
      const a = ring[k], b = ring[(k + 1) % ring.length];
      const x1 = ((a[0] + 180) / 360) * w, y1 = ((90 - a[1]) / 180) * h;
      const x2 = ((b[0] + 180) / 360) * w, y2 = ((90 - b[1]) / 180) * h;
      minX = Math.min(minX, x1); maxX = Math.max(maxX, x1); minY = Math.min(minY, y1); maxY = Math.max(maxY, y1);
      if (y1 === y2) continue;
      // Rows whose centre line (j + 0.5) the edge crosses, half-open so shared vertices count once.
      const lo = Math.max(0, Math.ceil(Math.min(y1, y2) - 0.5));
      const hi = Math.min(h - 1, Math.ceil(Math.max(y1, y2) - 0.5) - 1);
      for (let j = lo; j <= hi; j++) {
        const yc = j + 0.5;
        let xs = rows.get(j);
        if (!xs) rows.set(j, (xs = []));
        xs.push(x1 + ((yc - y1) * (x2 - x1)) / (y2 - y1));
      }
    }
  }
  const cells: number[] = [];
  for (const [j, xs] of rows) {
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil(xs[k] - 0.5)), to = Math.min(w - 1, Math.ceil(xs[k + 1] - 0.5) - 1);
      for (let i = from; i <= to; i++) cells.push(j * w + i);
    }
  }
  if (!cells.length && minX <= maxX) {
    const i = Math.min(w - 1, Math.max(0, Math.floor((minX + maxX) / 2)));
    const j = Math.min(h - 1, Math.max(0, Math.floor((minY + maxY) / 2)));
    cells.push(j * w + i);
  }
  return Uint32Array.from(cells);
}

/** Whether [lon, lat] lies inside a (Multi)Polygon (even-odd rule). */
export function pointInGeometry(geom: any, lon: number, lat: number): boolean {
  let inside = false;
  for (const ring of ringsOf(geom)) {
    for (let k = 0, l = ring.length - 1; k < ring.length; l = k++) {
      const [xk, yk] = ring[k], [xl, yl] = ring[l];
      if (yk > lat !== yl > lat && lon < ((xl - xk) * (lat - yk)) / (yl - yk) + xk) inside = !inside;
    }
  }
  return inside;
}

/** Minimal RFC 4180 CSV parser → rows of fields. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== '')) rows.push(row);
  return rows;
}

/** Year of a wide-format city column like `BC_3700`, `AD 1000`, or `1000AD`; null for other columns. */
export function cityColumnYear(col: string): number | null {
  const c = col.trim().toUpperCase();
  const m = /^(BC|AD)[ _]?(\d+)$/.exec(c);
  const n = m ? null : /^(\d+)[ _]?(BC|AD)$/.exec(c);
  const [era, year] = m ? [m[1], m[2]] : n ? [n[2], n[1]] : [];
  if (!era) return null;
  return era === 'BC' ? -Number(year) : Number(year);
}

/**
 * The state a place belonged to, year by year, from the shapes containing it. Where shapes
 * overlap in a year, the smallest (most local) state wins. Consecutive years are joined into
 * [from, to, state] spans, optionally clipped to `range`.
 */
export function assignRulers(
  shapes: Array<{ from: number; to: number; name: string; area: number }>,
  range: [number, number] = [-Infinity, Infinity],
): Array<[number, number, string]> {
  const live = shapes.filter((s) => s.from <= range[1] && range[0] <= s.to);
  const cuts = [...new Set(live.flatMap((s) => [Math.max(s.from, range[0]), Math.min(s.to, range[1]) + 1]))].sort((a, b) => a - b);
  const out: Array<[number, number, string]> = [];
  for (let k = 0; k + 1 < cuts.length; k++) {
    const a = cuts[k], b = cuts[k + 1] - 1;
    let best: (typeof live)[number] | undefined;
    for (const s of live) if (s.from <= a && b <= s.to && (!best || s.area < best.area)) best = s;
    if (!best) continue;
    const last = out.at(-1);
    if (last && last[2] === best.name && last[1] + 1 === a) last[1] = b;
    else out.push([a, b, best.name]);
  }
  return out;
}

/** Great-circle distance in km. */
export function distanceKm(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}
