# Data sources and accuracy decisions

This file records every rule in History Globe that changes what a source says or how it is shown.
It covers the borders, search, entries, state populations and cities. If you change one of these
rules, update this file in the same commit. The code that applies each rule is named in brackets.

## Sources

| Data | Source | Licence | Covers |
|---|---|---|---|
| States | [Cliopatria](https://github.com/Seshat-Global-History-Databank/cliopatria) (Seshat), v0.2.1 | CC BY 4.0 | 3400 BCE – 2024, year-level borders |
| Peoples and cultures | [historical-basemaps](https://github.com/aourednik/historical-basemaps) (A. Ourednik) | GPL-3.0 | 123,000 BCE – 2010, world snapshots |
| State populations | [HYDE 3.3](https://doi.org/10.24416/UU01-AEZZIT) gridded population (`popc`), Klein Goldewijk et al. | CC BY 4.0 | 10,000 BCE – 2023, 5-arcminute grid |
| City sizes before 1950 | [Reba, Reitsma & Seto 2016](https://doi.org/10.1038/sdata.2016.34), from Chandler (1987) and Modelski (2003) | Open (NASA SEDAC) | 3700 BCE – 2000 |
| City sizes from 1950 | [UN World Urbanization Prospects 2018](https://population.un.org/wup/), File 12 | CC BY 3.0 IGO | 1950 – 2035, agglomerations of 300,000+ |
| Entries | Wikipedia and Wikidata | CC BY-SA 4.0 / CC0 | Fetched live |
| Migrations | Hand-curated (`public/data/migrations.json`) | — | Each entry lists its own sources |

## Borders and search (`data-pipeline/build.ts`)

- **Composite states and alliances.** Cliopatria names composite states in brackets, for example
  "(British Empire)", and also lists alliances. Both are drawn as dashed outlines rather than fills,
  because their members are drawn separately. The brackets are removed from the displayed name.
  Alliances can't be searched for.
- **Duplicates between the two datasets.** A historical-basemaps shape is dropped when a Cliopatria
  state of the same name exists in overlapping years. Names are compared loosely: "Han Empire"
  matches "Han" (`nameKey` in `lib.ts`).
- **Overlap with Cliopatria.** A historical-basemaps shape is also dropped when more than half its
  area lies inside Cliopatria states of that year. Cliopatria is year-level and peer-reviewed, so it
  takes precedence over the coarser snapshots.
- **Snapshots.** Each historical-basemaps snapshot is shown from its own year until the year before
  the next snapshot, so its shapes change in jumps.
- **Small shapes at low zoom.** Shapes under 300,000 km² appear only when zoomed in. At the lowest
  zooms the tile builder may also drop the smallest polygons to stay within tile size limits.
- **Search index.** Each state's search entry jumps to the year of its largest mapped extent.

## Entries (`server/`)

- **Finding the article.** Cliopatria's Wikipedia titles are trusted over its Wikidata ids, some of
  which point at the wrong item (`resolve` in `wiki.ts`). Peoples from historical-basemaps have no
  link, so the server tries an exact title, then a Wikidata label, then a full-text search. When the
  match isn't exact, the entry says so.
- **Wikidata facts.** Deprecated claims are never shown. If any claim is marked preferred, only the
  preferred claims are shown.
- **Citations.** Claude writes each entry only from the fetched articles and quotes its source after
  every claim. Each quote is checked word for word against the source (`quoteInSource` in `cite.ts`).
  The check ignores case, whitespace, curly versus straight quotes, dash types and trailing
  punctuation. Quotes under five words never count as verified. Unverified quotes are marked **[!]**.
- **Source length.** The main article is read up to 120,000 characters, and up to four sub-articles
  up to 40,000 each (`synthesize.ts`). The entry says when an article was only partly read.

## State populations (`data-pipeline/population.ts`)

1. **Method.** Each Cliopatria state shape is rasterised onto a 10-arcminute grid, counting cells
   whose centre lies inside it. A shape too small to contain a cell centre gets the cell under its
   middle. The state's population is the HYDE population in those cells. On the area-weighted test
   grid, rasterised areas match Cliopatria's own areas within 1.7% for 98% of shapes over 100,000 km².
2. **Years between HYDE timesteps.** The app uses HYDE's figures for every 1000 years from 4000 BCE
   to 0 CE, every century to 2000, and 1950, 2010 and 2020. In between, populations are interpolated
   geometrically, which assumes a constant growth rate (`popAt` in `src/lib/population.ts`). Each
   shape is summed at the timesteps that bracket its years, so a border change shows up in the year
   it happened.
3. **Composite states are ranked as one.** A state that belongs to a composite (British India within
   the British Empire, for example) isn't ranked separately. The composite's own shape is ranked
   instead, so an empire is never listed alongside its own colonies.
4. **No double counting.** Where two states' shapes overlap in the same year, the shared land counts
   only for the smaller, more local state. About 1,100 shapes overlap a smaller state at some point.
   Before 1900 this changes less than 0.1% of the population counted. After 1945 it mostly fixes
   stale borders, such as France still holding Algeria in 2000.
5. **Military occupation isn't counted for the occupier.** Cliopatria draws occupied territory as
   part of the occupying state, and sometimes keeps it there for decades. That land is removed from
   the occupier's shapes in the years listed below (`data-pipeline/corrections.ts`). In years when no
   local state exists in Cliopatria, the land counts for no state.

   | Occupier | Years | Land removed |
   |---|---|---|
   | United States | 1941–45 | Greenland and Iceland (wartime bases) |
   | United States | 1945–66 | US zone of Germany (occupation ended 1949) |
   | British Empire | 1945–46 | British zone of Germany |
   | French Fourth Republic | 1945–49 | French zone of Germany |
   | Soviet Union | 1945–48 | Soviet zone of Germany |
   | Soviet Union | 1945–46 | Soviet zone of Austria |
   | United States | 1945 | US zone of Austria |
   | United States | 1946–66 | Southern Korea (occupation ended 1948) |
   | Soviet Union | 1946–47 | Northern Korea |
   | United States | 1945–2005 | Japan, including Okinawa (occupation ended 1952; Okinawa returned 1972) |
   | United States | 1967–2005 | South Vietnam (an ally, not US territory) |
   | United States | 2006–13 | Iraq (US-led occupation 2003–11) |

   The mask is the occupied country's own Cliopatria shape from a later year. Corrections apply to a
   whole Cliopatria shape, and the US shape for 1967–2005 runs across Okinawa's return in 1972. So
   Okinawa (about 1M people) is left out of the US for 1967–72 as well.
6. **Rounding.** Totals are stored to three significant figures.

The map still draws Cliopatria's borders as published. The corrections affect only population
totals and which state a city is listed under.

### Known differences

- HYDE runs low for antiquity. Rome in 117 CE comes out at 43M against scholarly estimates of
  50–75M, and the Han in 2 CE at 50M against the census's 57.7M.
- Cliopatria's 1900–04 Russian Empire includes Manchuria, then under Russian occupation. About 30M
  people move from the Qing to Russia for those years. This occupation isn't corrected, because the
  Qing shape for those years leaves Manchuria out, so there is no double count.
- The Russian Empire comes out 20% above the 1897 census. Finland and the Central Asian
  protectorates explain about 5M of that; the rest is HYDE's allocation in the region.
- Colonies count for their empire. The United States in 1900 includes the Philippines and Puerto
  Rico, so it is 10% above the 1900 census, which counts only the states.

## Cities (`data-pipeline/population.ts`, `src/lib/population.ts`)

### Which figure is used

1. **Before 1950: Reba et al.** Where the Chandler and Modelski tables both give a figure for the
   same city and year, the app uses their mean. They sometimes differ a lot: Rome in 100 CE is 450k
   in one and 1M in the other.
2. **From 1950: UN WUP 2018 only.** Its urban agglomerations follow each country's own definition:
   metropolitan areas in the US and Japan, city limits or partial areas in some other countries.
   Reba et al.'s figures from 1950 on are discarded (1,190 records). They mixed definitions, giving
   city-limits counts for some cities in 2000 (New York 8.0M) and metropolitan counts for others in
   1975 (Detroit 4.8M). That mix made Detroit the second-largest US city.
   WUP figures after 2018 are UN projections. The app uses them up to 2025.
3. **Interpolation.** Between two records up to 400 years apart, a city's size is interpolated
   geometrically.
4. **No guessing outside the records.** A city has no size before its first record, because it
   entered the sources only once it was large; carrying its size backwards made Miami 458k in 1900.
   After its last record, or across a gap longer than 400 years, its last size is carried for at
   most 50 years.
5. **No old figures in modern years.** From 1950, a city without a UN figure isn't shown. That
   means it was under 300,000 in 2018 or has been absorbed into a larger agglomeration.

### Joining the two sources

Each UN agglomeration is joined to the historical city it grew from, so a city's figures run
continuously through 1950:

- **By name.** A historical city within 40 km whose name appears in the UN name is joined. "Mumbai
  (Bombay)" matches Bombay, and "New York-Newark" matches New York. If several match, the city
  named first wins, so "Marseille-Aix-en-Provence" joins Marseille, not Aix.
- **By distance.** Otherwise the largest historical city within 6 km is joined, provided it has a
  record from 1800 on. That catches different spellings (Kharkov and Kharkiv) while keeping ancient
  sites apart from the modern towns beside them (Babylon and Hillah, Ugarit and Latakia).
- **Unmatched agglomerations** are added as new cities from 1950.

The latest run joined 605 by name and 78 by distance, and added 1,177 new cities. To list every
join, run `DEBUG_CITIES=1 npm run data:population`.

### Names

- A historical city keeps its Reba et al. name, which is usually the English one.
- A UN-only city uses the English name in brackets: "Dubayy (Dubai)" becomes Dubai. Brackets that
  describe the area, such as "(incl. …)", are dropped. Chinese province suffixes are dropped too
  ("Guangzhou, Guangdong" becomes Guangzhou).
- `CITY_NAMES` in `corrections.ts` overrides three kinds of name:
  - **Spelling errors in Reba et al.:** "Sao Paolo" becomes São Paulo, "Beruit" becomes Beirut.
  - **Official renamings:** Calcutta becomes Kolkata, Kiev becomes Kyiv, Smyrna becomes Izmir.
  - **Older romanisations:** Swatow becomes Shantou.
  - **UN brackets that hold a former name instead of the English one:** "Makassar (Ujung Pandang)".

  Each city has a single name for all years, so the current one is used.

### Which state a city is in

- **Containment.** A city is in a state when its point lies inside the state's shape. The same
  smallest-state rule and occupation corrections apply as for population totals (`assignRulers` in
  `lib.ts`).
- **Port cities.** Some ports geocode just offshore of Cliopatria's simplified coastline, such as
  Istanbul and Venice. In years when no state contains the point, a state whose border is within
  about 20 km counts.
- **Unassigned cities.** 36 cities never fall inside any mapped state.

## Fact check

App figures compared with independent references (census counts where they exist), as of the
latest data build. "Within" means inside the reference range.

| | Year | App | Reference | Difference |
|---|---|---|---|---|
| United States (total) | 1900 | 84.1M | 76.2M (census; states only) | +10%, colonies included |
| United States | 1950 | 156M | 151.3M (census) | +3% |
| United States | 2000 | 279M | 281.4M (census) | −1% |
| United States | 2020 | 331M | 331.4M (census) | 0% |
| Han dynasty | 2 | 50.1M | 57.7M (census) | −13% |
| Roman Empire | 117 | 43.2M | 50–75M (scholarly estimates) | −14% |
| Russian Empire | 1897 | 153M | 125.6M (census), 128.2M with Finland | +20% |
| Japan | 1955 | 82.4M | 89.3M (census) | −8% |
| India | 1951 | 381M | 361.1M (census) | +5% |
| China | 1953 | 571M | 582.6M (census) | −2% |
| West Germany | 1950 | 46.7M | 50–51M (census) | −7% |
| Rome (city) | 100 | 725k | 450k–1M (estimates) | within |
| Baghdad | 900 | 900k | 300k–1M (estimates) | within |
| Beijing | 1800 | 1.1M | 1.1M (Chandler) | within |
| London | 1801 | 865k | 0.96–1.1M (census, built-up vs. Greater London) | −10% |
| London | 1901 | 6.5M | 4.5M (County) – 6.5M (Greater London) | within |
| Paris | 1901 | 3.4M | 2.7M (city) – 3.6M (agglomeration) | within |
| New York | 1900 | 4.2M | 3.44M (five boroughs) – 4.8M (metro) | within |
| New York | 2020 | 18.8M | 18.8–19.4M (WUP; 2020 Census urban area) | within |
| Los Angeles | 2020 | 12.4M | 12.2–12.4M | within |
| Chicago | 2020 | 8.9M | 8.7–8.9M | within |
| Detroit | 2020 | 3.5M | 3.8–4.4M | −7%, 12th in the US |
| Tokyo | 2020 | 37.4M | 37.4M (WUP) | 0% |

US cities in 2024: New York 19.1M, Los Angeles 12.6M, Chicago 9.0M, Houston 6.8M, Dallas–Fort Worth
6.6M, Miami 6.3M. That's the same order as the 2020 Census urban areas, except that Houston and
Dallas are a little ahead of Miami.
