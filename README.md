# History Globe

An interactive globe for studying how states, peoples, and migrations changed over time. Drag the year slider to
redraw the borders for that year. Click any state, people, or migration path to read a detailed, cited entry about it.

## Download

Get the installer for your system from the [latest release](https://github.com/tambravan/history_globe/releases/latest):
`.dmg` for macOS (`arm64` for Apple silicon, `x64` for Intel), `.exe` for Windows, `.AppImage` for Linux.

The app isn't code-signed yet, so the first launch shows a warning:

- **macOS:** open the app once, then go to System Settings → Privacy & Security and click **Open Anyway**.
- **Windows:** click **More info → Run anyway**.
- **Linux:** `chmod +x History-Globe-*.AppImage`, then run it.

Entries are written by Claude. If the [Claude Code CLI](https://code.claude.com) is installed and signed in, the app uses
it. Otherwise, add your own Claude API key under **About the data** (it's billed to your API account). Without
either, the app shows Wikipedia's own text.

## Development setup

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

For the population card, also download these (optional; without them the card is hidden). How the pipeline
combines and corrects them is documented in [docs/DATA.md](docs/DATA.md).

- **HYDE 3.3** gridded population from [Utrecht University](https://doi.org/10.24416/UU01-AEZZIT) (CC BY 4.0). The
  site blocks scripted downloads, so open it in a browser and save the `baseline/zip/<year>_pop.zip` files into
  `data/raw/hyde/`. Take at least every 1000 years from `4000BC` to `0AD`, every century from `100AD` to `2000AD`
  and `2020AD`. The decades from 1710 to 1990 make modern figures more precise.
- **Historical Urban Population, 3700 BC – AD 2000** (Reba, Reitsma & Seto 2016) from
  [NASA SEDAC](https://www.earthdata.nasa.gov/data/catalog/esdis-ciesin-sedac-uspat-hup-1.0) (free Earthdata login).
  Save its "Historical Urban Population" sheet as CSV into `data/raw/cities/`.
- **World Urbanization Prospects 2018**, File 12 (urban agglomerations of 300,000+, 1950–2035) from the
  [UN](https://population.un.org/wup/) (CC BY 3.0 IGO). It is in the archive at
  `https://population.un.org/wup/assets/Download/Archive/WUP2018-Excel-files.zip`. Save the "Data" sheet of
  `WUP2018-F12-Cities_Over_300K.xls` as CSV into `data/raw/wup2018/`.

Build the tiles (about 30 seconds) and run the app:

```bash
npm run data    # → public/tiles/borders.pmtiles, polity-index.json, population.json, cities.json
npm run data:population   # just the population files
npm run dev     # web on http://localhost:5173, API on :8787
npm test
```

### `.env`

Entries are written by a headless Claude Code session (`claude -p`) that uses your existing Claude Code login when the
[Claude Code CLI](https://code.claude.com) is installed. Without it, they're written through the Claude API with the key
saved in the app or `ANTHROPIC_API_KEY`. All variables are optional.

| Variable | Purpose |
|---|---|
| `WIKIMEDIA_CONTACT` | An email address or URL for the User-Agent that Wikimedia asks for. Defaults to this repo's URL. |
| `ANTHROPIC_API_KEY` | A Claude API key, used when the `claude` CLI isn't installed. |
| `CLAUDE_MODEL`, `CLAUDE_EFFORT` | Override the model and effort level used to write entries (API default: `claude-opus-5-5` at `high`). |
| `CLAUDE_BIN` | Path to the `claude` CLI if it isn't on your `PATH`. |
| `HISTORY_GLOBE_AI=off` | Show Wikipedia's own sections instead of Claude-written entries. |

## How it works

- **Borders.** `data-pipeline/build.ts` merges the two border datasets into one PMTiles file with four layers:
  `polities`, `cultural`, `relations`, and `labels`. Every feature carries `from` and `to` years, so the slider
  filters entirely on the client.
  - [Cliopatria](https://github.com/Seshat-Global-History-Databank/cliopatria) (Seshat, CC BY 4.0) covers states from 3400 BCE to 2024 CE.
  - [historical-basemaps](https://github.com/aourednik/historical-basemaps) (GPL-3.0) covers peoples, tribes, and cultural regions from 123,000 BCE onward. Each snapshot stays on screen until the next one.
- **Population.** `data-pipeline/population.ts` rasterises every Cliopatria state onto a 10-arcminute grid and sums
  the HYDE 3.3 population grid inside it at each HYDE timestep. Composite states such as the British Empire are
  ranked as one, in place of their members, and occupied territory doesn't count for the occupier. City sizes come
  from Reba et al. before 1950 and the UN's World Urbanization Prospects from 1950. Each city is assigned to the
  state whose borders contain it, year by year. The client interpolates both between timesteps. Every rule that
  affects the numbers, and a fact check against census figures, is in [docs/DATA.md](docs/DATA.md).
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

## Desktop app

The desktop app is an [Electron](https://www.electronjs.org) shell (`electron/main.ts`). It runs the same server
(`createApp` in `server/app.ts`) on a random localhost port, serves the built web app and tiles from it, and opens a
window on it. The entry cache and the saved API key (encrypted with the OS keychain) live in the app's data folder,
for example `~/Library/Application Support/History Globe` on macOS.

```bash
npm run app     # build and open the desktop app from this checkout
npm run dist    # build installers for this OS into release/ (add `-- --publish never` to skip uploading)
```

Windows and Linux builds update themselves from GitHub Releases. Unsigned macOS builds can't, so they show a
"new version available" dialog that links to the release.

## Releasing

Pushing a version tag builds the installers for macOS, Windows and Linux in GitHub Actions
(`.github/workflows/release.yml`) and attaches them to a GitHub Release for that tag:

```bash
npm version patch           # or minor / major: bumps package.json and creates the tag
git push --follow-tags
```

The vector tiles are too large for git, so the workflow downloads them from the `data-v1` release. When you rebuild
them, upload them as a new data release and update `TILES_RELEASE` in the workflow:

```bash
npm run data
gh release create data-v2 public/tiles/borders.pmtiles --title "Tile data v2" --notes "Border tiles" --prerelease --latest=false
```

Users can only download releases from a public repository. While this repo is private, releases are visible only to
you.

