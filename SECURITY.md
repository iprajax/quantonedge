# Security

The QuantOnEdge Android app handles your portfolio and runs an AI on your phone, so its safety properties matter more than usual. These are the guarantees the code is built around, each enforced by a test — please report anything that breaks them.

## Design guarantees

1. **No server, no upload.** The app has no server behind it. Permissions: `INTERNET`; `RECORD_AUDIO` for live voice (asked only when you tap 🎤); `POST_NOTIFICATIONS` for price alerts (asked when you set the first one). There is **no Accessibility service** and the app never reads other apps. It only ever fetches — it never sends your holdings, amounts, questions, chat or memory anywhere. Each use is switched on by you. These are every host the app can reach (`DocsInSyncTest` fails if the code can reach one this table doesn't name):

   | Host | Why | When |
   |---|---|---|
   | `huggingface.co` | The on-device AI model (pinned file + SHA-256; a mismatching file is deleted, never loaded) | When you download it |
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
   | `query1.finance.yahoo.com` | Index, FX, commodity and stock prices — a symbol you typed, never your holdings | Only with Web on |
   | `html.duckduckgo.com` | Web search — topic words only; amounts, quantities and IDs are stripped first | Only with Web on |
   | `www.moneycontrol.com` | The results calendar | Only with Web on |
   | `www.investorgain.com` | IPO grey-market premium | Only with Web on |
   | `news.google.com` | Indian market news RSS — a sanitised topic only, no cookies | Only with Web on |
   | `economictimes.indiatimes.com`, `www.livemint.com`, `www.business-standard.com`, `www.thehindubusinessline.com`, `www.cnbctv18.com` | Public market-news RSS feeds (`/news`, `/pulse`) — only the feed address is requested | Only with Web on |
   | `mcp.kite.trade` | Zerodha's Kite MCP, read-only | Only after Connect Kite |

   `OnDeviceOnlyTest` fails the build if another permission is added, if backup is re-enabled, if networking code appears outside `KiteMcpClient.kt` and `WebClient.kt` (plus Android's DownloadManager in `ModelManager.kt` and `FilePack.kt`), or if any URL is hard-coded instead of built from a named host. Terminal commands can only read hosts on `Hosts.ALLOWED`; a request to any other host is refused before it is made. CI checks the built APK requests only `INTERNET`, `RECORD_AUDIO` and `POST_NOTIFICATIONS`.
2. **Your holdings never leave the phone.** Holdings and the watch list are matched on the phone and never put into a request — not a search, not a price lookup. `NoHoldingInRequestsTest` runs every command against a fake that records every request, with unusual held and watched names, and fails if one appears.
3. **Charts are offline.** The D3 charts render in a WebView that loads only the app's own `assets/viz` files; network loads are blocked and every other request is refused. Tests fail if `viz.html` or any renderer contains a URL, `fetch`, `XMLHttpRequest`, `import(` or `WebSocket`.
4. **Voice stays on the phone.** The microphone permission is asked only when you tap 🎤. Speech is recognised by Android's on-device recognizer only (`createOnDeviceSpeechRecognizer`); the cloud-capable recognizer and the recognition intent are never used, there is no fallback, and network errors are not retried another way. Answers are spoken with an offline voice only. `OnDeviceOnlyTest.voiceNeverLeavesThePhone` enforces this. The only background work is the price-alert job (JobScheduler), which exists only while you have alerts and only fetches NSE's public daily file.
5. **No analytics, no audit trail.** No analytics, crash reporting, ads or third-party SDKs; no account or login. Nothing is logged anywhere but the phone.
6. **Kite MCP is read-only by construction.** `KiteData.READ_ONLY` is the only list of tools the client will send; `place_order`, `modify_order`, `cancel_order` and all GTT writes are rejected before any request (`KiteDataTest`).
7. **AI tools are sandboxed.** The on-device model can only call the app's own tools — calculators, read-only Kite reads, opt-in web lookups and the app's commands. There is no tool that can buy, sell or place orders — a test asserts it. Figures the model writes that aren't in a tool result are removed, and suggested commands that don't exist are dropped.
8. **What is stored, and where.** Settings, chats, memory notes, your NSE history, corporate-action records and the knowledge bank live in private app storage, excluded from cloud backup and device transfer. Delete any of it in ⋮ → Models & data, Memory → Erase, or by deleting a chat.
9. **Every reply explains itself.** Each reply's *How this was made* panel shows its data sources, method and a privacy line saying what, if anything, was sent.
10. **Release builds** are signed (keys come from the environment, never the repo), minified and strip debug logging.

## Reporting a vulnerability

Please **don't** open a public issue for security problems. Use GitHub's private vulnerability reporting
(*Security → Report a vulnerability*) on this repository. Include steps to reproduce, but **never include screenshots or logs containing your holdings, balances or account details**.

## Supported versions

Only the latest release receives fixes.
