# Privacy policy

**Short version: your portfolio, your questions and your voice never leave your phone.** The internet is used only for things you switch on yourself: the AI model download (Hugging Face), market history from NSE's public archive and the strategy knowledge bank from the project site (when you ask for them), a read-only Kite connection (Zerodha's MCP), and web lookups (exchange, regulator and open-data feeds, DuckDuckGo search, public prices) that send search words or a symbol you typed — never your holdings. The app has no Accessibility service and never reads other apps.

This policy covers the QuantOnEdge Android app (earlier named Khayali Pulao). It runs on your Android device ("on the edge"). The app has no server behind it: the developer receives nothing.

## What the app can access

| Access | Why | Limits |
|---|---|---|
| Internet: model download | To download the optional AI model **once** (Gemma 4 E2B, ~2.6 GB) from `huggingface.co` via Android's DownloadManager. | Nothing is uploaded. The file is checked against a pinned SHA-256 before use. |
| Internet: market history | When you ask (`/data`, or a command that needs it), to download NSE's public daily price and index-close files from `nsearchives.nseindia.com`, and the sector indices' member lists from NSE Indices (`www.niftyindices.com`), straight to the phone. | Nothing is uploaded; only the file for each day is requested. The data stays in a private database on the phone and is never redistributed. Delete it in Models & data. |
| Internet: knowledge bank | When you ask (`/screens`, or Models & data), to download a 289 KB file of community stock-screen rules from the project site (`iprajax.github.io`) via Android's DownloadManager. | Nothing is uploaded. The file is checked against a pinned SHA-256 before use. |
| Internet: web lookups (optional, off by default) | Only after you tap **Allow web access** in the chat: search `html.duckduckgo.com` for news, results and dates; read prices from `query1.finance.yahoo.com`; read the public market-news RSS feeds of Economic Times, Mint, Business Standard, BusinessLine and CNBC-TV18; read SEBI's What's New list (`www.sebi.gov.in`), NSE's and BSE's public market pages and filings, AMFI's NAV file, mfapi.in and World Bank open data, and Google News RSS. The full host list is in [SECURITY.md](SECURITY.md). | Only the company name, a symbol you typed, or your search words are sent — never what you hold or watch (a test runs every command to check). Rupee amounts, quantities, e-mail addresses and long digit runs are removed from every query in code, so holdings are never sent. No cookies; a generic user agent with no device model; the search view may load the results page and nothing else. These services see your IP address and the search words, as with any web search. Links open in your browser only when you tap them. Switch it off in Settings → AI chat. |
| Kite connection (optional) | Only if you tap **Connect Kite**: reads your holdings, positions, margins and orders via Zerodha's official Kite MCP (`mcp.kite.trade`) so the chat can use real numbers. | You log in on Zerodha's page; the app never sees your password. Read-only: every order/GTT tool is blocked in code. Your profile's email, phone and PAN are never passed to the model. Session expires daily; Disconnect clears it. |
| Microphone (optional, asked when you first tap 🎤) | Live voice: you speak, see your words as live captions, and hear the answer. | Your speech is turned into text by Android's **on-device** recognizer (`SpeechRecognizer.createOnDeviceSpeechRecognizer`, provided by Android System Intelligence in Private Compute Core). The app never receives or stores your audio and never uses a cloud recognizer; if on-device recognition isn't available, voice stays off. Answers are read aloud with an offline voice only. Turn the permission off any time in Settings → Apps → Khayali Pulao. |
| Notifications and a background job (optional, for price alerts) | Only if you set a price alert (`/alert`): Android asks once for notifications, and a scheduled job checks your alerts every few hours — fetching the evening's NSE file if it's new — then notifies you. | Your alerts are stored on the phone and checked there; the job only downloads NSE's public file. Remove alerts with `/alert clear` and the job stops. |
| AI chat | Answers your questions on-device with the app's own calculators. | Runs entirely on the phone (LiteRT-LM). Questions, answers and Kite's numbers are never sent to any AI service. |

## What the app stores

- Your own settings (FD rate, inflation, ladder steps, tone, your custom dream unit…).
- The holding periods **you type in**, keyed by the stock's name, so "vs FD" and LTCG/STCG work.
- Your **chats** (your questions, the answers and their cards — which can include your holdings if Kite is connected), so they are still there when you come back. Delete any chat from the side drawer (long-press → Delete).
- Your market history and NSE's corporate-action records (splits, bonuses, rights, dividends, demergers) used to adjust it.
- The chat's **memory notes**: short notes about your goals and preferences, and lessons from its own mistakes. Secrets, ID numbers and buy/sell instructions are refused. Read, delete or erase them under **Memory**, or switch memory off.
- If you connect Kite: the login token and your tickers (for @mentions). **Disconnect** deletes them.

All of the above lives in the app's private storage on your phone and is **excluded from Android cloud backup and phone-to-phone transfer** (`allowBackup="false"` + data-extraction rules).

## What the app does not do

No login, no account, no analytics, no crash reporting, no ads, no trackers, no Accessibility service. The only third-party code is Google's on-device runtime (LiteRT-LM), sherpa-onnx (offline voice), D3.js (bundled, offline charts), Gson and Kotlin coroutines; none of them send data.

## Deleting your data

Uninstall the app, or Android Settings → Apps → QuantOnEdge → Storage → Clear data.

## Contact

Open an issue on this repository.
