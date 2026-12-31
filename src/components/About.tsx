import { useEffect, useState } from 'react';
import type { Settings } from '../../shared/types.ts';
import { errorMessage } from '../../shared/format.ts';

/** Who writes entries, and a field for the user's own Claude API key. */
function EntryWriter() {
  const [settings, setSettings] = useState<Settings>();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/api/settings').then((r) => r.json()).then(setSettings).catch(() => {});
  }, []);

  const save = async (apiKey: string | null) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/settings', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ apiKey }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      setSettings(body);
      setKey('');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (!settings) return null;
  return (
    <>
      <h3>Who writes the entries</h3>
      <p>
        {settings.writer === 'cli' && <>Your Claude Code CLI writes them, using your Claude Code login.</>}
        {settings.writer === 'api' && <>Claude writes them through the Claude API, billed to your API key.</>}
        {settings.writer === 'wikipedia' && <>Nobody yet. You’ll see Wikipedia’s own text until you install the Claude Code CLI or add a Claude API key.</>}
      </p>
      {settings.writer !== 'cli' && !settings.keyFromEnv && (
        settings.hasKey ? (
          <p>An API key is saved on this computer. <button className="link" disabled={busy} onClick={() => save(null)}>Remove it</button></p>
        ) : (
          <form className="key-form" onSubmit={(e) => { e.preventDefault(); if (key.trim()) save(key); }}>
            <input type="password" placeholder="sk-ant-…" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" spellCheck={false} />
            <button className="ghost-btn" disabled={busy || !key.trim()}>{busy ? 'Checking…' : 'Save key'}</button>
          </form>
        )
      )}
      {!settings.hasKey && settings.writer !== 'cli' && (
        <p className="hint">Get a key at <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">console.anthropic.com</a>. It’s stored encrypted on this computer and only sent to Anthropic.</p>
      )}
      {error && <div className="note error">{error}</div>}
    </>
  );
}

export default function About({ onClose }: { onClose: () => void }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <button className="close" onClick={onClose} aria-label="Close">✕</button>
        <h2>About the data</h2>
        <p>
          Every border, path, and paragraph in History Globe comes from a source you can check. Maps of the past are
          reconstructions. Many historical boundaries were zones of influence rather than lines, and scholars disagree
          about plenty of them.
        </p>
        <h3>Borders</h3>
        <ul>
          <li>
            <a href="https://github.com/Seshat-Global-History-Databank/cliopatria" target="_blank" rel="noreferrer">Cliopatria</a>{' '}
            (Seshat Global History Databank): about 1,600 polities from 3400 BCE to 2024 CE, each with its own year ranges.
            Licensed CC BY 4.0. These are the solid-colored states. Its unions, alliances and composite states (such as
            the British Empire as a whole) are drawn as dashed outlines under “Unions &amp; alliances”, since their members
            are mapped separately.
          </li>
          <li>
            <a href="https://github.com/aourednik/historical-basemaps" target="_blank" rel="noreferrer">historical-basemaps</a>{' '}
            by André Ourednik: world snapshots from 123,000 BCE to 2010, which include peoples, tribes, and cultural regions.
            Licensed GPL-3.0. These are the hatched areas, with dashed outlines where the border is only approximate. A
            snapshot stays on screen until the next one, so the shapes change in jumps. Where it duplicates a Cliopatria
            state, only Cliopatria’s version is shown. Its groups aren’t linked to articles, so the app looks for the
            matching Wikipedia article and tells you when the match isn’t exact.
          </li>
          <li>
            Physical geography comes from <a href="https://www.naturalearthdata.com/" target="_blank" rel="noreferrer">Natural Earth</a>{' '}
            (public domain) and shows today’s coastlines and rivers.
          </li>
        </ul>
        <h3>Population</h3>
        <p>
          State populations are modelled estimates. They add up the{' '}
          <a href="https://doi.org/10.24416/UU01-AEZZIT" target="_blank" rel="noreferrer">HYDE 3.3</a>{' '}
          population grid (Klein Goldewijk et al., Utrecht University, CC BY 4.0) inside each state’s Cliopatria borders.
          HYDE spreads regional estimates across land according to land use. Its figures are given every thousand years
          before 0 CE, every century until 1700 and more often after that, and the years in between are interpolated. Read
          them as rough orders of magnitude, especially for ancient states. Land under military occupation isn’t counted
          for the occupier, and where two states’ borders overlap, the land counts for the smaller one.
        </p>
        <p>
          City sizes before 1950 come from{' '}
          <a href="https://doi.org/10.1038/sdata.2016.34" target="_blank" rel="noreferrer">Reba, Reitsma &amp; Seto (2016)</a>,
          which geocodes Tertius Chandler’s and George Modelski’s historical city estimates. From 1950 they come only from the
          UN’s <a href="https://population.un.org/wup/" target="_blank" rel="noreferrer">World Urbanization Prospects 2018</a>{' '}
          (CC BY 3.0 IGO), which measures urban agglomerations, so modern figures are for whole metropolitan areas. Figures
          after 2018 are UN projections. A city has no size before its first record.
        </p>
        <h3>Migrations</h3>
        <p>
          The movement paths are hand-curated, simplified sketches. Each one is marked with how strong its evidence is and
          links to the articles it is based on. Treat a path as a general direction with rough dates, not an exact route.
        </p>
        <h3>Articles</h3>
        <p>
          Entries are built from Wikipedia and Wikidata (CC BY-SA). Claude writes each entry, through your Claude Code CLI or
          your own API key, using only the fetched articles, and puts the exact supporting quote after every claim. The server then checks
          each quote word for word against the article text, and any quote it can’t find is marked as unverified. Each
          source links to the exact version of the article that was read. If the
          sources don’t cover a topic, the entry says so. With neither set up, the app shows Wikipedia’s
          own sections instead. In both cases, use the “Books and scholarship” and reference search links to go deeper.
        </p>
        <EntryWriter />
      </div>
    </div>
  );
}
