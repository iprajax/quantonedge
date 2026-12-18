# Khayali Pulao Web (`/khayali-pulao`)

**Zero-backend, on-device Indian Market Terminal & WebGPU Gemma 4 AI** — 100% feature replica of the Android app in a mobile-first PWA and desktop 3-pane Bloomberg Workstation, engineered to deploy statically to `https://prajax.com/khayali-pulao/`.

## Architecture (Zero Backend)

- **Single-Source Visualizations (`119` offline D3 charts + `1,012` real-data visuals)**: `npm run sync:viz` mirrors `../app/src/main/assets/viz/` cleanly into `public/viz/` (no symlinks, full `/publish` compatibility) and wires a zero-network `postMessage` iframe bridge for interactive theme switching, height auto-fit, and ticker tap inspection.
- **429 Terminal Commands & Multi-Step Planner**:
  - `public/data/catalog.json` — Exported directly from Android's `Terminal`, `VisualCatalog`, and `StockOntology` via `KP_EXPORT_WEB=1 ./gradlew testDebugUnitTest --tests '*ExportWebBundleTest*'`.
  - `public/data/market_panel.json` — 740 real NSE trading sessions across 97 liquid equities + 169 real NSE indices with P/E, P/B, Dividend Yield, and official sector rosters.
  - `public/data/packs/*.json` — 436 real-data verified cards from all 19 Kotlin desk packs.
  - `public/data/live_feeds.json` — Refreshable via `python3 ../scripts/kp/build-web-data.py` (NSE delivery %, bulk/block deals, participant F&O OI, F&O ban list, Indian business news, exchange filings, World Bank macro).
  - Direct CORS-open live browser fetches to `api.mfapi.in` (mutual funds), `api.worldbank.org` (India macro), and `huggingface.co` (Gemma 4 weights).
- **On-Device AI (`@litert-lm/core` WebGPU)**:
  - Loads **Gemma 4 E2B** (`~1.6 GB INT4`) or **Gemma 4 E4B** directly in the browser GPU via self-hosted LiteRT-LM WASM (`public/wasm/`).
  - Weights are streamed from Hugging Face directly to the browser and cached locally via the Cache API (or loaded from a local `.litertlm` file).
  - Uses `Conversation.clone()` checkpoints so Stop / Barge-in never corrupts the KV cache, plus `NumberGuard` verification against live desk numbers.
  - Instant boot ("Gemma First Access"): all 429 commands and 1,012 visuals execute locally with zero wait even before WebGPU Gemma 4 is enabled.
- **4 Finite State Machines (1:1 Android Parity)**:
  - `ChatFlow` (`Idle | Thinking | Generating | Error`) with queued prompt drain.
  - `VoiceFlow` (`Off | Listening | Hearing | Thinking | Speaking | Paused`) + Indian financial pronunciation (`pronounceIndian`).
  - `PageStack` (`← Back`, `Forward →`, `Latest`, `History` jump modal).
  - `ConversationContext` (entity focus stack, mid-flow `"back to <stock>"` & `"continue"` resume).
- **Production Personalization & Private Local Portfolio**:
  - Investor profile (Name, Persona, Risk Style, Age, Horizon, Tax Slab/Regime, Monthly SIP, FIRE Expense, Preferred Sectors, Custom Instructions) + natural-language chat memory extraction.
  - 100%-local Zerodha Console / Kite CSV importer (`parseHoldingsCsv`) + 8-stock Demo Portfolio.
  - All personal state stays strictly in browser storage; GA4 telemetry (`src/core/telemetry.ts`) NEVER sends prompts, holdings, symbols, or amounts.

## Responsive Layout

- **Mobile (`< 960px`)**: Native app shell (`100dvh`, `viewport-fit=cover`, safe-area insets, slide-over left drawer, floating `Gemma 4 Analyst ▾` selector, bottom composer with `+` sheet / `/` slash autocomplete / `@` holdings autocomplete / live voice bar, sticky `PageStack` + capsule pills, expressive ambient bottom glow + top aurora, fullscreen artifact expand modal).
- **Desktop / Laptop (`≥ 960px` / `≥ 1240px`)**: 3-pane Institutional Workstation — collapsible persistent left rail + centered chat workspace (`⌘K` command palette) + toggleable right **Live Artifact Canvas** (`Canvas`, `Pinned`, `Watchlist` tabs) for side-by-side D3 chart inspection.

## Local Development & Verification

```bash
cd web
npm install          # if behind a corporate root CA on macOS: NODE_USE_SYSTEM_CA=1 npm install
npm run dev          # http://localhost:5173/khayali-pulao/
npm test             # Vitest parity, state machines, ontology, terminal engine & privacy tests
npm run build        # syncs D3 charts & WASM -> tsc --noEmit -> vite build -> dist/
npm run preview      # http://localhost:4173/khayali-pulao/
```

## Refreshing Static Data Snapshots

```bash
# Re-export catalog, 740-day market panel, and all 436 verified pack cards from Kotlin source:
KP_EXPORT_WEB=1 ./gradlew testDebugUnitTest --tests '*ExportWebBundleTest*'

# Refresh live NSE delivery, bulk deals, participant OI, news & exchange filings snapshot:
python3 scripts/kp/build-web-data.py
```

## Publishing to `https://prajax.com/khayali-pulao/`

Built specifically for the `/publish` static GCS + Cloudflare workflow (`base: '/khayali-pulao/'`, managed `<!-- publish:ga:start -->` GA4 block `G-SKL9F72CRZ`, AdSense `ca-pub-9338664150963158` in desktop sidebar footer only, zero symlinks):

```bash
cd web && npm run build
# Then publish web/dist to /khayali-pulao with GA G-SKL9F72CRZ
```

## Web Search and Current Affairs

Web search is on by default (`/web off` stops it). A question about what an event means for the market — a trade deal, the Budget, a scheme, a rate decision — gets an impact brief: the sectors and listed companies the coverage names, the line that names each, and the matching moves from the data on the device. How it works and its rules are in `../HANDOFF_CLAUDE.md`; every free source checked for browser access is in `DATA_SOURCES.md`.
