# Architecture

The repository holds two apps that share their chart engines and nothing else at run time: the [Android app](#the-android-app) and the [browser app](#the-browser-app). Neither has a server.

## The Android app

QuantOnEdge for Android (package `com.quantonedge.app`) runs entirely on the phone. The UI is built from plain
Android Views in code (no XML layouts, no Compose); the only web content is the offline D3 chart page.

```
                ┌──────────────────────────── MainActivity (chat, drawer, pills) ───────────────────────────┐
 question ───►  │  ChatView ─► ChatFlow ─► Planner / router ─► Terminal.find(id) ─► Feature.run(arg, Fetch) │
 (text/voice)   │                │                                        │                 │              │
                │                ▼                                        ▼                 ▼              │
                │          AiEngine (Gemma 4 E2B,            ResultCards / NativeBlocks   WebClient ─► network│
                │          LiteRT-LM, on-device)               VizView (offline D3)       (allow-listed)    │
                │                │                                        ▲                                 │
                │                └── NumberGuard: figures not in a tool result are removed                  │
                └────────────────────────────────────────────────────────────────────────────────────────────┘
                     MarketPack / MarketStore: the phone's own NSE history (SQLite + a packed panel file)
```

### Layers

| Layer | Where | What it does |
|---|---|---|
| Screens | `MainActivity.kt`, `ai/ChatView.kt`, `ai/ChatDrawer.kt`, `ai/PageStack.kt`, `ai/Sheet.kt` | The chat, side drawer, input bar, sheets, and the browser-like Back / Forward pills over every answer |
| Conversation | `ai/ChatFlow.kt`, `ai/ChatSession.kt`, `ai/Planner.kt`, `ai/FollowUps.kt`, `ai/ConversationContext.kt` | Routes a question to one command or a 3–5 step plan, keeps context between turns, suggests next steps |
| Model | `ai/AiEngine.kt`, `ai/ModelManager.kt`, `ai/ModelSpec.kt`, `ai/NumberGuard.kt` | Gemma 4 E2B through LiteRT-LM; the model writes text only around tool results, and any figure that is not in one is dropped |
| Terminal | `ai/term/Term.kt`, `ai/term/Terminal.kt`, `ai/term/*.kt`, `ai/term/packs/*` | Every slash command is a `Feature`: `run(arg, Fetch)` returns one card JSON. `Terminal.FEATURES` = the core desk + every data pack |
| Data packs | `ai/term/packs/*Pack.kt`, `PackRegistry.kt` (generated) | One topic's commands per pack (earnings, ownership, options, corporate actions…), each declaring the visuals it draws |
| Visual catalogue | `ai/term/ArtifactCatalog.kt`, `ai/term/CoreVisuals.kt` | Built only from what features declare in `visuals`: 26 families, each visual with when to use it and the decision it helps |
| Cards | `ai/ResultCards.kt`, `ai/NativeBlocks.kt`, `ai/VizView.kt` | Draws a card: native blocks (table, verdict, kpis, movers, gauge…) and D3 charts |
| Charts | `assets/viz/viz.html`, `assets/viz/r_*.js`, `assets/viz/d3.min.js` | One offline page; each `r_<type>.js` plug-in defines `R.<type>`; the page loads only the plug-in a card asks for |
| Market history | `ai/data/Bhavcopy.kt`, `MarketPack.kt`, `MarketStore.kt`, `PanelFile.kt`, `Refresher.kt`, `SplitAdjust.kt` | NSE's daily files fetched by the phone, stored in SQLite, packed into a day × stock panel, adjusted for corporate actions |
| Networking | `ai/WebClient.kt`, `ai/KiteMcpClient.kt` | The only two files that open connections. `WebClient` implements `Fetch` and refuses any host not on `Hosts.ALLOWED` |
| Voice | `ai/LiveVoice.kt`, `ai/VoiceFlow.kt`, `ai/Speaker.kt`, `ai/NeuralVoice.kt` | On-device speech recognition only; offline speech out (system TTS or Kokoro via sherpa-onnx) |
| What-If calculator | `DreamSheet.kt`, `Dreams.kt`, `Projection.kt`, `Stock.kt`, `DemoActivity.kt` | Pure maths for moves, FD comparisons, tax, goals; shown on a fictional portfolio |

### A command, end to end

1. **Route.** `/epstrend SBIN` (or "how have State Bank's earnings grown?") reaches `Terminal.find("epstrend")`, or a
   trigger regex in `Terminal.match`, or the planner, or the model's tool call — all end at the same `Feature`.
2. **Fetch.** `Feature.run(arg, f: Fetch)` reads only through `Fetch`: `f.nse(path)`, `f.get("https://$HOST/…")`,
   `f.panel` (the phone's own history), `f.holdings` (from Kite, read-only). `Fetch.get` refuses a host not on
   `Hosts.ALLOWED` before a request is made. Holdings and the watch list are used to *filter and label* results on the
   phone; they are never put into a request.
3. **Build the card.** The feature returns JSON built with `Card`: a kicker, headline, rows, native blocks and
   `Card.viz(type, data)` for D3 charts, a method line for *How this was made*, and pills (next steps).
4. **See also.** `Terminal.withSeeAlso` adds sibling views' pills (`SAME_SUBJECT`, `SAME_MARKET`), so overlapping
   commands point at each other.
5. **Draw.** `ResultCards` lays out the card; each `viz` block becomes a lazily created `VizView` that loads
   `viz.html` from assets with network loads blocked, then the `r_<type>.js` plug-in renders it, theme-aware.

### Market history and corporate actions

- `Bhavcopy` fetches NSE's daily equity file for each trading day; `MarketStore` keeps it in SQLite
  (`bars(d, s, adj, ret, val, vol)`); `PanelFile` packs it into a dense day × stock matrix for fast screening.
- `Refresher` keeps it current while the chat is open: the evening's file after 7 pm IST, gap-fills on Saturdays,
  universe monthly, tidy quarterly, window roll yearly.
- `SplitAdjust` reads NSE's corporate-action records (equities and SME) and rescales history before each ex-date:
  splits and bonuses by their ratio, rights by the theoretical ex-rights price, dividends by `prev/(prev − dividend)`,
  demergers by the exchange's own previous-close ÷ open on the ex-date. Rights entitlements (`-RE`) are not shares and
  are left out. Only drops of more than 15% on the action's day (or within a week, when NSE's date is late) are
  adjusted, so a record cannot distort a normal day.

### Privacy boundaries (enforced by tests)

| Rule | Test |
|---|---|
| Only `INTERNET`, `RECORD_AUDIO`, `POST_NOTIFICATIONS`; no backup | `OnDeviceOnlyTest` + the CI permission check |
| Networking only in `WebClient.kt` and `KiteMcpClient.kt`; URLs built from named hosts | `OnDeviceOnlyTest` |
| Terminal reads only `Hosts.ALLOWED` | `TerminalTest`, `Fetch` itself |
| Holdings and the watch list never reach a request | `NoHoldingInRequestsTest` (runs every feature against a recording fake) |
| Charts are offline: no URL, `fetch`, `XMLHttpRequest`, `import(` or `WebSocket` in `viz.html` / `r_*.js` | `TerminalTest` |
| Kite is read-only: order and GTT tools are refused | `KiteDataTest` |
| Only the app itself can launch a command, chat or the microphone | `LaunchRequestsTest` |
| Every host is documented | `DocsInSyncTest` (SECURITY.md) |

### Testing

- **Every visual against real data.** Each pack's test runs its features on responses recorded from the real source
  (`scripts/kp/fixture.sh`, saved under `app/src/test/resources/packs/<unit>/`) and `PackTesting.assertVisuals`
  fails unless each declared visual is in the card with data in it.
- **On the phone.** A debug build runs the whole catalogue live with
  `adb shell am start -n com.quantonedge.app/.MainActivity --es audit all` and writes `files/artifact_audit.json`.
- **Charts by eye.** `scripts/kp/viz-shot.py` draws every chart in a set of cards in headless Chrome at the phone's width.
- **Docs.** The README's command list is generated from the code (`DocsInSyncTest`).

### Generated files

| File | Generator | Checked by |
|---|---|---|
| `ai/term/packs/PackRegistry.kt` | `scripts/kp/gen-registry.py .` | CI (`git diff --exit-code`) |
| The plug-in manifest in `assets/viz/viz.html` | `scripts/kp/gen-viz.py .` | CI |
| README command list and counts, and the command list of `docs/index.html` | `KP_UPDATE_DOCS=1 ./gradlew testDebugUnitTest --tests '*DocsInSyncTest*'` | `DocsInSyncTest` |

## The browser app

The browser app (`web/`, React, TypeScript, Vite) is a page of static files. The files under `web/public/data/` are its database: a scheduled job rebuilds them, and the browser downloads and keeps them.

```
 build-web-data.py ─► web/public/data/*.json ─► static host ─► dataCache.ts (Cache API) ─► RunContext
 (GitHub job)                                                                                 │
                                                                                              ▼
 command or question ─► App.tsx ─► planner.ts ─► terminalEngine.ts ─► desks/index.ts ─► one desk ─► card
                          │                                                                   │
                          ├─► webSearch.ts (cleaned words, public services)                   ▼
                          └─► litertEngine.ts (optional model in the tab)       charts: public/viz, in a frame
```

### Loading

1. `landing_core.json` (about 40 KB) is read fresh on every visit and fills the first screen: a few prices, the counts of the library, the day of the prices, the time of the data build and the trading holidays.
2. The full files load when a visitor opens the chat or the gallery, or scrolls to a part that needs them. `data_version.json` says whether the copy kept in the browser is still the newest one.
3. The command engine and the anomaly detectors are separate chunks (`term/engineLoader.ts`). A test fails when the first screen imports them.

`core/marketRefresher.ts` knows trading days and holidays. `core/dataTime.ts` uses it to write the line with the day of the prices and the time of the build, and to mark prices that are older than the last trading day.

### A command, end to end

1. **Route.** `App.tsx` handles the few commands that act on the page itself (`/web`, `/mode`, `/clear`). The router in `term/terminalEngine.ts` resolves other names and aliases; a plain question reaches the same point through the phrase rules, or through `term/planner.ts` when it has several parts.
2. **Name the stock.** `withStockCodes` turns names into codes and asks when a name fits several stocks; `loadNamedStocks` fetches the history files of the stocks that are named.
3. **Check what is held.** `cannotAnswer` stops a command that needs data the site does not have and returns a card that says so (`term/notOnWeb.ts`).
4. **Build the card.** `deskCard` in `term/desks/index.ts` asks each desk in turn; the first that knows the command returns the card.
5. **Finish it.** The engine adds recorded charts with their date, notes about the price history (a split, a renamed stock), related commands, and the source and date line.
6. **Draw.** Text and tables are React components. Charts are the D3 plug-ins of the Android app, drawn in a frame from `public/viz/`.

| Desk (`web/src/term/desks/`) | Commands about |
|---|---|
| `askDesk.ts` | Plain questions: is the market open, the next holiday, why did it move, which company is meant |
| `answers.ts` | Questions with one fixed answer: what the website keeps, and market facts that do not change daily |
| `market*.ts` | Movers, breadth, mood, delivery, screens over the whole market |
| `sector*.ts` and `term/ipoDesk.ts` | Indices, sectors, their members, rotation, IPOs |
| `events*.ts` | News, filings, the regulator, deals, FII and DII totals, ex-dates and results dates |
| `stock*.ts` and `barMath.ts` | Price, returns, risk, trend, candles and delivery of one stock or index; the sums on daily opens, highs and lows |
| `company*.ts` | Who a company is, its results by quarter, market value, dividends and valuation, its peers and comparisons, its filings |
| `funds*.ts` | Options and futures, mutual funds, exchange-traded funds, gold, the rupee, yearly economic figures |
| `tools*.ts` | Calculators, tax, the watchlist, help, the playbook |
| `anomaly*.ts` | The detectors, strategies and the chat's rules |

### Rules the tests keep

| Rule | Test (`web/src/`) |
|---|---|
| Every command the site offers answers on the data files in the repository | `core/audit1000.test.ts` |
| The counts on the landing page are those of the library, and its claims match the code | `core/qa-landing.test.ts` |
| The counts in the documents are those of the library | `core/docs.test.ts` |
| The first screen does not load the engines | `term/engineLoader.test.ts` |
| Times shown are those of the data, never of the visitor's clock | `core/qa-landing.test.ts` |

`.github/workflows/ci.yml` runs them on every push and pull request.
