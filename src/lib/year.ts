import type { ExpressionSpecification } from 'maplibre-gl';
import { ordinal } from '../../shared/format.ts';

export const MIN_YEAR = -123000;
export const MAX_YEAR = 2024;
/** Before this year the slider is log-compressed (deep prehistory); after it, linear. */
export const PIVOT_YEAR = -3400;
export const SLIDER_MAX = 1000;
const PIVOT_POS = 150;
const NOW = 2025;

const logAgo = (y: number) => Math.log(NOW - y);

export function posToYear(pos: number): number {
  if (pos <= PIVOT_POS) {
    const t = pos / PIVOT_POS;
    const l = logAgo(MIN_YEAR) + t * (logAgo(PIVOT_YEAR) - logAgo(MIN_YEAR));
    const y = NOW - Math.exp(l);
    // Round to sensible precision for deep time.
    const step = y < -20000 ? 1000 : y < -8000 ? 100 : 10;
    return Math.round(y / step) * step;
  }
  const t = (pos - PIVOT_POS) / (SLIDER_MAX - PIVOT_POS);
  return Math.round(PIVOT_YEAR + t * (MAX_YEAR - PIVOT_YEAR));
}

export function yearToPos(year: number): number {
  const y = clampYear(year);
  if (y <= PIVOT_YEAR) {
    return (PIVOT_POS * (logAgo(MIN_YEAR) - logAgo(y))) / (logAgo(MIN_YEAR) - logAgo(PIVOT_YEAR));
  }
  return PIVOT_POS + ((y - PIVOT_YEAR) / (MAX_YEAR - PIVOT_YEAR)) * (SLIDER_MAX - PIVOT_POS);
}

export const clampYear = (y: number) => Math.max(MIN_YEAR, Math.min(MAX_YEAR, Math.round(y)));

/** A clamped year the map can show; there is no year 0, so it becomes 1 CE. */
export const normalizeYear = (y: number) => clampYear(y) || 1;

/** Historians' convention: there is no year 0 (1 BCE is followed by 1 CE). */
export function stepYear(year: number, delta: number): number {
  let y = clampYear(year + delta);
  if (y === 0) y = delta > 0 ? 1 : -1;
  return y;
}

export function formatYear(y: number): string {
  if (y < 0) return `${Math.abs(y).toLocaleString('en-US')} BCE`;
  if (y === 0) return '1 BCE';
  return `${y} CE`;
}

export function formatRange(from: number, to: number): string {
  if (from < 0 && to < 0) return `${Math.abs(from).toLocaleString('en-US')}–${Math.abs(to).toLocaleString('en-US')} BCE`;
  return `${formatYear(from)} – ${formatYear(to)}`;
}

/** Parse "500 BC", "500 BCE", "-500", "1200", "1200 AD/CE". */
export function parseYear(input: string): number | null {
  const s = input.trim().toUpperCase().replace(/,/g, '');
  const m = /^(-?\d+)\s*(BCE|BC|CE|AD)?$/.exec(s);
  if (!m) return null;
  let y = Number(m[1]);
  if (m[2] === 'BC' || m[2] === 'BCE') y = -Math.abs(y);
  return clampYear(y);
}

/** MapLibre filter selecting features valid in `year`. */
export function yearFilter(year: number): ExpressionSpecification {
  return ['all', ['<=', ['get', 'from'], year], ['>=', ['get', 'to'], year]];
}

export const TICKS = [-100000, -10000, -2000, 1, 1000, 2024];

/** "2nd century BCE", or "c. 12,000 years ago" for deep prehistory. */
export function eraLabel(y: number): string {
  if (y < -10000) return `c. ${Math.round((NOW - y) / 1000).toLocaleString('en-US')},000 years ago`;
  if (y < -3000) return `${ordinal(Math.ceil(-y / 1000))} millennium BCE`;
  if (y <= 0) return `${ordinal(Math.max(1, Math.ceil(-y / 100)))} century BCE`;
  return `${ordinal(Math.ceil(y / 100))} century CE`;
}
