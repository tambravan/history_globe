# History Globe

An interactive globe for studying how states, peoples, and migrations changed over time. Drag the year slider to
redraw the borders for that year. Click any state, people, or migration path to read a detailed, cited entry about it.

## Setup

```bash
npm install
brew install tippecanoe        # builds the vector tiles
cp .env.example .env           # then fill in the values below
```

Download the raw datasets into `data/raw/`:

```bash
cd data/raw
curl -LO https://github.com/Seshat-Global-History-Databank/cliopatria/raw/main/cliopatria.geojson.zip && unzip cliopatria.geojson.zip
mkdir -p basemaps && cd basemaps
curl -s https://api.github.com/repos/aourednik/historical-basemaps/contents/geojson \
  | python3 -c "import json,sys;[print(f['download_url']) for f in json.load(sys.stdin) if f['name'].startswith('world_')]" \
  | xargs -n1 -P8 curl -sLO
```

Build the tiles (about 30 seconds) and run the app:

```bash
npm run data    # → public/tiles/borders.pmtiles + public/data/polity-index.json
npm run dev     # web on http://localhost:5173, API on :8787
npm test
```

### `.env`

No API key is needed. Entries are written by a headless Claude Code session (`claude -p`) that uses your existing
Claude Code login, so the [Claude Code CLI](https://code.claude.com) must be installed and signed in. All variables are
optional.

| Variable | Purpose |
|---|---|
| `WIKIMEDIA_CONTACT` | An email address or URL to include in the User-Agent. Wikimedia limits clients without contact info to about 10 requests per minute, and one entry needs about 9. |
| `CLAUDE_MODEL`, `CLAUDE_EFFORT` | Override the model and effort level the headless session uses. |
| `CLAUDE_BIN` | Path to the `claude` CLI if it isn't on your `PATH`. |
| `HISTORY_GLOBE_AI=off` | Show Wikipedia's own sections instead of Claude-written entries. |

## How it works

- **Borders.** `data-pipeline/build.ts` merges the two border datasets into one PMTiles file with four layers:
  `polities`, `cultural`, `relations`, and `labels`. Every feature carries `from` and `to` years, so the slider
  filters entirely on the client.
  - [Cliopatria](https://github.com/Seshat-Global-History-Databank/cliopatria) (Seshat, CC BY 4.0) covers states from 3400 BCE to 2024 CE.
  - [historical-basemaps](https://github.com/aourednik/historical-basemaps) (GPL-3.0) covers peoples, tribes, and cultural regions from 123,000 BCE onward. Each snapshot stays on screen until the next one.
- **Migrations.** `public/data/migrations.json` is curated by hand. Each entry has dated waypoints, a kind (migration,
  conquest, or forced displacement), a confidence level, and its sources.
- **Entries.** `server/` is a small Hono API.
  - It finds the article for a map feature by title first, because some of Cliopatria's Wikidata ids point at the
    wrong item. Unlinked names from historical-basemaps are matched by exact title, then Wikidata label, then search,
    and inexact matches are flagged in the UI.
  - It fetches the article, its "Main article" sub-articles on religion, culture, society and so on, and Wikidata facts
    (respecting Wikidata's preferred and deprecated ranks).
  - A headless Claude Code session (`server/claudeCode.ts`) then writes the entry from those documents alone. It runs
    with no tools, no MCP servers, no settings and an empty working directory, and adds a `{{cite|doc|verbatim quote}}`
    marker after each claim. `server/cite.ts` checks every quote word for word against the source text, and any quote
    it can't find is shown as **unverified**.
  - Generation runs as a job keyed by article (`server/jobs.ts`). Closing the panel doesn't waste a half-written entry,
    and opening the same subject twice joins the running job. Finished entries are cached in `server/cache.db`; the
    "refresh" link rebuilds one, and the old version is kept until the new one is ready.
