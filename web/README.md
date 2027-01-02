# QuantOnEdge — the browser app

A market desk for Indian stocks that runs in a browser tab. The page is static files; the AI model runs on your own device; there is no backend.

**Live:** [prajax.com/quantonedge](https://prajax.com/quantonedge/)

## What it does

- **Answers without waiting for a model.** 429 commands and 1,012 real-data visuals work as soon as the page loads.
- **Runs the AI locally.** Eleven models to choose from. Gemma 4 E2B and E4B run through LiteRT-LM; the other nine run through transformers.js. Nine of the eleven need WebGPU; SmolLM2 360M and SmolLM2 135M also run on CPU.
- **Picks a sensible default.** A desktop with WebGPU and 8 GB of memory starts on Gemma 4 E2B; other WebGPU devices start on Qwen3.5 0.8B; a browser without WebGPU starts on SmolLM2 360M.
- **Searches the web for current events.** Ask what a trade deal, the Budget or a rate decision means for the market and it returns an impact brief: the sectors and listed companies the coverage names, the line that names each, and the matching moves from the data on the device. Every line carries its source.
- **Never gives a tip.** It reports what the data and the coverage say. It does not tell you to buy or sell.

## What leaves the device

| | |
|---|---|
| Your questions and the model's answers | Stay in the tab |
| Web search (on by default) | Only the cleaned search words go to public search and news services. `/web off` stops it |
| Portfolio | Never asked for; there is nothing to upload |
| Analytics and ads | The page loads Google Analytics and Google's ad script. The app sends them no question, prompt or stock symbol (`src/core/telemetry.ts`) |
| Settings, chat memory, downloaded models | Browser storage on your device |

## Data

Files under `public/data/`, built from public sources — listed with their limits in [DATA_SOURCES.md](DATA_SOURCES.md).

| File | What it holds |
|---|---|
| `market_panel.json` | Daily closes, volume and traded value for 521 leading stocks and 169 NSE indices over 760 sessions |
| `history/*.json` | Price history for the wider list, split by first letter |
| `universe_latest.json` | Directory of more than 6,400 listings on NSE and BSE, with the codes and names that have changed |
| `corporate_actions.json` | Splits, bonuses, consolidations and demergers the price history has been adjusted for, with the ratio used, and the jumps left as they are, with the reason |
| `options.json` | Open interest, max pain and put/call ratio for every F&O underlying, from NSE's end-of-day file |
| `data_version.json` | Dates of the current files (under 1 KB); the app reads this first and downloads the rest only when it is newer |
| `live_feeds.json` | Delivery, bulk and block deals, FII and DII totals, IPOs, trading holidays, participant open interest, F&O ban list, news, exchange filings, official releases, fund values, exchange rates |
| `gov_series.json` | Government series from data.gov.in: petroleum, crude, FDI by sector, vehicle registrations |
| `catalog.json`, `packs/` | The command and visual catalogue and 436 pre-built cards, exported from the Android app's code |

The counts above are as of the 1 January 2027 data build.

### Refreshing it

A GitHub job (`.github/workflows/web-data.yml`) runs on weekdays after 7 PM IST and every night before 10 PM IST (GitHub may start it some hours late). It adds the new session, new listings and changed codes to the files, commits them and uploads them to the live site's `data/` folder. Changes to the app itself still need [publishing](#publishing).

To run it by hand, from the repository root:

```bash
DATA_GOV_IN_KEY=... python3 scripts/kp/build-web-data.py   # prices, feeds, government series
python3 scripts/kp/build-universe-3y.py                      # the whole price history again, from NSE's files
```

`DATA_GOV_IN_KEY` is a free key from data.gov.in. Keep it in the environment or in the repository's Actions secrets — never in a file here. Without it the government series are left as they are. When a source cannot be reached, the script keeps the last real values; it never substitutes test data.

## Developing

```bash
cd web
npm install
npm run dev        # http://localhost:5173/quantonedge/
npm test           # Vitest: answers, web search, model rules, data freshness
npm run build      # copies the chart engines, type-checks, builds dist/
npm run preview    # http://localhost:4173/quantonedge/
```

Tests use recorded real responses, kept in `src/core/__fixtures__/`. Nothing in them is invented.

The chart engines are copied from `../app/src/main/assets/viz/` by `npm run sync:viz`, so the Android app and the browser draw the same charts.

## Publishing

The build is plain static files with the base path `/quantonedge/`.

```bash
npm run build
node scripts/publish-gcs.mjs dist --bucket <bucket> --path /quantonedge        # prints the plan only
node scripts/publish-gcs.mjs dist --bucket <bucket> --path /quantonedge --go   # uploads
```

The uploader stores text files Brotli-compressed and sets cache headers per file type, which cuts what leaves the bucket by about two thirds. Notes on caching in front of the bucket are in [CLOUDFLARE_OPTIMIZATION.md](CLOUDFLARE_OPTIMIZATION.md).

## Layout

```text
web/
├── src/
│   ├── ai/           # Local model engines, the worker, voice
│   ├── core/         # Web search, impact briefs, data loading, storage, checks on numbers
│   ├── term/         # The command engine
│   ├── components/   # UI
│   └── state/        # Chat and runtime state
├── public/data/      # The data files above
└── scripts/          # sync-viz.mjs, publish-gcs.mjs
```

Educational only — not investment, tax or financial advice.
