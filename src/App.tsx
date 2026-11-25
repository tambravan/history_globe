import { useEffect, useState } from 'react';
import Globe from './components/Globe.tsx';
import YearSlider from './components/YearSlider.tsx';
import InfoPanel from './components/InfoPanel.tsx';
import Search from './components/Search.tsx';
import About from './components/About.tsx';
import { useStore, type Layers } from './store.ts';
import { activeMigrations } from './lib/migrations.ts';
import { formatYear } from './lib/year.ts';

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
        <button className="ghost-btn about-btn" onClick={() => setAbout(true)}>About the data</button>
      </header>

      <LayersCard />

      <YearSlider />
      <InfoPanel />
      {about && <About onClose={() => setAbout(false)} />}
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
            <button
              key={m.id}
              className={`mig-link ${m.kind}`}
              onClick={() => open({ kind: 'migration', name: m.name, wikipedia: m.wikipedia, from: m.fromYear, to: m.toYear, migration: m })}
            >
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
