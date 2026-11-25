import { describe, expect, it } from 'vitest';
import { eraLabel, formatYear, parseYear, posToYear, stepYear, yearFilter, yearToPos, MIN_YEAR, MAX_YEAR, SLIDER_MAX } from '../src/lib/year.ts';
import { snapshotRanges, snapshotYear, colorFor, nameKey } from '../data-pipeline/lib.ts';
import { densify, routeProgress, migrationGeoJSON, type Migration } from '../src/lib/migrations.ts';
import { layout } from '../src/lib/content.ts';

describe('year scale', () => {
  it('maps the slider ends to the year range', () => {
    expect(posToYear(0)).toBe(MIN_YEAR);
    expect(posToYear(SLIDER_MAX)).toBe(MAX_YEAR);
  });
  it('round-trips years in the linear range', () => {
    for (const y of [-3000, -500, 1, 117, 1453, 2000]) expect(posToYear(yearToPos(y))).toBe(y);
  });
  it('is monotonic', () => {
    let prev = -Infinity;
    for (let p = 0; p <= SLIDER_MAX; p += 5) {
      const y = posToYear(p);
      expect(y).toBeGreaterThanOrEqual(prev);
      prev = y;
    }
  });
  it('skips year 0 and formats BCE/CE', () => {
    expect(stepYear(-1, 1)).toBe(1);
    expect(stepYear(1, -1)).toBe(-1);
    expect(formatYear(-500)).toBe('500 BCE');
    expect(formatYear(1453)).toBe('1453 CE');
  });
  it('parses typed years', () => {
    expect(parseYear('500 BC')).toBe(-500);
    expect(parseYear('500 bce')).toBe(-500);
    expect(parseYear('-44')).toBe(-44);
    expect(parseYear('1,200 AD')).toBe(1200);
    expect(parseYear('nonsense')).toBeNull();
  });
  it('builds an inclusive year filter', () => {
    expect(yearFilter(117)).toEqual(['all', ['<=', ['get', 'from'], 117], ['>=', ['get', 'to'], 117]]);
  });
});

