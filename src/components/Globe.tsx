import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { MapGeoJSONFeature } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Protocol } from 'pmtiles';
// MapLibre v6 locates its worker relative to its own module, which breaks under Vite's
// dependency pre-bundling; let Vite bundle the worker and hand MapLibre the URL.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { useStore, type Entity, type Layers } from '../store.ts';
import { yearFilter, formatRange } from '../lib/year.ts';
import { flowParticles, migrationGeoJSON } from '../lib/migrations.ts';

maplibregl.setWorkerUrl(workerUrl);
maplibregl.addProtocol('pmtiles', new Protocol().tile);

const C = {
  ocean: '#0b1a2c',
  land: '#232b37',
  lake: '#0f2135',
  river: '#24476a',
  migration: '#ffcf5a',
  conquest: '#ff7a59',
  forced: '#e05cff',
};

const kindColor: any = ['match', ['get', 'kind'], 'conquest', C.conquest, 'forced', C.forced, C.migration];

function style(year: number): maplibregl.StyleSpecification {
  // Filter from the first frame, so every era's borders aren't briefly drawn on top of each other.
  const filter = yearFilter(year) as any;
  return {
    version: 8,
    projection: { type: 'globe' },
    glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
    sky: {
      'sky-color': '#081120',
      'horizon-color': '#2a4d78',
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 1, 7, 0],
    },
    sources: {
      land: { type: 'geojson', data: '/data/land.geojson' },
      lakes: { type: 'geojson', data: '/data/lakes.geojson' },
      rivers: { type: 'geojson', data: '/data/rivers.geojson' },
      borders: { type: 'vector', url: `pmtiles://${location.origin}/tiles/borders.pmtiles` },
      migrations: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      particles: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
    },
    layers: [
      { id: 'ocean', type: 'background', paint: { 'background-color': C.ocean } },
      { id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': C.land } },
      { id: 'lakes', type: 'fill', source: 'lakes', paint: { 'fill-color': C.lake } },
      {
        id: 'rivers', type: 'line', source: 'rivers',
        paint: { 'line-color': C.river, 'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.4, 6, 1.4] },
      },
      {
        id: 'cultural-fill', type: 'fill', source: 'borders', 'source-layer': 'cultural', filter,
        paint: {
          'fill-color': ['get', 'color'],
          'fill-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.3, 0.13],
        },
      },
      {
        // Diagonal hatching marks peoples/cultural regions as distinct from states.
        id: 'cultural-hatch', type: 'fill', source: 'borders', 'source-layer': 'cultural', filter,
        paint: { 'fill-pattern': 'hatch', 'fill-opacity': 0.35 },
      },
      {
        id: 'cultural-line', type: 'line', source: 'borders', 'source-layer': 'cultural', filter,
        paint: {
          'line-color': ['get', 'color'],
          'line-opacity': 0.6,
          'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.5, 6, 1.2],
          // Approximate borders get a dashed outline.
          'line-dasharray': ['case', ['<=', ['get', 'precision'], 1], ['literal', [2, 2]], ['literal', [1, 0]]],
        },
      },
      {
        // Invisible, but makes unions/alliances clickable (listed under "Also at this spot").
        id: 'relation-fill', type: 'fill', source: 'borders', 'source-layer': 'relations', filter,
        layout: { visibility: 'none' },
        paint: { 'fill-color': '#000', 'fill-opacity': 0 },
      },
      {
        id: 'polity-fill', type: 'fill', source: 'borders', 'source-layer': 'polities', filter,
        paint: {
          'fill-color': ['get', 'color'],
          'fill-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.78, 0.58],
        },
      },
      {
        id: 'polity-line', type: 'line', source: 'borders', 'source-layer': 'polities', filter,
        paint: { 'line-color': '#f6efdf', 'line-opacity': 0.7, 'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.5, 6, 1.6] },
      },
      {
        id: 'relation-line', type: 'line', source: 'borders', 'source-layer': 'relations', filter,
        layout: { visibility: 'none' },
        paint: { 'line-color': '#ffffff', 'line-opacity': 0.8, 'line-width': 1.6, 'line-dasharray': [3, 2] },
      },
      {
        id: 'selected-line', type: 'line', source: 'borders', 'source-layer': 'polities',
        filter: ['==', ['get', 'name'], ''],
        paint: { 'line-color': '#ffffff', 'line-width': 2.5 },
      },
      {
        id: 'selected-cultural-line', type: 'line', source: 'borders', 'source-layer': 'cultural',
        filter: ['==', ['get', 'name'], ''],
        paint: { 'line-color': '#ffffff', 'line-width': 2.5 },
      },
      {
        id: 'mig-plan', type: 'line', source: 'migrations', filter: ['==', ['get', 'part'], 'plan'],
        paint: { 'line-color': kindColor, 'line-opacity': 0.35, 'line-width': 1.5, 'line-dasharray': [1, 2] },
      },
      {
        id: 'mig-done', type: 'line', source: 'migrations', filter: ['==', ['get', 'part'], 'done'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': kindColor, 'line-width': 3, 'line-opacity': 0.95 },
      },
      {
        id: 'mig-flow', type: 'line', source: 'migrations', filter: ['==', ['get', 'part'], 'flow'],
        layout: { 'line-cap': 'round' },
        paint: { 'line-color': kindColor, 'line-width': 2, 'line-opacity': 0.6 },
      },
      {
        id: 'mig-particles', type: 'circle', source: 'particles',
        paint: { 'circle-color': kindColor, 'circle-radius': 3.5, 'circle-stroke-color': '#000', 'circle-stroke-width': 0.5 },
      },
      {
        id: 'mig-head', type: 'circle', source: 'migrations', filter: ['==', ['get', 'part'], 'head'],
        paint: { 'circle-color': kindColor, 'circle-radius': 6, 'circle-stroke-color': '#111', 'circle-stroke-width': 1.5 },
      },
      {
        id: 'labels', type: 'symbol', source: 'borders', 'source-layer': 'labels', filter,
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['case', ['==', ['get', 'kind'], 'polity'], ['literal', ['Open Sans Semibold']], ['literal', ['Noto Sans Regular']]],
          'text-size': [
            'case', ['==', ['get', 'kind'], 'polity'],
            ['interpolate', ['linear'], ['get', 'area'], 0, 10, 100000, 11.5, 1000000, 13.5, 5000000, 16],
            10,
          ],
          'text-transform': ['case', ['==', ['get', 'kind'], 'polity'], 'uppercase', 'none'],
          'text-letter-spacing': ['case', ['==', ['get', 'kind'], 'polity'], 0.06, 0],
          'text-max-width': 8,
          'symbol-sort-key': ['-', 0, ['get', 'area']],
          'text-padding': 4,
        },
        paint: {
          'text-color': ['case', ['==', ['get', 'kind'], 'polity'], '#fbf6ea', '#cfd8e6'],
          'text-halo-color': 'rgba(10,16,28,0.85)',
          'text-halo-width': 1.4,
        },
      },
      {
        id: 'mig-label', type: 'symbol', source: 'migrations', filter: ['all', ['==', ['get', 'part'], 'head'], ['!=', ['get', 'label'], '']],
        layout: {
          'text-field': ['get', 'label'], 'text-font': ['Open Sans Semibold'], 'text-size': 11,
          'text-offset': [0, 1.3], 'text-anchor': 'top', 'text-max-width': 12, 'text-optional': true,
        },
        paint: { 'text-color': kindColor, 'text-halo-color': '#000', 'text-halo-width': 1.2 },
      },
    ],
  };
}

// 'labels' and 'selected-*' get the year filter combined with their own conditions below.
const YEAR_LAYERS = ['cultural-fill', 'cultural-hatch', 'cultural-line', 'relation-fill', 'polity-fill', 'polity-line', 'relation-line'];

/** Labels follow the year and only show for visible border layers. */
function labelFilter(year: number, layers: Layers): any {
  const kinds = [layers.polities && 'polity', layers.cultural && 'cultural'].filter(Boolean);
  return ['all', yearFilter(year), ['in', ['get', 'kind'], ['literal', kinds]]];
}

/** Small tileable diagonal-hatch image for cultural regions. */
function hatchPattern(): ImageData {
  const size = 16;
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.canvas.width = ctx.canvas.height = size;
  ctx.strokeStyle = 'rgba(235, 228, 210, 0.55)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  for (const o of [-size, 0, size]) {
    ctx.moveTo(o, size);
    ctx.lineTo(o + size, 0);
  }
  ctx.stroke();
  return ctx.getImageData(0, 0, size, size);
}

function toEntity(f: MapGeoJSONFeature, migrations: ReturnType<typeof useStore.getState>['migrations']): Entity | null {
  const p = f.properties as Record<string, any>;
  if (f.layer.id.startsWith('mig-')) {
    const m = migrations.find((x) => x.id === p.id);
    return m ? { kind: 'migration', name: m.name, wikipedia: m.wikipedia, from: m.fromYear, to: m.toYear, migration: m } : null;
  }
  if (f.sourceLayer === 'polities') {
    return { kind: 'polity', name: p.name, qid: p.wikidata || undefined, wikipedia: p.wikipedia || undefined, from: p.from, to: p.to, src: 'Cliopatria (Seshat Global History Databank)' };
  }
  if (f.sourceLayer === 'relations') {
    return { kind: 'polity', name: p.name, qid: p.wikidata || undefined, wikipedia: p.wikipedia || undefined, from: p.from, to: p.to, src: 'Cliopatria (union, alliance or composite state)' };
  }
  if (f.sourceLayer === 'cultural') {
    return {
      kind: 'cultural', name: p.name, from: p.from, to: p.to, src: 'historical-basemaps (A. Ourednik)',
      precision: p.precision, partOf: p.partOf && p.partOf !== p.name ? p.partOf : undefined,
    };
  }
  return null;
}

export default function Globe() {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [hover, setHover] = useState<{ x: number; y: number; title: string; sub: string } | null>(null);
  const year = useStore((s) => s.year);
  const layers = useStore((s) => s.layers);
  const trail = useStore((s) => s.trail);
  const flyTo = useStore((s) => s.flyTo);
  const migrations = useStore((s) => s.migrations);

  useEffect(() => {
    const map = new maplibregl.Map({
      container: ref.current!,
      style: style(useStore.getState().year),
      center: [28, 30],
      zoom: window.innerWidth < 800 ? 1.2 : 1.85,
      maxZoom: 9,
      attributionControl: false,
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
    map.addControl(
      new maplibregl.AttributionControl({ compact: true, customAttribution: 'Borders: Cliopatria (Seshat) · historical-basemaps · Natural Earth' }),
      'bottom-left',
    );
    map.setMissingStyleImageResolver((id) => {
      if (id === 'hatch' && !map.hasImage('hatch')) map.addImage('hatch', hatchPattern(), { pixelRatio: 2 });
    });
    map.on('load', () => setReady(true));

    const hovered = new Map<string, string | number>();
    const clearHover = () => {
      for (const [layer, id] of hovered) map.setFeatureState({ source: 'borders', sourceLayer: layer, id }, { hover: false });
      hovered.clear();
    };
    const interactive = ['mig-head', 'mig-done', 'mig-flow', 'polity-fill', 'relation-fill', 'cultural-fill'];

    map.on('mousemove', (e) => {
      const layersPresent = interactive.filter((l) => map.getLayer(l) && map.getLayoutProperty(l, 'visibility') !== 'none');
      const feats = map.queryRenderedFeatures(e.point, { layers: layersPresent });
      clearHover();
      const top = feats[0];
      if (!top) {
        setHover(null);
        map.getCanvas().style.cursor = '';
        return;
      }
      map.getCanvas().style.cursor = 'pointer';
      if (top.source === 'borders' && top.id !== undefined && top.sourceLayer) {
        map.setFeatureState({ source: 'borders', sourceLayer: top.sourceLayer, id: top.id }, { hover: true });
        hovered.set(top.sourceLayer, top.id);
      }
      const p = top.properties as any;
      const under = feats.find((f) => f.sourceLayer === 'cultural' && f !== top);
      const sub = top.layer.id.startsWith('mig-')
        ? 'Migration / movement — click for details'
        : `${formatRange(p.from, p.to)}${under ? ` · peoples here: ${(under.properties as any).name}` : ''}`;
      setHover({ x: e.point.x, y: e.point.y, title: p.name, sub });
    });
    map.on('mouseout', () => { clearHover(); setHover(null); });

    map.on('click', (e) => {
      const { migrations: migs, open } = useStore.getState();
      const layersPresent = interactive.filter((l) => map.getLayer(l) && map.getLayoutProperty(l, 'visibility') !== 'none');
      const feats = map.queryRenderedFeatures(e.point, { layers: layersPresent });
      const seen = new Set<string>();
      const entities: Entity[] = [];
      for (const f of feats) {
        const ent = toEntity(f, migs);
        if (!ent || seen.has(`${ent.kind}:${ent.name}`)) continue;
        seen.add(`${ent.kind}:${ent.name}`);
        entities.push(ent);
      }
      if (!entities.length) return;
      open({ ...entities[0], alsoHere: entities.slice(1) });
    });

    return () => map.remove();
  }, []);

  // Year filter
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const f = yearFilter(year);
    for (const id of YEAR_LAYERS) map.setFilter(id, f as any);
    map.setFilter('labels', labelFilter(year, useStore.getState().layers));
  }, [year, ready]);

  // Selected outline
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const sel = trail[trail.length - 1];
    const f = yearFilter(year);
    map.setFilter('selected-line', ['all', f, ['==', ['get', 'name'], sel?.kind === 'polity' ? sel.name : '']] as any);
    map.setFilter('selected-cultural-line', ['all', f, ['==', ['get', 'name'], sel?.kind === 'cultural' ? sel.name : '']] as any);
  }, [trail, year, ready]);

  // Layer visibility
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const vis = (on: boolean) => (on ? 'visible' : 'none');
    map.setLayoutProperty('polity-fill', 'visibility', vis(layers.polities));
    map.setLayoutProperty('polity-line', 'visibility', vis(layers.polities));
    map.setLayoutProperty('cultural-fill', 'visibility', vis(layers.cultural));
    map.setLayoutProperty('cultural-hatch', 'visibility', vis(layers.cultural));
    map.setLayoutProperty('cultural-line', 'visibility', vis(layers.cultural));
    map.setLayoutProperty('relation-line', 'visibility', vis(layers.relations));
    map.setLayoutProperty('relation-fill', 'visibility', vis(layers.relations));
    map.setLayoutProperty('labels', 'visibility', vis(layers.labels));
    for (const id of ['mig-plan', 'mig-done', 'mig-flow', 'mig-head', 'mig-label', 'mig-particles']) {
      map.setLayoutProperty(id, 'visibility', vis(layers.migrations));
    }
    map.setFilter('labels', labelFilter(useStore.getState().year, layers));
  }, [layers, ready]);

  // Migrations for the year
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    (map.getSource('migrations') as maplibregl.GeoJSONSource).setData(migrationGeoJSON(migrations, year) as any);
  }, [year, migrations, ready]);

  // Animated particles along flow arcs
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !layers.migrations) return;
    let raf = 0;
    let wasEmpty = false;
    const tick = (t: number) => {
      const { migrations: all, year: y } = useStore.getState();
      const data = flowParticles(all, y, (t / 4000) % 1);
      // Skip redundant updates when no flow is active, so the map can go idle.
      if (data.features.length || !wasEmpty) {
        (map.getSource('particles') as maplibregl.GeoJSONSource | undefined)?.setData(data as any);
      }
      wasEmpty = data.features.length === 0;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [ready, layers.migrations]);

  // Fly to requested bbox
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !flyTo) return;
    const [w, s, e, n] = flyTo.bbox;
    // Leave room for the info panel and slider, but never more padding than the map can afford.
    const { width, height } = map.getContainer().getBoundingClientRect();
    const right = width > 900 ? Math.min(480, width * 0.45) : 20;
    const pad = { top: Math.min(80, height * 0.15), bottom: Math.min(170, height * 0.3), left: Math.min(40, width * 0.1), right };
    map.fitBounds([[w, s], [e, n]], { padding: pad, maxZoom: 5.5, duration: 1600 });
  }, [flyTo, ready]);

  return (
    <>
      <div ref={ref} className="globe" />
      {hover && (
        <div className="tooltip" style={{ left: hover.x + 14, top: hover.y + 14 }}>
          <div className="tooltip-title">{hover.title}</div>
          <div className="tooltip-sub">{hover.sub}</div>
        </div>
      )}
    </>
  );
}
