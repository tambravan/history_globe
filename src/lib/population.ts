// Population for the year on the slider: states (HYDE 3.3 estimates) and their cities (Reba et al. 2016).
import type { City, PopSeries, PopulationEntry } from '../../shared/types.ts';

/** People in `year`, interpolated geometrically between points (populations grow by rates); holds the end values outside the series. */
export function popAt(series: PopSeries, year: number): number {
  if (!series.length) return 0;
  if (year <= series[0][0]) return series[0][1];
  for (let i = 1; i < series.length; i++) {
    const [y1, p1] = series[i];
    if (year > y1) continue;
    const [y0, p0] = series[i - 1];
    const t = (year - y0) / (y1 - y0);
    return p0 > 0 && p1 > 0 ? p0 * (p1 / p0) ** t : p0 + (p1 - p0) * t;
  }
  return series[series.length - 1][1];
}

/** A state's estimated population in `year`, summing its shapes on the map then (0 if none). */
export function statePop(entry: PopulationEntry, year: number): number {
  if (year < entry.from || year > entry.to) return 0;
  let pop = 0;
  for (const [from, to, series] of entry.spans) if (from <= year && year <= to) pop += popAt(series, year);
  return pop;
}

export function topStates(entries: PopulationEntry[], year: number, n = 10): Array<{ entry: PopulationEntry; pop: number }> {
  const out: Array<{ entry: PopulationEntry; pop: number }> = [];
  for (const entry of entries) {
    const pop = statePop(entry, year);
    if (pop > 0) out.push({ entry, pop });
  }
  return out.sort((a, b) => b.pop - a.pop).slice(0, n);
}

/** City sizes are interpolated across gaps between records up to this long. */
const CITY_GAP = 400;
/** After a city's last record, or across a longer gap, its last size is carried this far. */
export const CITY_HOLD = 50;
/** From this year, city sizes come only from the UN's World Urbanization Prospects (see docs/DATA.md). */
export const MODERN_CITIES = 1950;

/** A city's size in `year`, or null if its records can't tell. */
export function cityPop(city: City, year: number): number | null {
  const { pops } = city;
  if (!pops.length) return null;
  // Older estimates aren't carried into the period the UN series covers.
  if (year >= MODERN_CITIES && pops[pops.length - 1][0] < MODERN_CITIES) return null;
  const i = pops.findIndex(([y]) => y >= year);
  // Before its first record a city hadn't yet reached the sources' size threshold.
  if (i === 0) return pops[0][0] === year ? pops[0][1] : null;
  const prev = pops[(i < 0 ? pops.length : i) - 1];
  const next = i < 0 ? undefined : pops[i];
  if (next?.[0] === year) return next[1];
  if (next && next[0] - prev[0] <= CITY_GAP) return popAt([prev, next], year);
  return year - prev[0] <= CITY_HOLD ? prev[1] : null;
}

/** The largest cities of known size inside state `name` in `year`. */
export function citiesOf(cities: City[], name: string, year: number, n = 8): Array<{ city: City; pop: number }> {
  const out: Array<{ city: City; pop: number }> = [];
  for (const city of cities) {
    if (!city.rulers.some(([from, to, s]) => s === name && from <= year && year <= to)) continue;
    const pop = cityPop(city, year);
    if (pop !== null) out.push({ city, pop });
  }
  return out.sort((a, b) => b.pop - a.pop).slice(0, n);
}

/** 1_234_567_890 → "1.23B", 12_400_000 → "12.4M", 123_000_000 → "123M", 850_400 → "850k". */
export function formatPop(n: number): string {
  if (n >= 999_500_000) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 99_950_000) return `${Math.round(n / 1e6)}M`;
  if (n >= 999_500) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1e3)}k`;
  return String(Math.round(n));
}
