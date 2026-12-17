// Builds the info-panel entries for things picked on the map, in search or in the layers card.
import type { Entity } from '../store.ts';
import type { Migration } from './migrations.ts';

export const SOURCE_LABEL = {
  polities: 'Cliopatria (Seshat Global History Databank)',
  relations: 'Cliopatria (union, alliance or composite state)',
  cultural: 'historical-basemaps (A. Ourednik)',
};

export const migrationEntity = (m: Migration): Entity =>
  ({ kind: 'migration', name: m.name, wikipedia: m.wikipedia, from: m.fromYear, to: m.toYear, migration: m });

/** A state, union or people from the borders data (map feature properties or a search-index row). */
export function bordersEntity(
  layer: keyof typeof SOURCE_LABEL,
  p: { name: string; from: number; to: number; wikidata?: string; wikipedia?: string; precision?: number; partOf?: string },
): Entity {
  if (layer === 'cultural') {
    return {
      kind: 'cultural', name: p.name, from: p.from, to: p.to, src: SOURCE_LABEL.cultural,
      precision: p.precision, partOf: p.partOf && p.partOf !== p.name ? p.partOf : undefined,
    };
  }
  return { kind: 'polity', name: p.name, qid: p.wikidata || undefined, wikipedia: p.wikipedia || undefined, from: p.from, to: p.to, src: SOURCE_LABEL[layer] };
}
