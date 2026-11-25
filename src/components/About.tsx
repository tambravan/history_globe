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
        <h3>Migrations</h3>
        <p>
          The movement paths are hand-curated, simplified sketches. Each one is marked with how strong its evidence is and
          links to the articles it is based on. Treat a path as a general direction with rough dates, not an exact route.
        </p>
        <h3>Articles</h3>
        <p>
          Entries are built from Wikipedia and Wikidata (CC BY-SA). A local, headless Claude Code session writes each entry
          using only the fetched articles, and puts the exact supporting quote after every claim. The server then checks
          each quote word for word against the article text, and any quote it can’t find is marked as unverified. Each
          source links to the exact version of the article that was read. If the
          sources don’t cover a topic, the entry says so. If the Claude Code CLI isn’t installed, the app shows Wikipedia’s
          own sections instead. In both cases, use the “Books and scholarship” and reference search links to go deeper.
        </p>
      </div>
    </div>
  );
}
