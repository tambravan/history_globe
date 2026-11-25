import { useEffect, useMemo, useState } from 'react';
import Fuse from 'fuse.js';
import { useStore } from '../store.ts';
import { clampYear, formatRange } from '../lib/year.ts';

type IndexEntry = {
  name: string; wikipedia: string; wikidata: string; from: number; to: number;
  bbox: [number, number, number, number]; peakYear: number; peakArea: number; source: 'cliopatria' | 'historical-basemaps';
};

type Result =
  | { type: 'place'; item: IndexEntry }
  | { type: 'migration'; id: string; name: string; from: number; to: number };

export default function Search() {
  const [index, setIndex] = useState<IndexEntry[]>([]);
  const [q, setQ] = useState('');
  const [focused, setFocused] = useState(false);
  const migrations = useStore((s) => s.migrations);
  const { setYear, requestFly, open } = useStore.getState(); // stable actions; no subscription

  useEffect(() => {
    fetch('/data/polity-index.json').then((r) => r.json()).then(setIndex).catch(() => {});
  }, []);

  const fuse = useMemo(
    () => new Fuse<Result>(
      [
        ...index.map((item) => ({ type: 'place' as const, item })),
        ...migrations.map((m) => ({ type: 'migration' as const, id: m.id, name: m.name, from: m.fromYear, to: m.toYear })),
      ],
      { keys: ['item.name', 'name'], threshold: 0.3, ignoreLocation: true },
    ),
    [index, migrations],
  );
  const results = q.trim().length >= 2 ? fuse.search(q, { limit: 10 }).map((r) => r.item) : [];

  const pick = (r: Result) => {
    setQ('');
    (document.activeElement as HTMLElement | null)?.blur();
    if (r.type === 'migration') {
      const m = migrations.find((x) => x.id === r.id)!;
      setYear(Math.round((m.fromYear + m.toYear) / 2) || 1);
      const pts = m.paths.flat();
      const lons = pts.map((p) => p[0]);
      const lats = pts.map((p) => p[1]);
      requestFly([Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)]);
      open({ kind: 'migration', name: m.name, wikipedia: m.wikipedia, from: m.fromYear, to: m.toYear, migration: m });
      return;
    }
    const it = r.item;
    setYear(clampYear(it.peakYear) || 1);
    requestFly(it.bbox);
    open({
      kind: it.source === 'cliopatria' ? 'polity' : 'cultural',
      name: it.name, qid: it.wikidata || undefined, wikipedia: it.wikipedia || undefined, from: it.from, to: it.to,
      src: it.source === 'cliopatria' ? 'Cliopatria (Seshat Global History Databank)' : 'historical-basemaps (A. Ourednik)',
    });
  };

  return (
    <div className="search">
      <svg className="search-icon" viewBox="0 0 16 16" width="15" height="15" aria-hidden>
        <circle cx="7" cy="7" r="5" fill="none" strokeWidth="1.6" />
        <path d="M11 11l3.5 3.5" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setTimeout(() => setFocused(false), 150)}
        onKeyDown={(e) => { if (e.key === 'Enter' && results[0]) pick(results[0]); }}
        placeholder="Search empires, peoples, migrations…"
        aria-label="Search"
      />
      {focused && results.length > 0 && (
        <ul className="search-results">
          {results.map((r, i) => (
            <li key={i}>
              <button onMouseDown={(e) => e.preventDefault()} onClick={() => pick(r)}>
                <span className="sr-name">{r.type === 'place' ? r.item.name : r.name}</span>
                <span className="sr-sub">
                  {r.type === 'place'
                    ? `${formatRange(r.item.from, r.item.to)} · ${r.item.source === 'cliopatria' ? 'state' : 'people / region'}`
                    : `${formatRange(r.from, r.to)} · migration`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
