# Privacy policy

QuantOnEdge is two separate apps: a [browser app](#the-browser-app) at prajax.com/quantonedge and an [Android app](#the-android-app). Neither has an account, and neither has a server that receives questions, chats or holdings. They differ in one thing that matters here: the web page loads Google Analytics and Google ads, and the Android app has no analytics and no ads.

## The browser app

**In short:** questions, answers, chats, notes and the watchlist stay in the browser. Web search, which is on until it is switched off, sends cleaned search words to public services. The page loads Google Analytics and Google ads; the app gives them no question, stock or amount. The site never asks for a portfolio.

### What stays in the browser

| What | Where |
|---|---|
| Chats, the watchlist, price alerts, notes, pinned answers, the profile (such as name, age, goals, risk, monthly saving and spending), learned chat rules, recent AI answers, settings | The browser's local storage, under names that start with `kp_web_v1_` |
| Market data files | The browser's cache storage |
| A downloaded AI model | The browser's private file storage or its cache storage |

None of it is sent to QuantOnEdge: there is no server to send it to. Clearing the site's data in the browser's settings deletes all of it. A shared computer shares it, like any browser history.

### What the page contacts

| Service | When | What it gets |
|---|---|---|
| `prajax.com` | On every visit | Ordinary requests for the page and its data files |
| Google Analytics (`www.googletagmanager.com`) | On every visit | The page view and counts of use, such as the name of the command that ran, whether an AI model is loaded, and the screen size class. The app never includes the question, the stock, an amount, a note or a chat (`web/src/core/telemetry.ts`). Google also sees the address, browser and cookies, as on any site that uses it |
| Google AdSense (`pagead2.googlesyndication.com`) | On every visit | What any page with Google ads gives: address, browser and cookies. The app passes it nothing |
| `huggingface.co` | When a visitor downloads an AI model | The file request |
| `cdn.jsdelivr.net`, with `esm.sh` and `unpkg.com` in reserve | When an AI model is loaded | The request for the program that runs the model |
| `api.duckduckgo.com`, `en.wikipedia.org` | On a web search | The cleaned search words |
| `api.rss2json.com`, which reads Google News and Bing News | On a web search | The cleaned search words |
| The same reader, for Economic Times, Mint, NDTV Profit and BSE notices | About every 15 minutes while the terminal is open | The address of the public feed, no words |
| CNBC TV18, News18 and Firstpost feeds | While the terminal is open, and on a web search | The request for the whole feed, no words |
| `open.er-api.com`, `api.mfapi.in` | About every 15 minutes while the terminal is open | The request for exchange rates and three index funds |
| `api.mfapi.in` | When a card is about a mutual fund | The number of that fund |
| `api.worldbank.org` | When the site's own file lacks India's growth or inflation | The request for that series |
| `raw.githubusercontent.com`, `cdn.jsdelivr.net` | When the site's copy of the prices is behind the last trading day | The request for the same public files |

`/web off` stops every row from DuckDuckGo down; only a search typed as `/web` with a topic still runs. The prices, charts and calculators go on working.

### Web search

Before a search leaves the browser, rupee amounts, phone numbers, e-mail addresses, PAN and long numbers are taken out of it. The profile, the watchlist and the chat are never part of it. Each answer from the web lists the services it asked and the words they got. The landing page has a box that shows what is left of any sentence.

### Microphone

The microphone is used only after a tap on its button, and the browser asks for permission first. Speech is turned into text by the browser's own speech recognition. Some browsers, Chrome among them, do that on their maker's servers; what happens to the audio there is set out in that maker's privacy policy. QuantOnEdge receives only the text, in the browser. This differs from the Android app, which uses on-device recognition only.

### What the site never asks for

A name, an e-mail address, a login, a broker connection, a portfolio or a file of holdings. The profile's name field is optional and stays in the browser.

## The Android app

**In short: the portfolio, the questions and the voice never leave the phone.** The internet is used only for things the user switches on: the AI model download (Hugging Face), market history from NSE's public archive and the strategy knowledge bank from the project site (on request), a read-only Kite connection (Zerodha's MCP), and web lookups (exchange, regulator and open-data feeds, DuckDuckGo search, public prices) that send search words or a typed symbol, never holdings. The app has no Accessibility service and never reads other apps.

The app has no server behind it: the developer receives nothing.

### What the app can access