describe('snapshot ranges', () => {
  it('parses basemap filenames', () => {
    expect(snapshotYear('world_bc323.geojson')).toBe(-323);
    expect(snapshotYear('world_1492.geojson')).toBe(1492);
    expect(snapshotYear('places.geojson')).toBeNull();
  });
  it('makes contiguous, non-overlapping ranges', () => {
    expect(snapshotRanges([1000, -500, 100], 2024)).toEqual([[-500, 99], [100, 999], [1000, 2024]]);
  });
  it('gives stable colors', () => {
    expect(colorFor('Roman Empire')).toBe(colorFor('Roman Empire'));
    expect(colorFor('Roman Empire')).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('migration routes', () => {
  const path: Array<[number, number, number]> = [[0, 0, 100], [10, 0, 200], [20, 0, 300]];
  it('densifies with interpolated years', () => {
    const d = densify(path);
    expect(d[0][2]).toBe(100);
    expect(d.at(-1)![2]).toBe(300);
    expect(d.length).toBeGreaterThan(path.length);
  });
  it('reports progress at a given year', () => {
    const d = densify(path);
    expect(routeProgress(d, 50).head).toBeNull();
    const mid = routeProgress(d, 250);
    expect(mid.head![0]).toBeCloseTo(15, 0);
    expect(routeProgress(d, 400).head![0]).toBeCloseTo(20, 5);
  });
  it('unwraps paths across the antimeridian', () => {
    const d = densify([[178, -18, 0], [-175, -21, 10]]);
    for (let i = 1; i < d.length; i++) expect(Math.abs(d[i][0] - d[i - 1][0])).toBeLessThan(10);
  });
  it('shows migrations only inside their date range', () => {
    const m: Migration = {
      id: 'b', name: 'Bantu', kind: 'migration', style: 'route', fromYear: -1500, toYear: 500, peoples: [],
      confidence: 'moderate', wikipedia: 'Bantu expansion', summary: '', sources: [],
      paths: [[[10, 6, -1500], [28, -31, 500]]],
    };
    expect(migrationGeoJSON([m], -2000).features).toHaveLength(0);
    expect(migrationGeoJSON([m], 0).features.length).toBeGreaterThan(0);
    expect(migrationGeoJSON([m], 600).features).toHaveLength(0);
  });
});

describe('citation layout', () => {
  it('splits headings and paragraphs and numbers unique citations', () => {
    const cite = { doc: 0, quote: 'Rome was founded', url: 'u', verified: true };
    const { paras, cites } = layout([
      { text: '## Overview\n\n', citations: [] },
      { text: 'Rome grew large.', citations: [cite] },
      { text: ' It later split.', citations: [cite, { doc: 1, quote: 'split', url: 'v', verified: true }] },
      { text: '\n\n## Religion\n\nMany gods.', citations: [] },
    ]);
    expect(paras.map((p) => p.kind)).toEqual(['h', 'p', 'h', 'p']);
    expect(paras[0].inlines[0].text).toBe('Overview');
    expect(cites).toHaveLength(2);
    expect(paras[1].inlines[0].cites).toEqual([0]);
    expect(paras[1].inlines[1].cites).toEqual([0, 1]);
  });
});

describe('citation punctuation', () => {
  it('moves punctuation that follows a marker back before it', () => {
    const c = { doc: 0, quote: 'q', url: 'u', verified: true };
    const { paras } = layout([
      { text: 'Founded in 209 BC ', citations: [c] },
      { text: '. Next sentence.', citations: [] },
    ]);
    expect(paras[0].inlines[0].text).toBe('Founded in 209 BC.');
    expect(paras[0].inlines[0].cites).toEqual([0]);
    expect(paras[0].inlines[1].text).toBe(' Next sentence.');
  });
});

describe('nameKey', () => {
  it('matches the same polity across naming styles', () => {
    expect(nameKey('Han Empire')).toBe(nameKey('Han'));
    expect(nameKey('Kingdom of Aksum')).toBe(nameKey('Aksum'));
    expect(nameKey('Roman Empire')).toBe('roman');
    expect(nameKey('Abbasid Caliphate')).not.toBe(nameKey('Umayyad Caliphate'));
  });
});

describe('eraLabel', () => {
  it('names centuries and millennia correctly', () => {
    expect(eraLabel(117)).toBe('2nd century CE');
    expect(eraLabel(100)).toBe('1st century CE');
    expect(eraLabel(-144)).toBe('2nd century BCE');
    expect(eraLabel(-1)).toBe('1st century BCE');
    expect(eraLabel(1453)).toBe('15th century CE');
    expect(eraLabel(-5000)).toBe('5th millennium BCE');
    expect(eraLabel(-70000)).toBe('c. 72,000 years ago');
  });
});

describe('densify', () => {
  it('does not mutate the source path', () => {
    const path: Array<[number, number, number]> = [[178, -18, 0], [-175, -21, 10]];
    densify(path);
    expect(path).toEqual([[178, -18, 0], [-175, -21, 10]]);
  });
});

describe('route heads', () => {
  it('drops the moving head once a leg has finished', () => {
    const m: Migration = {
      id: 'x', name: 'X', kind: 'conquest', style: 'route', fromYear: 0, toYear: 100, peoples: [],
      confidence: 'strong', wikipedia: 'X', summary: '', sources: [],
      paths: [[[0, 0, 0], [10, 0, 20]], [[0, 0, 50], [10, 0, 100]]],
    };
    const parts = migrationGeoJSON([m], 60).features.map((f: any) => f.properties.part);
    expect(parts.filter((p: string) => p === 'head')).toHaveLength(1);
    expect(parts.filter((p: string) => p === 'done')).toHaveLength(2);
  });
});
