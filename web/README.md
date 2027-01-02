# QuantOnEdge in the browser

A market desk for Indian stocks that runs in a browser tab. The page is static files, every answer is worked out on the visitor's device, and there is no backend.

**Live:** [prajax.com/quantonedge](https://prajax.com/quantonedge/)

## What it does

- **Answers commands and plain questions with cards.** There are 404 commands in eight groups and a gallery of 717 charts and tables. They work as soon as the page has its data, without an AI model.
- **Names its data.** Every card states its source and its date. The first screen states the day of the closing prices and the time of the last data build, and says so when a later trading day has closed.
- **Scans for unusual days.** 652 detectors in 13 families look for unusual price, volume or delivery. The market scan runs a standard set of 10 over the larger NSE stocks; a scan of one stock runs all of them.
- **Runs the AI locally, if one is wanted.** There are 11 models. Gemma 4 E2B and E4B run through LiteRT-LM; the other nine run through transformers.js. Nine of the 11 need WebGPU; SmolLM2 360M and SmolLM2 135M also run on the CPU.
- **Suggests a model that suits the device.** Gemma 4 E2B on a desktop with WebGPU and at least 8 GB of memory, Qwen3.5 0.8B on other devices with WebGPU, and SmolLM2 360M without WebGPU. Nothing is downloaded until the visitor asks for it.
- **Searches the web for current events.** A question about a trade deal, the Budget or a rate decision returns an impact brief: the sectors and listed companies the coverage names, the line that names each, and the matching moves from the data on the device. Every line carries its source.
- **Never gives a tip.** It reports what the data and the coverage say, and does not tell anyone to buy or sell.

## What it does not have

- Company accounts: sales, profit, balance sheets, and the P/E of single companies.
- Shareholding, and the dividend records and insider trades of most companies.
- Each day's open, high and low. The site holds closes, and for the leading stocks also volume and traded value.
- Prices from during the day, overseas index levels of today and today's bond yields.

A command that needs one of these says what is missing and shows what the site's own data can tell. Nothing is estimated in its place.

## What leaves the device

| | |
|---|---|
| Questions and the model's answers | Stay in the tab |
| Web search (on by default) | Only the cleaned search words go to public search and news services. `/web off` stops it |
| Portfolio | Never asked for; there is nothing to upload |
| Analytics and ads | The page loads Google Analytics and Google's ad script. The app gives them no question, prompt or stock symbol (`src/core/telemetry.ts`) |
| Microphone | Used only after a tap on the microphone button. The browser's own speech recognition turns speech into text, and some browsers do that on their maker's servers |
| Chats, notes, watchlist, settings, downloaded models | Kept in browser storage on the device |

[PRIVACY.md](../PRIVACY.md#the-browser-app) lists every service the page contacts.

## Data

The files under `public/data/` are built from public sources, listed with their limits in [DATA_SOURCES.md](DATA_SOURCES.md).

| File | What it holds |
|---|---|
| `data_version.json` | The date of the current prices and the time of the build (under 1 KB). The app reads this first and downloads the rest only when it is newer |
| `landing_core.json` | The few figures the landing page shows before anything else loads, with the same date and time |
| `market_panel.json` | Daily closes, volume and traded value of about 520 leading stocks, and the levels of 169 NSE indices, since December 2023 |
| `history/*.json` | Daily closes of the NSE stocks over the same days, split by first letter |
| `universe_latest.json` | The latest close of more than 6,000 listings on NSE and BSE, with the codes and names that have changed |
| `corporate_actions.json` | Splits, bonuses, consolidations and demergers the price history is adjusted for, with the ratio used, and the jumps left as they are, with the reason |
| `options.json` | Open interest, max pain and put-call ratio for every F&O underlying, from NSE's end-of-day file |
| `live_feeds.json` | Delivery, bulk and block deals, FII and DII totals, IPOs, trading holidays, participant open interest, F&O ban list, news, exchange filings, official releases, fund values, exchange rates |
| `gov_series.json` | Government series from data.gov.in: petroleum consumption, crude processed and produced, foreign investment by sector, vehicles by maker |
| `knowledge_bank.json` | 500 public stock screens from Screener.in, each with its link. The website shows each rule once, so its count is lower |
| `catalog.json` | The command and chart catalogue, exported from the Android app's code. `src/core/webCatalog.ts` keeps the part the website offers |
| `packs/`, `pack_index.json` | Charts recorded with their date from the Android app's tests. A card that shows one calls it an archived reference |

### Refreshing it

The GitHub job `.github/workflows/web-data.yml` adds the latest session, listings and changed codes to the files, commits them and uploads them to the live site's `data/` folder. A timer starts it at 7:15 pm, 9:15 pm, 12:15 am and 10:15 am IST around each trading day; [DATA_SOURCES.md](DATA_SOURCES.md#when-the-files-are-rebuilt) explains it. A change to the app itself needs [publishing](#publishing).

By hand, from the repository root:

```bash
DATA_GOV_IN_KEY=... python3 scripts/kp/build-web-data.py   # prices, feeds, government series
node web/scripts/landing-core.mjs                            # the landing page's figures
python3 scripts/kp/build-universe-3y.py                      # the whole price history again, from NSE's files
```

`DATA_GOV_IN_KEY` is a free key from data.gov.in. It belongs in the environment or in the repository's Actions secrets, never in a file. Without it the government series stay as they are. When a source cannot be reached, the script keeps the last real values; it never substitutes test data.

## Developing

```bash
cd web
npm ci
npm run dev        # http://localhost:5173/quantonedge/
npm test           # Vitest: answers, web search, model rules, data freshness
npm run build      # copies the chart engines, type-checks, builds dist/
npm run preview    # http://localhost:4173/quantonedge/
npm run visuals    # after a change to any card: lists the charts each command really draws
```

Tests run on the data files in the repository and on recorded real responses in `src/core/__fixtures__/`. Nothing in them is invented.

The chart engines are copied from `../app/src/main/assets/viz/` by `npm run sync:viz`, so the Android app and the browser draw the same charts. The copy changes a few colours and widths for the site's palette and narrow screens, listed in `scripts/sync-viz.mjs`.

## Publishing

The build is plain static files with the base path `/quantonedge/`.

```bash
npm run build
node scripts/publish-gcs.mjs dist --bucket <bucket> --path /quantonedge        # prints the plan only
node scripts/publish-gcs.mjs dist --bucket <bucket> --path /quantonedge --go   # uploads
```

The uploader stores text files Brotli-compressed and sets cache headers per file type. Notes on caching in front of the bucket are in [CLOUDFLARE_OPTIMIZATION.md](CLOUDFLARE_OPTIMIZATION.md).

## Layout

```text
web/
├── src/
│   ├── ai/           # Local model engines, the worker, voice
│   ├── core/         # Web search, impact briefs, data loading, trading days, storage, anomaly detectors, checks on numbers
│   ├── term/         # The command engine: routing, planner, chart blocks
│   │   └── desks/    # The cards, one family of files per topic
│   ├── components/   # UI
│   ├── state/        # Chat and runtime state
│   └── styles/       # The theme
├── public/data/      # The data files above
└── scripts/          # sync-viz.mjs, landing-core.mjs, drawable-visuals.mjs, publish-gcs.mjs
```

[ARCHITECTURE.md](../ARCHITECTURE.md#the-browser-app) follows a command from the input box to the card.

Educational only: not investment, tax or financial advice.