| Access | Why | Limits |
|---|---|---|
| Internet: model download | To download the optional AI model **once** (Gemma 4 E2B, ~2.6 GB) from `huggingface.co` via Android's DownloadManager. | Nothing is uploaded. The file is checked against a pinned SHA-256 before use. |
| Internet: market history | On request (`/data`, or a command that needs it), to download NSE's public daily price and index-close files from `nsearchives.nseindia.com`, and the sector indices' member lists from NSE Indices (`www.niftyindices.com`), straight to the phone. | Nothing is uploaded; only the file for each day is requested. The data stays in a private database on the phone and is never redistributed. Models & data deletes it. |
| Internet: knowledge bank | On request (`/screens`, or Models & data), to download a 289 KB file of community stock-screen rules from the project site (`iprajax.github.io`) via Android's DownloadManager. | Nothing is uploaded. The file is checked against a pinned SHA-256 before use. |
| Internet: web lookups (optional, off by default) | Only after a tap on **Allow web access** in the chat: search `html.duckduckgo.com` for news, results and dates; read prices from `query1.finance.yahoo.com`; read the public market-news RSS feeds of Economic Times, Mint, Business Standard, BusinessLine and CNBC-TV18; read SEBI's What's New list (`www.sebi.gov.in`), NSE's and BSE's public market pages and filings, AMFI's NAV file, mfapi.in and World Bank open data, and Google News RSS. The full host list is in [SECURITY.md](SECURITY.md). | Only the company name, a typed symbol, or the search words are sent, never what the user holds or watches (a test runs every command to check). Rupee amounts, quantities, e-mail addresses and long digit runs are removed from every query in code, so holdings are never sent. No cookies; a generic user agent with no device model; the search view may load the results page and nothing else. These services see the phone's IP address and the search words, as with any web search. Links open in the browser only when tapped. Settings → AI chat switches web access off. |
| Kite connection (optional) | Only after a tap on **Connect Kite**: reads holdings, positions, margins and orders via Zerodha's official Kite MCP (`mcp.kite.trade`) so the chat can use real numbers. | The login is on Zerodha's page; the app never sees the password. Read-only: every order/GTT tool is blocked in code. The Kite profile's email, phone and PAN are never passed to the model. Session expires daily; Disconnect clears it. |
| Microphone (optional, asked on the first tap on 🎤) | Live voice: spoken words appear as live captions, and the answer is read aloud. | Speech is turned into text by Android's **on-device** recognizer (`SpeechRecognizer.createOnDeviceSpeechRecognizer`, provided by Android System Intelligence in Private Compute Core). The app never receives or stores the audio and never uses a cloud recognizer; if on-device recognition is not available, voice stays off. Answers are read aloud with an offline voice only. Settings → Apps → QuantOnEdge turns the permission off. |
| Notifications and a background job (optional, for price alerts) | Only once a price alert is set (`/alert`): Android asks once for notifications, and a scheduled job checks the alerts every few hours, fetching the evening's NSE file if it is new, then sends a notification. | Alerts are stored on the phone and checked there; the job only downloads NSE's public file. `/alert clear` removes the alerts and stops the job. |
| AI chat | Answers questions on-device with the app's own calculators. | Runs entirely on the phone (LiteRT-LM). Questions, answers and Kite's numbers are never sent to any AI service. |

### What the app stores

- Settings (FD rate, inflation, ladder steps, tone, a custom dream unit…).
- The holding periods **the user types in**, keyed by the stock's name, so "vs FD" and LTCG/STCG work.
- **Chats** (questions, answers and their cards, which can include holdings if Kite is connected), so they are still there on the next visit. The side drawer deletes any chat (long-press → Delete).
- The market history and NSE's corporate-action records (splits, bonuses, rights, dividends, demergers) used to adjust it.
- The chat's **memory notes**: short notes about goals and preferences, and lessons from the chat's own mistakes. Secrets, ID numbers and buy/sell instructions are refused. **Memory** shows, deletes or erases them, and switches memory off.
- With Kite connected: the login token and the tickers (for @mentions). **Disconnect** deletes them.

All of the above lives in the app's private storage on the phone and is **excluded from Android cloud backup and phone-to-phone transfer** (`allowBackup="false"` + data-extraction rules).

### What the app does not do

No login, no account, no analytics, no crash reporting, no ads, no trackers, no Accessibility service. The only third-party code is Google's on-device runtime (LiteRT-LM), sherpa-onnx (offline voice), D3.js (bundled, offline charts), Gson and Kotlin coroutines; none of them send data.

### Deleting the data

Uninstalling the app deletes everything, and so does Android Settings → Apps → QuantOnEdge → Storage → Clear data.

## Contact

Questions about privacy go into an [issue on this repository](https://github.com/iprajax/quantonedge/issues).
