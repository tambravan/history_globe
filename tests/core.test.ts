import { describe, expect, it } from 'vitest';
import { eraLabel, formatYear, parseYear, posToYear, stepYear, yearFilter, yearToPos, MIN_YEAR, MAX_YEAR, SLIDER_MAX } from '../src/lib/year.ts';
import { snapshotRanges, snapshotYear, colorFor, nameKey, rasterize, pointInGeometry, parseAscGrid, parseCsv, cityColumnYear, hydeYear, assignRulers } from '../data-pipeline/lib.ts';
import { popAt, topStates, citiesOf, cityPop, formatPop } from '../src/lib/population.ts';
import type { City, PopulationEntry } from '../shared/types.ts';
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

describe('population grid', () => {
  const square = { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] };
  it('rasterizes cell centres inside a polygon, with holes and multipolygons', () => {
    // 360×180 grid: 1° cells, so a 10°×10° square covers exactly 100 cells.
    expect(rasterize(square, 360, 180)).toHaveLength(100);
    const holed = { type: 'Polygon', coordinates: [...square.coordinates, [[2, 2], [4, 2], [4, 4], [2, 4], [2, 2]]] };
    expect(rasterize(holed, 360, 180)).toHaveLength(96);
    const multi = { type: 'MultiPolygon', coordinates: [square.coordinates, [[[20, 0], [25, 0], [25, 5], [20, 5], [20, 0]]]] };
    expect(rasterize(multi, 360, 180)).toHaveLength(125);
    // Row 0 is the north edge: the cell north-east of (0°, 0°) is row 89, column 180.
    expect(rasterize(square, 360, 180)).toContain(89 * 360 + 180);
  });
  it('gives a shape smaller than a cell the cell it sits in', () => {
    const tiny = { type: 'Polygon', coordinates: [[[0.2, 0.2], [0.4, 0.2], [0.4, 0.4], [0.2, 0.2]]] };
    expect([...rasterize(tiny, 360, 180)]).toEqual([89 * 360 + 180]);
  });
  it('tests points against polygons', () => {
    expect(pointInGeometry(square, 5, 5)).toBe(true);
    expect(pointInGeometry(square, 15, 5)).toBe(false);
  });
  it('sums an ASCII grid into a coarser one', () => {
    const asc = 'ncols 4\nnrows 2\nxllcorner -180\nyllcorner -90\ncellsize 90\nNODATA_value -9999\n1 2 3.5 -9999\n4 1e2 0 6\n';
    expect([...parseAscGrid(Buffer.from(asc), 2, 1)]).toEqual([107, 9.5]);
  });
  it('reads years from file and column names', () => {
    expect(hydeYear('popc_3000BC.asc')).toBe(-3000);
    expect(hydeYear('1000AD_pop.zip')).toBe(1000);
    expect(cityColumnYear('BC_3700')).toBe(-3700);
    expect(cityColumnYear('AD 1000')).toBe(1000);
    expect(cityColumnYear('1500AD')).toBe(1500);
    expect(cityColumnYear('Latitude')).toBeNull();
  });
  it('parses quoted CSV fields', () => {
    expect(parseCsv('City,Pop\r\n"Xi\'an, ""old""",1\n\nRome,2')).toEqual([['City', 'Pop'], ['Xi\'an, "old"', '1'], ['Rome', '2']]);
  });
});

describe('assignRulers', () => {
  it('gives overlapping years to the smaller state and joins consecutive years', () => {
    const shapes = [
      { from: 1900, to: 1949, name: 'Empire', area: 100 },
      { from: 1950, to: 2000, name: 'Empire', area: 100 },
      { from: 1960, to: 1970, name: 'Local', area: 5 },
    ];
    expect(assignRulers(shapes)).toEqual([[1900, 1959, 'Empire'], [1960, 1970, 'Local'], [1971, 2000, 'Empire']]);
    expect(assignRulers(shapes, [1965, 1980])).toEqual([[1965, 1970, 'Local'], [1971, 1980, 'Empire']]);
  });
});

describe('population ranking', () => {
  const entry = (name: string, spans: PopulationEntry['spans']): PopulationEntry =>
    ({ name, wikipedia: '', wikidata: '', from: Math.min(...spans.map((s) => s[0])), to: Math.max(...spans.map((s) => s[1])), bbox: [0, 0, 1, 1], spans });
  it('interpolates geometrically and holds the ends', () => {
    expect(popAt([[0, 100], [100, 400]], 50)).toBeCloseTo(200);
    expect(popAt([[0, 100], [100, 400]], -50)).toBe(100);
    expect(popAt([[0, 100], [100, 400]], 500)).toBe(400);
  });
  it('sums a state\'s shapes in that year and ignores states not on the map', () => {
    const a = entry('A', [[0, 99, [[0, 10], [100, 10]]], [50, 99, [[0, 5], [100, 5]]]]);
    const b = entry('B', [[0, 60, [[0, 12], [100, 12]]]]);
    expect(topStates([a, b], 30).map((s) => s.entry.name)).toEqual(['B', 'A']);
    expect(topStates([a, b], 70)).toEqual([{ entry: a, pop: 15 }]);
    expect(topStates([a, b], 200)).toEqual([]);
  });
  it('lists a state\'s cities of known size, largest first', () => {
    const city = (name: string, pops: City['pops'], rulers: City['rulers']): City => ({ name, lon: 0, lat: 0, pops, rulers });
    const cities = [
      city('Small', [[100, 1000]], [[0, 500, 'A']]),
      city('Big', [[100, 9000]], [[0, 500, 'A']]),
      city('Old', [[-500, 50000]], [[0, 500, 'A']]),
      city('Later', [[300, 80000]], [[0, 500, 'A']]),
      city('Elsewhere', [[100, 99999]], [[0, 500, 'B']]),
    ];
    expect(citiesOf(cities, 'A', 150).map((c) => [c.city.name, c.pop])).toEqual([['Big', 9000], ['Small', 1000]]);
    expect(citiesOf(cities, 'A', 600)).toEqual([]);
  });
  it('interpolates city sizes across short gaps only', () => {
    const c: City = { name: 'C', lon: 0, lat: 0, pops: [[-300, 100], [100, 400], [1975, 846000]], rulers: [] };
    expect(cityPop(c, -100)).toBeCloseTo(200);
    expect(cityPop(c, 140)).toBe(400);
    expect(cityPop(c, 1900)).toBeNull();
    expect(cityPop(c, 2000)).toBe(846000);
    expect(cityPop(c, 2100)).toBeNull();
  });
  it('gives no size before a city\'s first record, or from 1950 without a modern figure', () => {
    const c: City = { name: 'C', lon: 0, lat: 0, pops: [[1925, 300000], [1950, 2000000]], rulers: [] };
    expect(cityPop(c, 1900)).toBeNull();
    expect(cityPop(c, 1940)).toBeGreaterThan(300000);
    const old: City = { name: 'O', lon: 0, lat: 0, pops: [[1925, 300000]], rulers: [] };
    expect(cityPop(old, 1949)).toBe(300000);
    expect(cityPop(old, 1950)).toBeNull();
  });
  it('formats populations compactly', () => {
    expect(formatPop(1_234_000_000)).toBe('1.23B');
    expect(formatPop(123_400_000)).toBe('123M');
    expect(formatPop(12_440_000)).toBe('12.4M');
    expect(formatPop(850_400)).toBe('850k');
    expect(formatPop(999_700)).toBe('1.0M');
  });
});
