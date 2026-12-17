import { useEffect, useMemo, useState } from 'react';
import Fuse from 'fuse.js';
import { useStore } from '../store.ts';
import { formatRange } from '../lib/year.ts';
import { migrationBBox, type Migration } from '../lib/migrations.ts';
import { bordersEntity, migrationEntity } from '../lib/entities.ts';
import type { IndexEntry } from '../../shared/types.ts';

type Result = { type: 'place'; item: IndexEntry } | { type: 'migration'; m: Migration };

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
        ...migrations.map((m) => ({ type: 'migration' as const, m })),
      ],
      { keys: ['item.name', 'm.name'], threshold: 0.3, ignoreLocation: true },
    ),
    [index, migrations],
  );
  const results = q.trim().length >= 2 ? fuse.search(q, { limit: 10 }).map((r) => r.item) : [];

  const pick = (r: Result) => {
    setQ('');
    (document.activeElement as HTMLElement | null)?.blur();
    if (r.type === 'migration') {
      setYear((r.m.fromYear + r.m.toYear) / 2);
      requestFly(migrationBBox(r.m));
      open(migrationEntity(r.m));
      return;
    }
    const it = r.item;
    setYear(it.peakYear);
    requestFly(it.bbox);
    open(bordersEntity(it.source === 'cliopatria' ? 'polities' : 'cultural', it));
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
                <span className="sr-name">{r.type === 'place' ? r.item.name : r.m.name}</span>
                <span className="sr-sub">
                  {r.type === 'place'
                    ? `${formatRange(r.item.from, r.item.to)} · ${r.item.source === 'cliopatria' ? 'state' : 'people / region'}`
                    : `${formatRange(r.m.fromYear, r.m.toYear)} · migration`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
