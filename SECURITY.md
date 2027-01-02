# Security

QuantOnEdge is two separate apps. The [Android app](#the-android-app) can read a portfolio and runs an AI on the phone; the [browser app](#the-browser-app) asks for no portfolio and runs in a web page. These are the guarantees their code is built around. A report of anything that breaks them is welcome.

## The Android app

Each guarantee is enforced by a test.

1. **No server, no upload.** The app has no server behind it. Permissions: `INTERNET`; `RECORD_AUDIO` for live voice (asked only on a tap on 🎤); `POST_NOTIFICATIONS` for price alerts (asked when the first one is set). There is **no Accessibility service** and the app never reads other apps. It only ever fetches; it never sends holdings, amounts, questions, chat or memory anywhere. Each use is switched on by the user. These are every host the app can reach (`DocsInSyncTest` fails if the code can reach one this table does not name):

   | Host | Why | When |
   |---|---|---|
   | `huggingface.co` | The on-device AI model (pinned file + SHA-256; a mismatching file is deleted, never loaded) | When the user downloads it |
   | `iprajax.github.io` | The strategy knowledge bank (pinned SHA-256) | `/screens` or Models & data |
   | `nsearchives.nseindia.com` | NSE's daily price, index-close, delivery, deals and F&O files, fetched by the phone itself | `/data`, or the refresh schedule once installed |
   | `nsearchives.nseindia.in` | NSE's archive of company filings (results XBRL) | Results and earnings cards |
   | `www.nseindia.in` | NSE's public market pages: quotes, option chains, corporate actions, filings | Only with Web on |
   | `www.niftyindices.com` | NSE Indices' published member lists of the sector indices | With the market history, refreshed monthly |
   | `www.bseindia.com` | BSE's public notices | Only with Web on |
   | `www.sebi.gov.in` | SEBI's What's New list (`/sebi`) | Only with Web on |
   | `portal.amfiindia.com` | AMFI's daily mutual fund NAV file | Only with Web on |
   | `api.mfapi.in` | Mutual fund NAV history (open data, no key) | Only with Web on |
   | `api.worldbank.org` | India inflation and GDP (open data, no key) | Only with Web on |
   | `query1.finance.yahoo.com` | Index, FX, commodity and stock prices: a typed symbol, never holdings | Only with Web on |
   | `html.duckduckgo.com` | Web search: topic words only; amounts, quantities and IDs are stripped first | Only with Web on |
   | `www.moneycontrol.com` | The results calendar | Only with Web on |
   | `www.investorgain.com` | IPO grey-market premium | Only with Web on |
   | `news.google.com` | Indian market news RSS: a sanitised topic only, no cookies | Only with Web on |
   | `economictimes.indiatimes.com`, `www.livemint.com`, `www.business-standard.com`, `www.thehindubusinessline.com`, `www.cnbctv18.com` | Public market-news RSS feeds (`/news`, `/pulse`); only the feed address is requested | Only with Web on |
   | `mcp.kite.trade` | Zerodha's Kite MCP, read-only | Only after Connect Kite |

   `OnDeviceOnlyTest` fails the build if another permission is added, if backup is re-enabled, if networking code appears outside `KiteMcpClient.kt` and `WebClient.kt` (plus Android's DownloadManager in `ModelManager.kt` and `FilePack.kt`), or if any URL is hard-coded instead of built from a named host. Terminal commands can only read hosts on `Hosts.ALLOWED`; a request to any other host is refused before it is made. CI checks the built APK requests only `INTERNET`, `RECORD_AUDIO` and `POST_NOTIFICATIONS`.
2. **Holdings never leave the phone.** Holdings and the watch list are matched on the phone and never put into a request, be it a search or a price lookup. `NoHoldingInRequestsTest` runs every command against a fake that records every request, with unusual held and watched names, and fails if one appears.
3. **Charts are offline.** The D3 charts render in a WebView that loads only the app's own `assets/viz` files; network loads are blocked and every other request is refused. Tests fail if `viz.html` or any renderer contains a URL, `fetch`, `XMLHttpRequest`, `import(` or `WebSocket`.
4. **Voice stays on the phone.** The microphone permission is asked only on a tap on 🎤. Speech is recognised by Android's on-device recognizer only (`createOnDeviceSpeechRecognizer`); the cloud-capable recognizer and the recognition intent are never used, there is no fallback, and network errors are not retried another way. Answers are spoken with an offline voice only. `OnDeviceOnlyTest.voiceNeverLeavesThePhone` enforces this. The only background work is the price-alert job (JobScheduler), which exists only while there are alerts and only fetches NSE's public daily file.
5. **No analytics, no audit trail.** No analytics, crash reporting, ads or third-party SDKs; no account or login. Nothing is logged anywhere but the phone.
6. **Kite MCP is read-only by construction.** `KiteData.READ_ONLY` is the only list of tools the client will send; `place_order`, `modify_order`, `cancel_order` and all GTT writes are rejected before any request (`KiteDataTest`).
7. **AI tools are sandboxed.** The on-device model can only call the app's own tools — calculators, read-only Kite reads, opt-in web lookups and the app's commands. There is no tool that can buy, sell or place orders; a test asserts it. Figures the model writes that are not in a tool result are removed, and suggested commands that do not exist are dropped.
8. **What is stored, and where.** Settings, chats, memory notes, the NSE history, corporate-action records and the knowledge bank live in private app storage, excluded from cloud backup and device transfer. Any of it can be deleted in ⋮ → Models & data, with Memory → Erase, or by deleting a chat.
9. **Every reply explains itself.** Each reply's *How this was made* panel shows its data sources, method and a privacy line saying what, if anything, was sent.
10. **Release builds** are signed (keys come from the environment, never the repo), minified and strip debug logging.

## The browser app

1. **No backend and no account.** The page is static files on `prajax.com`. There is no login, no form that takes credentials, no broker connection and no server that could receive a chat.
2. **No portfolio.** The site asks for no holdings and takes no file.
3. **A short list of outside hosts.** [PRIVACY.md](PRIVACY.md#what-the-page-contacts) names every service the page contacts, when, and what it gets. `/web off` stops web search, live headlines, rates and fund lookups.
4. **Searches are cleaned first.** `sanitizeWebQuery` (`web/src/core/whatIfMath.ts`) takes rupee amounts, phone numbers, e-mail addresses, PAN and long numbers out of every query before it is sent. The profile, the watchlist and the chat are never part of one.
5. **Analytics carry no content.** The page loads Google Analytics and Google ads. `web/src/core/telemetry.ts` is the only place that sends an event; it drops fields that could hold a question, a stock or an amount, and strips amounts, numbers and addresses from the rest.
6. **The model cannot act.** The optional AI model runs in the tab and writes text around the cards. Figures it writes that are not in the data are removed (`web/src/core/numberGuard.ts`). Nothing on the site can place an order.
7. **Text from outside is text.** Cards show headlines, filings and search results as text and links; no component inserts them as HTML.
8. **No secret in the page or the repository.** The data build reads its data.gov.in key from a GitHub Actions secret and uploads with a short-lived Google login that can write only to the site's data folder. The timer's GitHub key is kept in Google Secret Manager and is limited to this repository's jobs ([web/DATA_SOURCES.md](web/DATA_SOURCES.md#when-the-files-are-rebuilt)).

## Reporting a vulnerability

Security problems do **not** belong in a public issue. GitHub's private vulnerability reporting
(*Security → Report a vulnerability*) on this repository reaches the maintainer. A report needs the steps to reproduce the problem, and **never screenshots or logs with holdings, balances or account details**.

## Supported versions

Fixes go into the latest version of each app: the site at prajax.com/quantonedge and the `main` branch for Android.
