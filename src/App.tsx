import { useEffect, useMemo, useState } from 'react';
import Globe from './components/Globe.tsx';
import YearSlider from './components/YearSlider.tsx';
import InfoPanel from './components/InfoPanel.tsx';
import Search from './components/Search.tsx';
import About from './components/About.tsx';
import { useStore, type Layers } from './store.ts';
import { activeMigrations } from './lib/migrations.ts';
import { formatYear, PIVOT_YEAR } from './lib/year.ts';
import { bordersEntity, migrationEntity } from './lib/entities.ts';
import { formatPop, topStates } from './lib/population.ts';

const LAYERS: Array<{ key: keyof Layers; label: string; source: string; swatch: string }> = [
  { key: 'polities', label: 'States & empires', source: 'Cliopatria', swatch: 'sw-state' },
  { key: 'cultural', label: 'Peoples & cultures', source: 'historical-basemaps', swatch: 'sw-people' },
  { key: 'migrations', label: 'Migrations', source: 'curated', swatch: 'sw-mig' },
  { key: 'relations', label: 'Unions & alliances', source: 'Cliopatria', swatch: 'sw-rel' },
  { key: 'labels', label: 'Labels', source: '', swatch: 'sw-label' },
];

export default function App() {
  // Subscribe narrowly: the year changes many times a second during playback.
  const panelOpen = useStore((s) => s.trail.length > 0);
  const [about, setAbout] = useState(false);

  useEffect(() => {
    fetch('/data/migrations.json').then((r) => r.json()).then(useStore.getState().setMigrations).catch(() => {});
    // Built by `npm run data:population`; without it the population card stays hidden.
    Promise.all(['/data/population.json', '/data/cities.json'].map((u) => fetch(u).then((r) => (r.ok ? r.json() : [])).catch(() => [])))
      .then(([population, cities]) => useStore.getState().setPopulation(population, cities));
  }, []);

  return (
    <div className={`app ${panelOpen ? 'panel-open' : ''}`}>
      <Globe />
      <header className="topbar">
        <div className="brand">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden className="brand-mark">
            <circle cx="12" cy="12" r="9.5" />
            <ellipse cx="12" cy="12" rx="4.2" ry="9.5" />
            <path d="M2.8 9h18.4M2.8 15h18.4" />
          </svg>
          <span>History Globe</span>
        </div>
        <Search />
        <ProjectionToggle />
        <button className="ghost-btn about-btn" onClick={() => setAbout(true)}>About<span className="about-long"> the data</span></button>
      </header>

      <div className="left-col">
        <LayersCard />
        <PopulationCard />
      </div>

      <YearSlider />
      <InfoPanel />
      {about && <About onClose={() => setAbout(false)} />}
    </div>
  );
}

function ProjectionToggle() {
  const projection = useStore((s) => s.projection);
  const { setProjection } = useStore.getState();
  return (
    <div className="seg projection-toggle" role="group" aria-label="Map view">
      {(['globe', 'flat'] as const).map((p) => (
        <button key={p} className={projection === p ? 'on' : ''} aria-pressed={projection === p} onClick={() => setProjection(p)}>
          {p === 'globe' ? 'Globe' : 'Flat'}
        </button>
      ))}
    </div>
  );
}

function LayersCard() {
  const layers = useStore((s) => s.layers);
  const year = useStore((s) => s.year);
  const migrations = useStore((s) => s.migrations);
  const { toggleLayer, open } = useStore.getState();
  const active = activeMigrations(migrations, year);

  return (
    <section className="layers card" aria-label="Map layers">
      <div className="card-title">Layers</div>
      {LAYERS.map((l) => (
        <label key={l.key} className="layer-toggle">
          <input type="checkbox" checked={layers[l.key]} onChange={() => toggleLayer(l.key)} />
          <span className={`swatch ${l.swatch}`} aria-hidden />
          <span className="layer-text">
            <span>{l.label}</span>
            {l.source && <span className="layer-src">{l.source}</span>}
          </span>
        </label>
      ))}
      {layers.migrations && (
        <div className="active-migs">
          <div className="card-title">Movements in {formatYear(year)}</div>
          {active.length === 0 && <div className="muted small">None in the curated set.</div>}
          {active.map((m) => (
            <button key={m.id} className={`mig-link ${m.kind}`} onClick={() => open(migrationEntity(m))}>
              {m.name}
            </button>
          ))}
          <div className="legend">
            <span><i className="ln migration" />migration</span>
            <span><i className="ln conquest" />conquest</span>
            <span><i className="ln forced" />forced</span>
          </div>
        </div>
      )}
    </section>
  );
}

function PopulationCard() {
  const year = useStore((s) => s.year);
  const population = useStore((s) => s.population);
  const selected = useStore((s) => s.trail.at(-1)?.name);
  const { open, requestFly } = useStore.getState();
  const [collapsed, setCollapsed] = useState(false);
  const top = useMemo(() => topStates(population, year), [population, year]);
  if (!population.length) return null;

  return (
    <section className="population card" aria-label="Most populous states">
      <button className="card-head" onClick={() => setCollapsed((c) => !c)} aria-expanded={!collapsed}>
        <span className="card-title">Most populous in {formatYear(year)}</span>
        <span className="chev" aria-hidden>{collapsed ? '▸' : '▾'}</span>
      </button>
      {!collapsed && (
        <>
          {top.length === 0 && (
            <div className="muted small">{year < PIVOT_YEAR ? 'No states are mapped before 3400 BCE.' : 'No estimates for this year.'}</div>
          )}
          <ol className="pop-list">
            {top.map(({ entry, pop }, i) => (
              <li key={entry.name}>
                <button
                  className={entry.name === selected ? 'on' : ''}
                  onClick={() => { open(bordersEntity('polities', entry)); requestFly(entry.bbox); }}
                >
                  <span className="pop-rank">{i + 1}</span>
                  <span className="pop-name">{entry.name}</span>
                  <span className="pop-num">{formatPop(pop)}</span>
                  <span className="pop-bar" style={{ width: `${(pop / top[0].pop) * 100}%` }} aria-hidden />
                </button>
              </li>
            ))}
          </ol>
          <div className="pop-note" title="HYDE spreads regional population estimates over land use, and the borders are reconstructions too, so treat these as rough orders of magnitude.">
            Estimates: HYDE 3.3 population inside each state’s mapped borders.
          </div>
        </>
      )}
    </section>
  );
}
