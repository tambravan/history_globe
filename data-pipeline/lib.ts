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
