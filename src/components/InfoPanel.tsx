import { useMemo, useState } from 'react';
import { useStore, type Entity } from '../store.ts';
import { formatRange, formatYear } from '../lib/year.ts';
import { MODERN_CITIES, citiesOf, formatPop, statePop } from '../lib/population.ts';
import { layout, useEntityContent, type Citation, type Meta } from '../lib/content.ts';

const PRECISION = ['', 'approximate', 'moderately precise', 'legally determined'];
const KIND_LABEL: Record<Entity['kind'], string> = {
  polity: 'State or empire',
  cultural: 'People or culture',
  migration: 'Movement of people',
  article: 'Topic',
};
const CONFIDENCE: Record<string, string> = { strong: 'Well documented', moderate: 'Broadly accepted, details uncertain', debated: 'Actively debated' };

export default function InfoPanel() {
  const trail = useStore((s) => s.trail);
  const entity = trail[trail.length - 1];
  if (!entity) return null;
  // Keyed so per-entity state (refresh, open citation) resets on navigation.
  return <EntityView key={`${trail.length}:${entity.kind}:${entity.name}`} entity={entity} trail={trail} />;
}

function EntityView({ entity, trail }: { entity: Entity; trail: Entity[] }) {
  const { open, back, close } = useStore.getState(); // stable actions; no subscription
  const [refresh, setRefresh] = useState(0);
  const content = useEntityContent(entity, refresh);
  const { paras, cites } = useMemo(() => layout(content.blocks), [content.blocks]);
  const [activeCite, setActiveCite] = useState<number | null>(null);
  const meta = content.meta;
  const drill = (e: Entity) => open(e, { push: true });
  const headings = paras.filter((p) => p.kind === 'h');

  return (
    <aside className="panel" onClick={() => setActiveCite(null)}>
      <div className="panel-head">
        <nav className="crumbs">
          {trail.map((t, i) => (
            <span key={i}>
              {i > 0 && <span className="crumb-sep">›</span>}
              <button className={i === trail.length - 1 ? 'crumb current' : 'crumb'} onClick={() => back(i)}>{t.name}</button>
            </span>
          ))}
        </nav>
        <button className="close" onClick={close} aria-label="Close panel">✕</button>
      </div>

      <div className="panel-body" onScroll={() => activeCite !== null && setActiveCite(null)}>
        <div className={`kind-badge ${entity.kind}`}>{KIND_LABEL[entity.kind]}</div>
        <h1 className="entity-title">{entity.name}</h1>
        {entity.from !== undefined && entity.to !== undefined && entity.kind !== 'migration' && (
          <div className="entity-dates">On the map: {formatRange(entity.from, entity.to)}</div>
        )}
        {meta && meta.title !== entity.name && (
          <div className="subtitle">Wikipedia article: <a href={meta.url} target="_blank" rel="noreferrer">{meta.title}</a></div>
        )}

        <MapProvenance entity={entity} />
        {entity.kind === 'polity' && <PopulationSection name={entity.name} />}

        {entity.migration && <MigrationCard entity={entity} />}

        {entity.partOf && (
          <ChipRow label="Part of" items={[{ label: entity.partOf, onClick: () => drill({ kind: 'article', name: entity.partOf! }) }]} />
        )}
        {!!entity.alsoHere?.length && (
          <ChipRow label="Also at this spot" items={entity.alsoHere.map((e) => ({ label: e.name, sub: e.kind === 'cultural' ? 'people / culture' : e.kind, onClick: () => drill(e) }))} />
        )}

        {meta?.matchNote && <div className="note warn">{meta.matchNote}</div>}
        {meta && <Facts meta={meta} onOpen={drill} />}

        {meta && (
          <div className={`mode-badge ${meta.mode}`}>
            {meta.mode === 'ai'
              ? <>Written by Claude <b>only from the sources listed below</b>. Each numbered marker shows the quoted passage it rests on, and every quote is checked word for word against the source text.{' '}
                  {cites.length > 0 && <CiteStats cites={cites} />}</>
              : <>Showing Wikipedia’s article text directly. For written, cited study entries, install the Claude Code CLI or add a Claude API key under “About the data”.</>}
            {meta.cachedAt && <> · cached {new Date(meta.cachedAt).toLocaleDateString()} <button className="link" onClick={() => setRefresh((n) => n + 1)}>refresh</button></>}
          </div>
        )}

        {headings.length > 3 && (
          <nav className="toc" aria-label="Sections">
            {headings.map((h) => (
              <a key={h.id} href={`#${h.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(h.id!)?.scrollIntoView({ behavior: 'smooth' }); }}>
                {h.inlines[0].text}
              </a>
            ))}
          </nav>
        )}

        {content.status && <div className="status"><span className="spinner" />{content.status}</div>}
        {content.error && <div className="note error">{content.error}</div>}

        <article className="prose">
          {paras.map((p, i) =>
            p.kind === 'h' ? (
              <h2 key={i} id={p.id}>{p.inlines[0].text}</h2>
            ) : (
              <p key={i}>
                {p.inlines.map((inl, j) => (
                  <span key={j}>
                    {inl.text}
                    {inl.cites.map((n) => (
                      <CiteMarker key={n} n={n} cite={cites[n]} meta={meta} active={activeCite === n} onToggle={(on) => setActiveCite(on ? n : null)} />
                    ))}
                  </span>
                ))}
              </p>
            ),
          )}
          {!content.done && paras.length > 0 && <span className="cursor">▍</span>}
        </article>

        {meta && <Sources meta={meta} onOpen={drill} />}
      </div>
    </aside>
  );
}

function MapProvenance({ entity }: { entity: Entity }) {
  if (entity.kind === 'migration' || entity.kind === 'article') return null;
  return (
    <div className="provenance">
      {entity.src && <span>Borders: {entity.src}</span>}
      {entity.precision ? <span>Border precision: {PRECISION[entity.precision]}</span> : null}
      <span className="muted">Historical borders are scholarly reconstructions, and many were fuzzy or contested at the time.</span>
    </div>
  );
}

/** Estimated population in the slider's year, and the state's largest cities then. */
function PopulationSection({ name }: { name: string }) {
  const year = useStore((s) => s.year);
  const population = useStore((s) => s.population);
  const cities = useStore((s) => s.cities);
  const { open, requestFly } = useStore.getState();
  const entry = useMemo(() => population.find((e) => e.name === name), [population, name]);
  const top = useMemo(() => citiesOf(cities, name, year), [cities, name, year]);
  if (!entry) return null;
  const pop = statePop(entry, year);

  return (
    <div className="population-section">
      <div className="pop-head">
        <span className="card-title">Population in {formatYear(year)}</span>
        {pop > 0
          ? <span className="pop-total">{formatPop(pop)} <span className="muted small">est.</span></span>
          : <span className="muted small">Not on the map in {formatYear(year)}</span>}
      </div>
      {top.length > 0 && (
        <>
          <div className="card-title">Major cities</div>
          <ol className="city-list">
            {top.map(({ city, pop }) => (
              <li key={city.name}>
                <button
                  className="link"
                  onClick={() => {
                    requestFly([city.lon - 1.5, city.lat - 1.5, city.lon + 1.5, city.lat + 1.5]);
                    open({ kind: 'article', name: city.name, wikipedia: city.name }, { push: true });
                  }}
                >
                  {city.name}
                </button>
                <span className="muted">{formatPop(pop)}</span>
              </li>
            ))}
          </ol>
        </>
      )}
      <div className="muted small">
        State total: HYDE 3.3 within the mapped borders.{top.length > 0 && ` City sizes: ${year < MODERN_CITIES ? 'Chandler and Modelski, via Reba et al. (2016)' : 'UN World Urbanization Prospects 2018 (metropolitan areas)'}.`}
      </div>
    </div>
  );
}

function MigrationCard({ entity }: { entity: Entity }) {
  const m = entity.migration!;
  return (
    <div className="migration-card">
      <div className="mig-meta">
        <span className={`pill ${m.kind}`}>{m.kind === 'forced' ? 'forced displacement' : m.kind}</span>
        <span className="pill">{formatRange(m.fromYear, m.toYear)}</span>
        <span className={`pill conf-${m.confidence}`}>{CONFIDENCE[m.confidence]}</span>
      </div>
      <p>{m.summary}</p>
      {m.confidenceNote && <p className="muted small">{m.confidenceNote}</p>}
      <div className="small">Peoples: {m.peoples.join(', ')}</div>
      <div className="small muted">The path is a simplified sketch of the general direction and rough dates, not an exact route.</div>
      <ul className="link-list">
        {m.sources.map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noreferrer">{s.title} ↗</a></li>)}
      </ul>
    </div>
  );
}

function Facts({ meta, onOpen }: { meta: Meta; onOpen: (e: Entity) => void }) {
  if (!meta.facts.length) return null;
  return (
    <div className="facts">
      <div className="facts-title"><span className="card-title">Key facts</span> <a href={`https://www.wikidata.org/wiki/${meta.qid}`} target="_blank" rel="noreferrer">Wikidata ↗</a></div>
      <table>
        <tbody>
          {meta.facts.map((f) => (
            <tr key={f.label}>
              <th>{f.label}</th>
              <td>
                {f.values.map((v, i) =>
                  v.wikipedia ? (
                    <button key={i} className="chip" onClick={() => onOpen({ kind: 'article', name: v.label, wikipedia: v.wikipedia, qid: v.qid })}>{v.label}</button>
                  ) : (
                    <span key={i} className="chip static">{v.label}</span>
                  ),
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CiteStats({ cites }: { cites: Citation[] }) {
  const bad = cites.filter((c) => !c.verified).length;
  return bad === 0
    ? <span className="verified">All {cites.length} quotes verified.</span>
    : <span className="unverified-note">{cites.length - bad} of {cites.length} quotes verified; <b>{bad} unverified</b> (marked <span className="cite unverified">[!]</span>). Treat those sentences with caution.</span>;
}

const POP_W = 340;

function CiteMarker({ n, cite, meta, active, onToggle }: { n: number; cite: Citation; meta: Meta | null; active: boolean; onToggle: (on: boolean) => void }) {
  const src = meta?.sources[cite.doc];
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  const toggle = (e: React.MouseEvent<HTMLElement>) => {
    e.stopPropagation();
    if (!active) {
      // Fixed positioning keeps the popover inside the viewport wherever the marker sits.
      const r = e.currentTarget.getBoundingClientRect();
      const left = Math.min(Math.max(12, r.left - POP_W / 2), window.innerWidth - POP_W - 12);
      const below = r.bottom + 8;
      setPos({ top: below + 220 > window.innerHeight ? Math.max(12, r.top - 228) : below, left });
    }
    onToggle(!active);
  };

  return (
    <>
      <sup
        className={`cite ${active ? 'active' : ''} ${cite.verified ? '' : 'unverified'}`}
        title={cite.verified ? undefined : 'Quote not found in the source'}
        onClick={toggle}
      >
        [{n + 1}{cite.verified ? '' : '!'}]
      </sup>
      {active && pos && (
        <span className="cite-pop" style={{ top: pos.top, left: pos.left, width: POP_W }} onClick={(e) => e.stopPropagation()}>
          {!cite.verified && (
            <span className="unverified-note">
              This quote could not be found word for word in the cited article. The sentence may be paraphrased or unsupported, so check the source.
            </span>
          )}
          <span className="cite-quote">“{cite.quote}”</span>
          <span className="cite-src">— {src?.title ?? 'Source'} (Wikipedia)</span>
          {cite.url && <a href={cite.url} target="_blank" rel="noreferrer">{cite.verified ? 'Open this passage ↗' : 'Search for it in the article ↗'}</a>}
        </span>
      )}
    </>
  );
}

function Sources({ meta, onOpen }: { meta: Meta; onOpen: (e: Entity) => void }) {
  const related = [...new Map(meta.related.map((r) => [r.title, r])).values()].slice(0, 24);
  return (
    <section className="sources">
      <h3>Sources used</h3>
      <ol>
        {meta.sources.map((s) => (
          <li key={s.index}>
            <a href={s.url} target="_blank" rel="noreferrer">{s.title}</a>
            {(s.revid ?? (s.index === 0 ? meta.revid : 0)) > 0 && (
              <>
                {' · '}
                <a className="muted" href={`https://en.wikipedia.org/w/index.php?oldid=${s.revid ?? meta.revid}`} target="_blank" rel="noreferrer" title="The exact version of the article that was read">
                  version used
                </a>
              </>
            )}
            {s.truncated && <span className="muted small"> · only the first part was read</span>}
          </li>
        ))}
      </ol>

      {related.length > 0 && (
        <>
          <h3>Explore deeper</h3>
          <div className="chips">
            {related.map((r) => (
              <button key={r.title} className="chip" title={`From the “${r.section}” section`} onClick={() => onOpen({ kind: 'article', name: r.title, wikipedia: r.title })}>{r.title}</button>
            ))}
          </div>
        </>
      )}

      {meta.furtherReading.length > 0 && (
        <>
          <h3>Books and scholarship cited by Wikipedia</h3>
          <ul className="reading">
            {meta.furtherReading.slice(0, 15).map((r, i) => (
              <li key={i}>{r.url ? <a href={r.url} target="_blank" rel="noreferrer">{r.text}</a> : r.text}</li>
            ))}
          </ul>
        </>
      )}

      {meta.scholarly.length > 0 && (
        <details>
          <summary>Scholarly links referenced in the articles ({meta.scholarly.length})</summary>
          <ul className="link-list">
            {meta.scholarly.map((u) => <li key={u}><a href={u} target="_blank" rel="noreferrer">{prettyUrl(u)}</a></li>)}
          </ul>
        </details>
      )}

      <h3>Search other reputable references</h3>
      <div className="chips">
        {meta.search.map((s) => <a key={s.url} className="chip" href={s.url} target="_blank" rel="noreferrer">{s.label} ↗</a>)}
      </div>
    </section>
  );
}

function prettyUrl(u: string) {
  try {
    const url = new URL(u);
    return `${url.hostname.replace(/^www\./, '')}${decodeURIComponent(url.pathname).slice(0, 60)}`;
  } catch {
    return u;
  }
}

function ChipRow({ label, items }: { label: string; items: Array<{ label: string; sub?: string; onClick: () => void }> }) {
  return (
    <div className="chip-row">
      <span className="chip-row-label">{label}</span>
      {items.map((it, i) => (
        <button key={i} className="chip" onClick={it.onClick}>{it.label}{it.sub && <span className="chip-sub"> · {it.sub}</span>}</button>
      ))}
    </div>
  );
}
