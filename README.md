<p align="center">
  <img src="docs/media/quantonedge-icon.png" width="112" alt="QuantOnEdge icon: a rising price line inside a glass hexagon">
</p>

<h1 align="center">QuantOnEdge</h1>

<p align="center">
  <b>A private assistant for the Indian stock market. Its AI runs on the user's own device.</b><br>
  It takes a command or a plain question and answers with a card: real NSE and BSE data, the date it is from, the method behind it and the next steps to look at.<br>
  It runs in a browser or on Android, without an account and without a server that reads the questions.
</p>

<p align="center">
  <a href="https://github.com/iprajax/quantonedge/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/iprajax/quantonedge/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Runs in the browser" src="https://img.shields.io/badge/browser-WebGPU-4ADE9B">
  <img alt="Android 9+" src="https://img.shields.io/badge/Android-9%2B-3DDC84?logo=android&logoColor=white">
  <img alt="Server: none" src="https://img.shields.io/badge/server-none-5282EB">
  <img alt="AI: on-device" src="https://img.shields.io/badge/AI-on--device-67AD5B">
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-lightgrey"></a>
</p>

<p align="center">
  <a href="https://prajax.com/quantonedge/"><b>Open in the browser</b></a> ·
  <a href="https://github.com/iprajax/quantonedge/releases">Android releases</a> ·
  <a href="https://iprajax.github.io/quantonedge/">Project page</a> ·
  <a href="PRIVACY.md">Privacy</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="ARCHITECTURE.md">Architecture</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

## Two separate apps

| | **In the browser** | **On Android** |
|---|---|---|
| Where | [prajax.com/quantonedge](https://prajax.com/quantonedge/), nothing to install | An APK. [Releases](https://github.com/iprajax/quantonedge/releases) has none under this package name, so the app is [built from source](#build-from-source) |
| Commands | 405 commands; 775 charts and tables in its gallery | 429 commands; 1,012 visuals |
| Market data | Files the site publishes, rebuilt several times on a trading day | The phone's own copy of NSE's daily files, plus public feeds when Web is on |
| The AI | Optional. 11 models that run in the browser tab; the suggested one is Gemma 4 E2B on a desktop with WebGPU and 8 GB of memory | Optional. Gemma 4 E2B on the phone |
| Without the AI | Every command works | Commands work before the model arrives |
| Portfolio | Never asked for | Read-only through Kite, if the user connects it; never sent anywhere |
| What leaves the device | Cleaned search words while web search is on (`/web off` stops it), and ordinary requests for data files. The page loads Google Analytics and Google ads; the app gives them no question or stock | Only what the user switches on, never holdings or questions ([details](#nothing-leaves-the-phone)) |
| Source | [`web/`](web/) | [`app/`](app/) |

## The browser app

QuantOnEdge in the browser is a page of static files. There is no backend: prices, feeds and lists are JSON files, and every answer is worked out in the tab.

| Topic | Examples | What the card shows |
|---|---|---|
| Market | `/pulse`, `/breadth`, `/movers` | What rose and fell, how many stocks took part, the state of the market |
| One stock | `/quote SBIN`, `/ta SBIN`, `/returns SBIN`, `/why SBIN` | Price, trend, returns and risk from daily closes; how much of a move came from the market and the sector |
| Comparison | `/deepcompare RELIANCE HDFCBANK` | Return, risk and delivery side by side |
| Anomaly detectors | `/anomalies`, `/anomalies BSE` | 652 detectors: a standard set of 10 over the larger NSE stocks, or all of them on one stock |
| IPOs | `/ipo`, `/ipogains` | Demand by kind of bidder, the smallest application, rough allotment odds, and how recent listings stand |
| Derivatives | `/optionchain NIFTY`, `/maxpain`, `/partoi` | Open contracts by strike at the last close, and who holds them |
| Flows and filings | `/fiidii`, `/deals`, `/filings SBIN` | FII and DII totals, bulk and block deals, exchange filings |
| Funds and gold | `/help funds` | Fund values from AMFI, exchange-traded funds, gold bonds |
| Calculators | `/tax`, `/goal`, `/move` | Each figure that went in, and where it came from |
| Learning | `/learn`, `/screens` | 25 strategies explained, and hundreds of public stock screens to read |

Plain questions work too: "Which IPOs are open?" opens the IPO card, and a question with several parts becomes a short plan.

**Its data.** Daily closes of the NSE stocks and 169 NSE indices since December 2023, with each day's open, high, low, volume, number of trades and delivery share, and the latest close of more than 6,000 NSE and BSE listings. Quarterly results of about 2,400 companies as they filed them with NSE, dividends since December 2023, and NSE's daily lists: P/E, price bands, surveillance stages, margins, short sales and the limits on futures and options. Every card names its source and its date, and the first screen states the day of the prices and the time of the last data build. Sources are listed in [web/DATA_SOURCES.md](web/DATA_SOURCES.md).

**What it does not have.** Shareholding, insider trades by company, earnings-call transcripts and prices of single minutes or hours. Results cover the quarters to June and September 2026 for nearly all companies and earlier ones for some, so a comparison with a year ago is not possible for every company yet. A command that lacks something says so.

**Refresh.** A timer starts the data job four times around each trading day: 7:15 pm, 9:15 pm, 12:15 am and 10:15 am IST ([how it works](web/DATA_SOURCES.md#when-the-files-are-rebuilt)).

[web/README.md](web/README.md) has the details: models, privacy, data files, development and publishing.

## The Android app

Everything from here to [Build from source](#build-from-source) describes the Android app. The stock in its command list is only the example the app's own help uses.

<table>
  <tr>
    <td><img src="docs/screens/chat-plan.png" width="200" alt="A plan for the day running step by step"></td>
    <td><img src="docs/screens/chat-next-steps.png" width="200" alt="Next steps that can be tapped"></td>
    <td><img src="docs/screens/chat-ticker-menu.png" width="200" alt="A ticker's menu"></td>
    <td><img src="docs/screens/chat-setup.png" width="200" alt="One-tap setup with live status"></td>
  </tr>
  <tr>
    <td align="center"><sub>A plan for the day</sub></td><td align="center"><sub>Next steps to tap</sub></td>
    <td align="center"><sub>Every stock is a wheel</sub></td><td align="center"><sub>Setup in one tap</sub></td>
  </tr>
</table>
<p align="center"><sub>Rendered from the project page's replay of the chat, with fictional stocks and data.</sub></p>

The AI, the data and every calculation stay on the phone. There is no QuantOnEdge server, so there is nothing to sign up for and nowhere for the data to go. A question such as "what should I do today?" becomes a plan: the app runs each step, shows its working, and ends with what to look at next. It shows what the data and each rule say, and never tells anyone to buy or sell.

### Nothing leaves the phone

- **Voice stays on the phone.** Live voice uses Android's on-device speech recognizer only; the app never receives or keeps the audio, and there is no cloud fallback. The microphone is asked for when 🎤 is first tapped.
- **The AI runs on the phone.** Gemma 4 E2B (Google LiteRT-LM) is downloaded once and checked by SHA-256. Questions and answers are never sent to a cloud AI.
- **Personal data stays on the phone.** Kite holdings and the watch list are matched on the phone and never put into any request, not even a price lookup; a test runs every command against a recording fake to prove it. NSE history, analysis, backtests, chat and memory live in private app storage, excluded from cloud backup and phone-to-phone transfer.
- **No analytics, no audit trail.** No analytics, crash reporting, ads or third-party SDKs, no account and no login. The app keeps no logs anywhere but the phone, and everything can be wiped (⋮ → Models & data, Memory → Erase, New chat).
- **It reads, never trades.** The Kite connection is read-only; order tools are blocked in code and tests.

**The app uses the internet only for these, each switched on by the user:**

| When | Goes to | What is sent |
|---|---|---|
| AI model download, once | Hugging Face | The file request |
| Market history, on request | NSE's public archive | A request for each day's file |
| Knowledge bank, on request | This project's website | The file request |
| Connect Kite (optional) | Zerodha's official [Kite MCP](https://github.com/zerodha/kite-mcp-server) | Read-only calls; the login is on Zerodha's own page |
| Web lookups (opt-in) | DuckDuckGo, the public quote feed, NSE, BSE, Moneycontrol, InvestorGain, World Bank, mfapi.in | Topic words or a typed symbol. Amounts, quantities and IDs are stripped first; holdings are never sent |
| News, filings and SEBI (with Web on) | Economic Times, Mint, Business Standard, BusinessLine, CNBC-TV18, Google News RSS, SEBI, AMFI | A request for each public feed, with nothing about the user |

The full list of hosts, each tied to the code that names it, is in [SECURITY.md](SECURITY.md); a test fails if the app can reach a host that list does not name.

**Never sent, to anyone:** holdings, amounts, questions, voice, chat or memory. The sites above see an ordinary request, as from any browser.

**How to check it:** the app asks for three permissions: Internet; the microphone, for live voice; and notifications, for price alerts, the last two only on first use. It has no Accessibility service and never reads other apps. All networking lives in two files, and CI fails the build if networking code appears anywhere else, an unlisted host is used, or a holding could reach a request ([`OnDeviceOnlyTest`](app/src/test/kotlin/com/quantonedge/app/OnDeviceOnlyTest.kt), [`NoHoldingInRequestsTest`](app/src/test/kotlin/com/quantonedge/app/term/NoHoldingInRequestsTest.kt)). The charts' WebView loads only the app's own files and refuses every network request. Every reply's **How this was made** panel says what, if anything, was sent. Details: [PRIVACY.md](PRIVACY.md) · [SECURITY.md](SECURITY.md).

### The chat

A side drawer holds the chats: search them, pin, rename or delete with a long-press. **+** opens one sheet of tools; the mic dictates into the box; while a reply runs, send turns into **stop**. Each answer shows the steps it is taking, then folds them into one line, and ends with 👍 / 👎, 🔊 read aloud and ⋮ for shorter, longer or simpler. Every chat stays on the phone.

### Live voice

Live voice works inside the chat. The spoken words become the message, the answer appears with its cards and is read back sentence by sentence with each word lit as it is spoken. Talking over it or tapping the orb interrupts it; mute and End are always there. Speech is recognised by Android's on-device recognizer, answers use an offline voice, and the words go through the same chat, so every command, plan and card works by voice.

<p align="center"><img src="docs/screens/chat-voice.png" width="220" alt="Live voice with captions"></p>

### Why a stock moved: news, filings and SEBI

- `/why SBIN` splits a move into market, sector and the stock's own part, then ranks the evidence: unusual volume, a big move for this stock, 52-week levels, filings and news.
- `/news` reads five outlets (Economic Times, Mint, Business Standard, BusinessLine, CNBC-TV18), folds them into one story per event, tags the tone and links each to the stocks it names. Buy and sell tips are never relayed.
- `/radar` sorts two days of NSE filings by what matters, the user's stocks first; `/sebi` shows the regulator's latest circulars, orders and press releases.
- `/mood` is a 0–100 fear-greed gauge from the phone's own data; `/pulse` puts mood, breadth, sectors, hidden patterns and headlines on one screen.

### Plans and next steps

**"What should I do today?"** becomes a plan: the market's trend and hidden patterns from the phone's NSE data, the news behind the most unusual stock it found, the week's results and dividends, and today's picks of the strategy that tested best. Each step's card appears in turn and is ticked off. The plan ends with what it all shows and **next steps to tap**. The same works for one stock, the portfolio, why the market moved, which strategy to follow, or an IPO.

### Market data on the phone

`/data 3y` downloads three years of NSE's daily prices straight from NSE's archive (about 25 MB a year). Every phone fetches its own copy; nothing is redistributed. Then:

| Command | What it does |
|---|---|
| `/brief` | The action brief: market regime, the week, hidden patterns, holdings, strategy signals, next steps |
| `/regime` | Breadth, trend, highs and lows, volatility |
| `/anomalies` | Hidden patterns: volume spikes, outsized moves, streaks, breakouts, each against the stock's own history |
| `/strategies` | 14 rules backtested side by side on the phone's data, from one start date |
| `/screen momentum` | One rule's picks today, with its backtest |
| `/health SBIN` | One stock's (or the holdings') trend and risk |
| `/learn` | The playbook: 25 strategies, 14 that run on the phone's data and 11 fundamental families with the thresholds most used across 500 public stock screens |
| `/screens quality low debt` | Searches those 500 community screens by idea (a 289 KB knowledge bank with EmbeddingGemma 2 vectors) |
| `/sectorboard 1w` | All 18 NSE sector indices: 1D to 5Y returns, CAGR and P/E, sorted by any period or date range |
| `/sector bank 1m` | One sector: every period and CAGR, valuation, a year against the Nifty 50, and its gainers and losers |
| `/pulse` | The market on one screen: mood, breadth, sectors, hidden patterns, headlines |
| `/mood` | Market mood index, 0–100 fear to greed, from six parts of the phone's own data |
| `/why SBIN` | Why a stock moved: market, sector and its own part, then the evidence |
| `/news` · `/news SBIN` | Market news from five outlets, one story per event, tone-tagged and linked to tickers |
| `/radar` · `/radar mine` | Two days of exchange filings sorted by what matters, the user's stocks first |
| `/sebi` | SEBI's latest circulars, orders, press releases and consultation papers |
| `/find oversold above 200 day` | A screener in plain words over every liquid stock in the history |
| `/alert SBIN above 1200` | Price alerts checked on the phone after each close, with a notification even while the app is closed |
| `/redflags` | The user's stocks on NSE's surveillance lists (ASM, GSM, ESM) |
| `/healthscore` | Portfolio health 0–100: diversification, concentration, beta, volatility, drawdown, against the Nifty |
| `/harvest 80000` | Tax-loss harvesting: losses that could offset booked gains, and the tax that could save |
| `/positioning` | FII, DII, Pro and Client positioning in index futures and options |
| `/concall SBIN` | A company's earnings-call transcripts, audio and analyst-meet filings |

Sector levels are NSE's **official index closes** (from NSE's daily index file) and members come from **NSE Indices'** published lists. The phone fetches both with the market history.

### Setup in one tap

`/setup` (or the first starter) lists the AI model, three years of market history, the knowledge bank, web lookups and Kite. **Set up everything** runs the downloads in parallel with live status, switches the web on, and leaves Kite waiting for the login on Zerodha's page. The status survives restarts.

### Everything can be tapped

Every suggested next step, every command mentioned in an answer and every **ticker** can be tapped. A tap or long-press on a stock fans its actions out on a **wheel** around the finger: trend and risk, chart, news, results and dividends, quote, a deep-dive plan, or a question about it. A tapped command **asks for each parameter** with choices to pick. An empty chat opens with task starters built around the user's own stocks.

### How each answer was made

Under each reply, **How this was made** shows why it appeared (typed, a plan step, a tapped suggestion, or the AI's choice), which data made it and how fresh it is, the exact method and parameters, its limits and the timing, with a privacy line saying what, if anything, left the phone.

### The portfolio, read-only

**Connect Kite** (optional) reads holdings, positions, margins and orders through Zerodha's official Kite MCP and reviews each holding's trend, concentration and risk. Holdings are used only on the phone.

### A market terminal with over a thousand real-data visuals
<!-- counts -->

**429 commands · 1012 real-data visuals · 720 drawn with D3 · 119 chart types**
<!-- /counts -->

Indices, sectors, breadth, movers, option chains and open interest, technicals, results as a money-flow, shareholding, insider and bulk deals, corporate actions, IPOs, mutual funds, global markets, macro and planners: each is a card drawn from real data. 720 of the visuals are D3 charts (119 chart types) drawn in an **offline** WebView from the app's own files; it cannot load or send anything. They fall into 26 families, from Technical and Risk to Ownership, Liquidity and Seasonality. Related views point at each other as pills, and **Back / Forward** pills step through what has been opened, like a browser.

Price history is **adjusted for corporate actions** (splits, bonuses, rights issues, dividends and demergers) from NSE's own records, so a bonus never shows up as a crash.

<details>
<summary><b>Every Android command</b></summary>

<!-- terminal-commands -->

Every command draws its card from public, no-login data — NSE, BSE, SEBI, AMFI, NSE Indices, World Bank, mfapi.in and the public quote feed — or from your own data on the phone. Commands marked *works offline* never touch the network. Your holdings and watch list are matched on the phone and never sent. Type `/` in the chat to browse, `/artifacts <topic>` to search the 1012 visuals, or just ask.

**Chat** (26)

| Command | What you get |
|---|---|
| `/calendar` | Market calendar for the next 7 days: results, dividends, splits, bonus, AGMs, IPOs, holidays |
| `/chart INFY 6m` | Price chart (1w 1m 3m 6m 1y 5y) |
| `/clear` | Start a new chat |
| `/compact` | Summarise the chat so far to keep the model fast |
| `/events INFY` | One company's calendar: results, dividends, splits, AGM |
| `/fd 3` | Did my portfolio beat an FD over N years? |
| `/forget` | Erase all memory |
| `/gmp Crystal Crop` | An IPO's grey-market premium, its trend and the listing price it implies |
| `/goal 50 lakh` | How long to reach an amount? |
| `/grow 1 lakh 12% 10y` | Compounding |
| `/help` | Show all commands |
| `/holdings` | Your Kite holdings with P&L |
| `/ipo` | Open and upcoming IPOs with grey-market premium, and recent listings |
| `/margins` | Available margin |
| `/memory` | See and edit what the chat remembers |
| `/mf` | Mutual fund holdings |
| `/move 15` | What if my portfolio moves N%? |
| `/orders` | Today's orders |
| `/pnl` | Portfolio P&L at a glance |
| `/positions` | Open positions today |
| `/price INFY` | Latest share price from the web |
| `/remember I invest for 10+ years` | Save a note to memory |
| `/results tomorrow` | Who reports results on a day — or /results INFY for the latest numbers |
| `/setup` | Set up everything in one tap: AI model, market history, knowledge bank, web, Kite |
| `/tax` | In hand if I sold everything today |
| `/web your question` | Search the web (DuckDuckGo) with sources |

**Market** (170)

| Command | What you get |
|---|---|
| `/above200 1y` | Share of stocks above their 50- and 200-day averages through time, and how stretched they are · works offline |
| `/active` | Most active securities today: by traded value (₹ crore) and by number of shares |
| `/acts [buyback]` | What companies did in the last 3 days of NSE filings: every act counted, the busiest companies named |
| `/actsmix` | Six days of NSE filings: which kinds of act were filed on which day, and how many land after the close |
| `/adline 1y` | Advance-decline line vs the Nifty 50 and the average stock: is the index move broad or narrow · works offline |
| `/annualreports` | Latest company annual reports filed with NSE |
| `/anomalies` | Hidden patterns today: volume spikes, outsized moves, streaks, breakouts vs each stock's history · works offline |
| `/asmmap` | Every stock on NSE's ASM list as tiles by stage, with the margin each stage carries |
| `/bandchanges` | Price-band (circuit limit) revisions NSE posted each day, and how many stocks sit in each band |
| `/bands` | Stocks that hit their upper or lower price band (circuit limit) today |
| `/blocktape` | Live institutional NSE block deals ranked by deal value |
| `/boardcal results` | Board meetings calendar: four weeks of meetings by purpose — results, dividend, fund raising, buyback |
| `/boardmeets` | Live NSE upcoming board meetings & quarterly earnings schedule |
| `/bonuses` | Bonus issues in the last 12 months and ahead: free shares per 100 held, and the move since ex-bonus |
| `/breadth` | Market breadth: how many NSE stocks are up, down and unchanged today, and the advance/decline ratio |
| `/breadthmap` | Breadth by sector: how many members of each NSE sector index are in an uptrend and rose today · works offline |
| `/brief` | Action brief: market regime, the week, hidden patterns, your holdings, strategy signals · works offline |
| `/bse INFY` | Live BSE notices & NSE exchange filings RSS (announcements, insider trades, financial results, corp actions) |
| `/bulktape` | Live NSE bulk deals (>0.5% equity) ranked by deal value |
| `/buybacks` | Share buybacks in the last 12 months and ahead: record dates by month and the move since each one |
| `/buzz` | The most-mentioned companies in the live news, with headline tone and their last month's price path |
| `/calmar` | Highest 1-year return per unit of maximum drawdown · works offline |
| `/capitalacts` | Raising or returning: 30 days of fund-raise filings against buybacks and dividends on NSE, week by week |
| `/circmix` | NSE circulars of the last two weeks by category per day, and which departments issued them |
| `/circuits` | Circuit hitters by band size: upper vs lower, how far from the 52-week high, and which closed at the limit |
| `/circulars` | Live NSE exchange surveillance, ASM/GSM & market circulars |
| `/consistent` | Stocks with the highest percentage of positive months over the last year · works offline |
| `/constituents Nifty 50` | An index's official members by industry, sized by trading and coloured by the month's move |
| `/corpactions` | Live NSE corporate actions wire (dividends, splits, bonus & rights) |
| `/dealers [client name]` | Most active clients in bulk and block deals: how much each dealt and what they were left holding |
| `/dealflow` | Who is dealing with whom in the news: stake buys, acquisitions, investments and pacts naming both sides |
| `/dealheat [symbol]` | Deal heat grid: which clients were in which stocks, or who traded one stock on which days |
| `/dealnet [symbol]` | Bulk and block deals as a network: which clients traded which stocks, and on which side |
| `/dealrepeat` | Clients who dealt in several stocks the same day, and which stocks share the same crowd |
| `/deals INFY` | Bulk and block deals: who bought or sold, quantity and price — all, or for one stock |
| `/dealsankey [symbol]` | Deal flow: named net buyers on one side, net sellers on the other, for the day or one stock's year |
| `/dealside` | One-way deals by stock: net named buying or selling against the day's price move and the close |
| `/dealsize` | How big the day's bulk and block deals were: every deal by value, and against each stock's volume |
| `/dealvalue [symbol]` | Deal value: the day's total by stock and by kind, or one stock's bulk and block deals day by day |
| `/deathcross` | Liquid NSE stocks where 50-DMA fell below 200-DMA (bearish trend shift) · works offline |
| `/delivdist` | Top liquid NSE stocks with ≥65% delivery on down closes |
| `/delivery INFY` | NSE delivery % and institutional accumulation — for one stock or top high-delivery liquid stocks |
| `/delivleaders` | Top liquid NSE stocks with ≥65% delivery on positive closes |
| `/delivmap [sector]` | Delivery map: stocks sized by rupees taken to delivery, and each one's delivery % on one axis |
| `/delivscatter [sector]` | Delivery % against the day's price move: who rose or fell on heavy delivery, who on intraday churn |
| `/dispersion` | How widely stock returns are spread each month: the whole distribution, month by month · works offline |
| `/divcal` | Dividend calendar: ex-dates week by week, each payout as % of price, boards about to decide |
| `/divleaders` | Top momentum & quality leaders inside Nifty Dividend Opportunities 50 |
| `/divyield NIFTY 50` | Trailing dividend yield of an index's stocks, ranked, from 12 months of NSE ex-dates |
| `/drawdownrec` | Positive 1Y return stocks with shallowest maximum drawdowns (<15%) · works offline |
| `/earnseason` | Results season tracker: companies reporting each day, how much of the season is done, what is next |
| `/exdates` | What goes ex next: dividends, bonuses, splits, buybacks and rights as a countdown, plus boards due |
| `/exits` | Who left and who joined: 3 days of resignations and appointments in NSE filings, by role |
| `/fiidii` | FII/FPI and DII buying, selling and net flow in the cash market for the latest day |
| `/filingrush` | When results hit the exchange: filings by hour and by day, and how many land outside market hours |
| `/fundraise` | Who is raising money: 30 days of QIP, preferential, rights and debt filings on NSE, by route and size |
| `/gapup` | Liquid stocks posting strong daily gains (>3%) on expanded volume above 50-DMA · works offline |
| `/golden` | Liquid NSE stocks with fresh 50-DMA crossing above 200-DMA · works offline |
| `/gsmlist` | NSE's Graded Surveillance (GSM) list as tiles by stage, and why each stock is on it |
| `/heatmap NIFTY BANK` | Index heatmap: every constituent sized by traded value, coloured by today's move |
| `/highbeta` | Most volatile liquid NSE equities for tactical risk tracking · works offline |
| `/highs` | Stocks that set a new 52-week high or low today, with the count on each side |
| `/hilo 1y` | New 52-week highs vs new lows each day, the High-Low Index, and the stocks at the extremes · works offline |
| `/holidays` | NSE trading holidays: the next closure, long weekends and trading sessions in each month |
| `/indexladder 3m` | NSE indices ranked by return over 1M, 3M or 1Y, with all three periods side by side · works offline |
| `/indexlist midcap150` | Official Nifty 50, Midcap 150, Smallcap 250 & Dividend 50 constituent lists |
| `/indexmap` | Indices mapped by 1-year return against P/E percentile, and how much of each move was earnings · works offline |
| `/indexmix Nifty 50` | An index's industry mix: share of members vs share of trading, and each industry's move |
| `/indexpe Nifty 50` | An index's P/E over 3 years: its own band, percentile, and whether earnings or re-rating moved it · works offline |
| `/indexrange Nifty Bank` | One index's P/E, P/B, dividend and earnings yield, and level, each inside its own 3-year band · works offline |
| `/indexrisk Nifty Bank` | Volatility and worst drawdown of NSE indices from stored history, or one index's falls and swings · works offline |
| `/indexval sector` | Where every NSE index's P/E sits inside its own 3-year range (broad, sector, strategy, thematic, all) · works offline |
| `/indexyield` | NSE indices ranked by dividend yield, with yield history, own 3-year range and payout ratio · works offline |
| `/indices sectoral` | NSE indices ranked by today's move (broad, sectoral, thematic, strategy), with P/E and 52-week position |
| `/insidermap` | Insider buying and selling across the market by company, sized by value (latest NSE filings) |
| `/insidernet` | Net insider buying minus selling by company and by trade date, from the latest NSE filings |
| `/intradaychurn` | Liquid NSE stocks dominated by intraday trading (<25% delivery) |
| `/ipocal` | IPO calendar: bid windows, allotment and listing dates of the issues in play, day by day |
| `/ipodemand [symbol]` | IPO subscription by investor category: institutions, non-institutional, retail and employees |
| `/ipogains` | IPOs of the last 180 days against issue price: how many are above it, by board and by listing month |
| `/ipopipe` | IPO pipeline: issues upcoming, open, awaiting listing and just listed, with book size and monthly pace |
| `/iposize` | IPO sizes in ₹ crore: every recent and upcoming issue as a dot, main board against SME |
| `/ipovintage 2025` | How one year's IPOs have done since listing: first-day pop against the return after it |
| `/ipoyear` | IPOs per year and month on NSE, main board against SME, and when today's listed companies listed |
| `/laggards` | Liquid NSE stocks with the steepest 1-year declines vs market · works offline |
| `/largecapmom` | Top 6-month momentum leaders inside the official Nifty 50 index |
| `/listings` | Latest IPO listings: where each opened, closed its first day and trades now, against issue price |
| `/lowvol` | Liquid NSE stocks with the lowest 1-year annualized volatility & positive trend · works offline |
| `/mcclellan 1y` | McClellan Oscillator and Summation Index from daily advances and declines of liquid stocks · works offline |
| `/meanrev` | Short-term 5-day dips (>4%) inside intact long-term uptrends (>200-DMA) · works offline |
| `/midcapmom` | Top 6-month momentum leaders inside the official Nifty Midcap 150 index |
| `/minervini` | Minervini Stage-2 uptrend template (Price > 50 > 150 > 200 DMA near 52W highs) · works offline |
| `/mna` | Deals in the last 30 days of NSE filings: acquisitions, mergers, stake sales and open offers, with sizes |
| `/mom121` | Classic Fama-French 12-1 month momentum leaders (skips last month reversal) · works offline |
| `/mom3m` | Fastest-rising liquid NSE stocks over the past quarter · works offline |
| `/mom6m` | Strongest liquid 6-month trend performers above 50-DMA · works offline |
| `/mood` | Market mood index: fear to greed, 0–100, from breadth, trend, momentum, highs, calm and advancers · works offline |
| `/movers fno` | Top gainers and losers today — NIFTY 50 by default, or bank, next50, fno, all |
| `/narrowrange` | Uptrending stocks showing unusually tight 7-day range contraction · works offline |
| `/nearlows` | Liquid NSE stocks trading within 6% of their 52-week lows · works offline |
| `/newhighs` | Liquid NSE stocks trading within 3% of their 52-week highs · works offline |
| `/news INFY` | Latest news from Indian business outlets, Yahoo Finance & web — works for any stock, IPO or company |
| `/newsacts` | What companies did in the live news: acts sized by headline count, tone by kind, headlines by act |
| `/newsmap` | Companies in the news by NSE sector, coloured by headline tone, with how their stocks moved last session |
| `/newspulse` | When company news lands — before the open, in market hours or after the close — and each outlet's output |
| `/newsriver` | The flow of company news: outlet to kind of act to tone, and each kind through the last two days |
| `/newswho` | Which outlets carry which company acts — each outlet's mix against the average, and how much is company news |
| `/niftyrot` | Large-cap (Nifty 50) vs Mid-cap vs Small-cap relative leadership rotation · works offline |
| `/orderwins` | Orders and contracts won in the last 30 days of NSE filings: the biggest by stated value, day by day |
| `/overbought` | Liquid NSE stocks with strong momentum and RSI-14 above 72 · works offline |
| `/oversold` | Liquid NSE equities with 14-day RSI below 34 (potential rebound radar) · works offline |
| `/participation` | Share of stocks beating the Nifty 50 over 1 week to 1 year, and how that share has moved · works offline |
| `/payouts` | Corporate-action mix of the last 12 months: bonus, split, buyback, rights, and the dividend season |
| `/penalties [symbol]` | Regulatory actions, disputes and insolvency filings companies made to NSE in the last two weeks |
| `/pitmix` | Who the insiders in the latest filings are and how they traded: market, ESOP, pledge or gift |
| `/pocketpivot` | Up-day breakouts with >1.8× average volume above 50-DMA · works offline |
| `/preopen` | Pre-open session: indicative opening prices, gap-ups and gap-downs in F&O stocks |
| `/pricebands` | Stocks by daily price band (2%, 5%, 10%, 20%, none): how many, their turnover share, busiest tight-band names |
| `/promoterbuys` | Promoters buying or selling their own company in the open market this month (SAST disclosures) |
| `/pulse` | Market pulse on one screen: mood, breadth, sectors, hidden patterns and the headlines that matter · works offline |
| `/quietacc` | Tight daily price action (<2% move) with elevated volume (>1.5× avg) above 50-DMA · works offline |
| `/radar` | Filings radar: the last two days' exchange filings sorted by what matters, your stocks first |
| `/ratingacts` | Credit-rating actions reported to NSE in 30 days: upgrades, downgrades, new and withdrawn, by grade |
| `/regime` | Market regime from your own data: breadth, trend, new highs and lows, volatility · works offline |
| `/regmap` | NSE's surveillance circulars as a map of measure by day: ASM, ESM, GSM, pledge, trade-for-trade |
| `/report` | Market report: indices, breadth, sectors, top gainers and losers, FII/DII flows, your stocks — one card |
| `/resultswire` | Results wire: who filed quarterly results in the last 7 days, with revenue, profit and margin |
| `/rightsissues` | Rights issues in the last 12 months and ahead: new shares per 100 held, cash asked, issue price vs now |
| `/riskflags [symbols \| index]` | Which exchange flags a stock carries: ASM, GSM, ESM, F&O ban, price band and margin, side by side |
| `/rrg [sectors]` | Relative rotation graph: sectors leading, weakening, lagging or improving vs the Nifty 50 · works offline |
| `/rsi2` | Connors RSI(2) deeply oversold short-term pullbacks still above 200-DMA · works offline |
| `/rsleaders` | Liquid NSE stocks generating the strongest 1-year alpha over the median stock · works offline |
| `/sebi` | SEBI's latest: circulars, orders, press releases and consultation papers, by type |
| `/sebilanes` | SEBI's consultation papers, circulars and orders as lanes in time: proposed, ruled, enforced |
| `/sector Bank 1m` | One sector: 1D to 5Y and CAGR, valuation, chart vs Nifty 50, and its gainers and losers · works offline |
| `/sectorboard 1w` | All sectors: 1D to 5Y returns, CAGR and valuations from official NSE indices; tap one to open it · works offline |
| `/sectorbump [1m\|3m\|6m]` | Bump chart of every sector's rank by trailing 3M return at each month end for a year · works offline |
| `/sectorcorr [3m\|6m\|1y] [all]` | Correlation grid of sector index daily returns, each sector's beta to Nifty 50, and the least linked pairs · works offline |
| `/sectorheat [vs nifty]` | Heat grid of every sector's return over 1W, 1M, 3M, 6M, YTD and 1Y, or its gap to the Nifty 50 · works offline |
| `/sectorlead [1m\|3m\|6m\|1y]` | Sector leaders and laggards vs the Nifty 50, how that changed from the period before, and how steady · works offline |
| `/sectormix` | Where the market's trading money goes: each sector's share of traded value and how it shifted · works offline |
| `/sectormovers` | Sector-wise top gainers and losers: each sector's move with its best and worst stocks |
| `/sectorpath IT [6m\|1y\|3y]` | One sector against the Nifty 50: relative line, month-by-month gap and its rotation path · works offline |
| `/sectors` | Sector indices ranked by today's move, with 30-day and 1-year change (/sectors 30d or 1y to rank by those) |
| `/sectorvalue [sector]` | Sector P/E against its own 3-year range, and how much of the past year came from earnings vs re-rating · works offline |
| `/sectorwidth` | Sector breadth: share of each sector's member stocks above their 50-day and 200-day averages · works offline |
| `/seriesmix` | NSE cash turnover by series: main board, ETFs, trade-for-trade, SME, REITs and InvITs, government paper |
| `/sharpe1y` | Liquid NSE equities with the highest 1-year Sharpe ratio vs 6.5% risk-free rate · works offline |
| `/shorts [symbol]` | Short sales reported to NSE over the last two weeks, by stock and by day, valued at last close |
| `/smallcapmom` | Top 6-month momentum leaders inside the official Nifty Smallcap 250 index |
| `/smeipo` | SME IPOs on NSE: issues in play, recent listings against issue price, and how thinly they trade |
| `/splits` | Stock splits in the last 12 months and ahead: shares for each one held, and the move since the split |
| `/status` | Is the market open? Each NSE segment's state, plus the previous session's turnover by segment |
| `/steadytrend` | Stocks with the cleanest, lowest-noise 6-month linear uptrend (highest R²) · works offline |
| `/survmix` | How many stocks are on each NSE surveillance list and stage, and how many sit on several |
| `/tape` | Live market anomaly & signal wire: volume spikes, delivery surges, block deals & filings · works offline |
| `/thrust 1y` | Breadth thrust: the 10-day advancing share against the classic 40% and 61.5% lines · works offline |
| `/tonemap` | Headline tone by NSE sector, set against how each sector index moved last session |
| `/tradesize [SYMBOL]` | Average trade size (rupees per trade) by turnover tier and board, and the stocks with the biggest tickets |
| `/turnaround` | Stocks down >25% from 52W highs now reclaiming their 50-DMA · works offline |
| `/turnovertop` | Turnover concentration: how few stocks make most of the day's traded value on NSE |
| `/turtle20` | Liquid NSE stocks closing at fresh 20-day channel highs · works offline |
| `/turtle55` | Liquid NSE stocks breaking above 55-day Donchian channel highs · works offline |
| `/updownvol 1y` | Up-volume vs down-volume: rupees traded in rising stocks against falling ones, day by day · works offline |
| `/varmargin [symbol]` | NSE Clearing's VaR margin rates: their spread across stocks and the highest among liquid names |
| `/vcp` | Uptrending stocks near highs with tightening 20-day volatility vs 1Y · works offline |
| `/volbreak` | Stocks trading at >2.5× 20-day average volume on strong turnover · works offline |
| `/volrank [sector]` | Stocks ranked by how wild they are now against their own 3-year history, market-wide or in a sector · works offline |
| `/volume` | Unusual volume: stocks trading at several times their 1-week average volume today |
| `/wk52 INFY` | NSE corporate-action-adjusted 52-week high & low with exact dates |

**Stock** (108)

| Command | What you get |
|---|---|
| `/actcal RELIANCE` | A company's filing calendar: the days it had material news in 12 months, and the kind of act each month |
| `/actlanes RELIANCE` | One company's year of acts from its NSE filings: deals, capital, people, business and legal, on a timeline |
| `/adx INFY` | Wilder ADX-14 trend strength with +DI / −DI dominance, over a year |
| `/announcements INFY` | A company's latest exchange announcements: subject, date and a one-line gist |
| `/atr INFY` | 14-day Average True Range, its % of price over 6 months, and ATR stop distances |
| `/avwap INFY` | Anchored VWAP lines from the 52-week high, 52-week low and the year's start, on the price |
| `/breakout INFY` | 20-day and 55-day Donchian channel breakouts drawn on the price |
| `/cagrbench INFY` | 5-year CAGR against Nifty 50 and gold in rupees, with the growth of ₹100 in each |
| `/candlestats INFY` | Daily bar types over a year: inside, outside, higher, lower, gaps and doji, and what the next day did |
| `/cci INFY` | 20-day Commodity Channel Index (CCI) over 6 months with ±100 bands |
| `/cmvolt INFY` | NSE Clearing Corp official EWMA daily & annualized volatility for a stock or full market |
| `/companyacts INFY` | Everything one company filed in a year, sorted into what it did: deals, results, people, payouts |
| `/compare INFY TCS 1y` | Two to four stocks or indices rebased to 100 over a period (1mo 3mo 6mo 1y 2y 5y) |
| `/concall INFY` | Earnings calls: a company's latest call transcript, audio and presentation filings, with NSE's summary |
| `/corpdna INFY` | A stock's measurable traits as percentiles within its sector peers, now and a year ago · works offline |
| `/costmix INFY` | Cost mix: where each ₹100 of revenue goes by quarter, and which costs took more of it in a year |
| `/dcf INFY 12 11` | 2-stage DCF intrinsic value & Reverse-DCF implied growth rate model (optional: growth% wacc%) |
| `/ddm INFY` | Dividend history and the return today's price implies if dividends keep their pace (Gordon) |
| `/deepcompare INFY TCS` | Head-to-head comparison: 1Y/3Y/5Y CAGR, P/E, volatility, Sharpe, drawdown, dividends & delivery % |
| `/delivtrend [SYMBOL]` | Delivery % over the last 10 sessions: one stock against the market's spread, or the market itself |
| `/divgrowth INFY` | Dividend growth: the regular dividend per share as steps by year, growth over 1, 3 and 5 years |
| `/divhistory INFY` | A company's dividend record: per share by financial year, the yield over time, every payout |
| `/dowstats NIFTY` | Weekday effect: average return and hit rate by weekday, and how steady it was year by year |
| `/drawdown INFY` | Underwater chart: fall from the running peak over 5 years, the worst drawdown and its recovery time |
| `/earnvs INFY TCS` | Two companies' quarterly results side by side: growth, margins and per-share profit |
| `/epstrend INFY` | Earnings per share by quarter, the 12-month EPS, and whether profit or share count moved it |
| `/eyield INFY` | Earnings yield vs Nifty 50, its sector index and the overnight cash rate, with 3-year history |
| `/fib INFY` | Auto-anchored 52-week Fibonacci retracement & extension levels on the price |
| `/fiishift INFY` | Foreign vs domestic institutions in one stock over five quarters, and which funds moved |
| `/filings INFY` | Company snapshot: latest announcements, corporate actions, board meetings and results filed |
| `/find above 200 day near 52 week high volume spike` | Screener in plain words: e.g. above 200-day, near 52-week high, volume spike, oversold, up 20% in a year · works offline |
| `/flow INFY` | Quarterly results as a money-flow (Sankey): income → costs → tax → profit, with a 5-quarter trend |
| `/fscore INFY` | 9-point Quality & Fundamental Strength scorecard (profitability, growth, valuation, drawdown & momentum) |
| `/gapcheck INFY` | Overnight gap return vs intraday session return over a year, as two growth lines |
| `/gapstats INFY` | Overnight gaps: how big they usually are and how often a gap is filled the same day, by gap size |
| `/heikin INFY` | Heikin-Ashi candles from real daily bars, the current colour run and how long past runs lasted |
| `/history INFY` | NSE daily history for a month: open-high-low-close candles, VWAP, volume and turnover |
| `/holdmix HDFCBANK` | The latest shareholding pattern as 100 squares, with the funds, insurers and people behind it |
| `/holdtrend INFY` | Who owns the company quarter by quarter: promoters, foreign and domestic institutions, retail, HNI |
| `/holdvs INFY TCS` | Two companies' shareholding side by side: promoters, FIIs, DIIs, funds and retail |
| `/hurst INFY` | Hurst Exponent: does volatility grow faster or slower than a random walk? (trend vs mean-reversion) |
| `/insider INFY` | Insider trades disclosed for one company: who bought or sold, how much and when |
| `/insiderlanes INFY` | One company's insider disclosures as lanes by who filed: promoters, directors, staff, relatives |
| `/kelly INFY` | Kelly fraction from a year of daily wins and losses, its growth curve, and ATR-stop sizing |
| `/levels INFY` | Support and resistance: classic pivot levels from the last session, plus the 52-week high and low |
| `/liquidity INFY` | A stock's traded value over the last year, where the latest session ranks in it, and its month-by-month spread · works offline |
| `/macd INFY` | MACD (12, 26, 9): MACD line, signal line and histogram, with the latest crossover |
| `/margintrend INFY` | Margins by quarter: operating, pre-tax and net margin for nine quarters and the shift in a year |
| `/memberships INFY` | Every NSE index a stock is in, by family, with each index's 1-year return |
| `/mfi INFY` | 14-day Money Flow Index (volume-weighted RSI) over 6 months with 80/20 zones |
| `/mindmap INFY` | Mind map of one company: price, latest results, ownership, events and sector peers |
| `/monthheat NIFTY` | Each calendar month over the full history on a polar dial, with every year's return |
| `/mtf INFY` | Multi-timeframe trend alignment: price against its 20, 50 and 200-day averages |
| `/obv INFY` | On-Balance Volume vs price over a year, each scaled to its own range (divergence check) |
| `/pairs INFY TCS` | Statistical pairs trading model: price ratio, 60-day rolling z-score, correlation & mean-reversion signal |
| `/peband INFY` | Stock P/E against its sector index and Nifty 50 P/E history, and the prices those multiples imply |
| `/peers IT` | Sector peers side by side: every stock of a sector index with price and today's change |
| `/peersmap INFY` | A stock among its sector-index peers: 1-year return against volatility, from your price history · works offline |
| `/pivots INFY` | Classical floor pivots (PP, R1–R2, S1–S2) & Camarilla zone for the next session, on the price |
| `/profile INFY` | Who a company is: NSE industry ladder, listing age, size, indices and what it filed lately |
| `/profitbridge INFY` | Profit bridge: the latest quarter from revenue to net profit, and from last year's profit to this year's |
| `/promotershift INFY` | The promoter stake over every filing since 2015, and each rise or cut quarter to quarter |
| `/publicfloat INFY` | The public float: who holds it, how many shareholders there are, and how that count is moving |
| `/qoq INFY` | Quarter on quarter: revenue and profit for six quarters, each against the one before, line by line |
| `/quote INFY` | Full quote: price, day and 52-week range position, VWAP, volume, delivery, P/E vs sector |
| `/rangeexp INFY` | Range expansion and contraction: 10-day range against its 100-day norm, NR7 days and what followed |
| `/rangestats INFY` | Daily high-low range: how wide a normal day is, year by year and by weekday, and where the last one sits |
| `/returns INFY` | Returns over 1 week to 5 years, with CAGR, against the Nifty 50 over the same periods |
| `/roc INFY` | Multi-horizon Rate-of-Change momentum (1W–1Y) and the 3-month ROC over 2 years |
| `/rs INFY` | Mansfield Relative Strength vs Nifty 50, drawn over time (outperformance stage check) |
| `/rsi INFY` | 14-day RSI with the 30/70 zones and what the latest reading means in plain words |
| `/salesgrowth INFY` | Sales momentum: nine quarters of revenue, growth vs costs, and whether growth is speeding up |
| `/scorecard INFY` | Radar of one stock's year: return, volatility, drawdown, trend and dividend yield, each 0–100 |
| `/screen momentum` | Run one strategy today (momentum, breakout, lowvol, rsi, … see /strategies): its picks and backtest · works offline |
| `/screens quality low debt` | Search 500 community stock screens by idea: their rules, themes and where they come from · works offline |
| `/seasonality INFY` | Month by year grid of monthly returns as a heat matrix, with the average for each month |
| `/shareholding INFY` | Who owns the company: promoter, public and employee-trust holding by quarter (streamgraph) |
| `/skew INFY` | Return distribution skewness, excess kurtosis & fat-tail days, drawn as a histogram |
| `/snapshot INFY` | One-screen company facts: 52-week position, moving averages, returns vs sector and market |
| `/sortino INFY` | Sortino, Calmar & Sharpe ratios over 3 years, and each year's return vs its downside risk |
| `/squeeze INFY` | Bollinger Band bandwidth squeeze and expansion over a year, with its percentile lines |
| `/stoch INFY` | 14-day Stochastic Oscillator (%K / %D) over 6 months with overbought & oversold zones |
| `/stockbeta INFY` | Stock Beta, Jensen's Alpha & R-Squared vs Nifty 50, with a monthly return scatter |
| `/storyline INFY` | A company's year in price, annotated with its results, deals, people moves and payouts |
| `/strategies` | Every strategy in the playbook backtested on your data, with what each flags today · works offline |
| `/streaks NIFTY` | Up and down streaks: current run, longest runs, and how often a run of N sessions got one more |
| `/supertrend INFY` | ATR Supertrend (10, 3) line on the price, its direction and the date it last flipped |
| `/swingmap INFY` | Renko brick chart of the year with its swings: leg sizes, the current leg and its reversal level |
| `/ta INFY` | Price with 20/50/200-day moving averages and Bollinger bands |
| `/tailrisk INFY` | Extreme days against what a bell curve expects, with the biggest falls and rises and their dates |
| `/trendage INFY` | Age of the trend: sessions since the last 50/200-day cross, and how long past trends lasted |
| `/turnofmonth NIFTY` | Turn-of-month effect: returns on the last and first sessions of each month against all others |
| `/ulcer INFY` | Ulcer Index of drawdown depth and length over 3 years, with the underwater curve |
| `/var INFY` | 95% & 99% Historical Value-at-Risk and Conditional Tail Loss (CVaR) |
| `/vintage INFY` | How long a company and its sector peers have been listed on NSE, and what each returned since |
| `/volatility INFY` | Rolling 30-day annualised volatility over a year, and the current reading against its own range |
| `/volclusters INFY` | Do big days come in bunches? Daily moves through time and how long the after-shock of a big day lasts |
| `/volcone INFY` | Volatility cone: today's swings against the stock's own 5-year range, for 10 to 250-day windows |
| `/volprofile RELIANCE` | Volume-at-price profile over six months: point of control, value area and where buying met selling |
| `/volregime INFY` | Price shaded by calm, normal and stormy spells of its own volatility, and what past storms did |
| `/volvs INFY TCS` | Which of two stocks or indices is wilder: volatility through time, by window, and rough edges |
| `/wacc INFY` | CAPM beta vs Nifty 50, how it drifted, and cost of equity at the rates you give |
| `/whatdoes BHEL` | What a company has been doing lately: its own headlines sorted into acts by date, with its sector |
| `/why INFY` | Why a stock moved: market, sector and stock-specific parts, then the evidence (volume, filings, news) · works offline |
| `/winrate INFY` | Daily & monthly win rate and payoff over 3 years, with the monthly return histogram |
| `/yearpath NIFTY` | This year's path against the average year, with every past year's return to the same date |
| `/yoy INFY` | Year on year: each quarter's revenue and profit against the same quarter last year, line by line |
| `/zscore INFY` | Price stretch z-score vs 20-day, 50-day & 200-day averages, with the 20-day z over a year |

**Portfolio** (28)

| Command | What you get |
|---|---|
| `/correlation` | How your holdings move together: correlation matrix of daily returns (8 largest holdings) |
| `/folioacts` | This week's exchange filings from your holdings by kind, picked on the phone from NSE's full list |
| `/folioage` | Gains by holding: each one's P&L range over the past year and how long it has sat above or below your cost · works offline |
| `/foliobeta 1y` | Portfolio beta to the Nifty 50 from your own price history: what each holding adds, and how it has drifted · works offline |
| `/folioconc` | Portfolio concentration: Lorenz curve of value and of risk, top-5 share, effective number of holdings · works offline |
| `/foliocontrib 3m` | Which holdings added to or took from your portfolio's return over 1M, 3M, 6M or 1Y · works offline |
| `/foliodd 3y` | Portfolio drawdown: how far today's holdings fell from their peak, how long it lasted, and who drove it · works offline |
| `/foliodiv` | Dividends, bonuses, splits and board meetings for your holdings: the past year and what is coming |
| `/foliofactor` | Your portfolio's style tilts: momentum, trend, volatility, beta and turnover against liquid NSE stocks · works offline |
| `/foliomap` | Portfolio mind map: total value at the centre, one branch per holding with weight and P&L · works offline |
| `/foliosector 3m` | Your sector weights, how each NSE sector index did against the Nifty 50, and your picks against their sector · works offline |
| `/foliovsnifty 1y` | Today's holdings against the Nifty 50: growth of 100, months ahead and behind, risk side by side · works offline |
| `/glidepath 35` | Equity, debt and gold mix by age under an age-based rule (your age [rule base, e.g. 100]) · works offline |
| `/harvest 80000` | Tax-loss harvesting: holdings in loss that could offset gains booked this year, and the tax that could save · works offline |
| `/health INFY` | One stock's health from your data: trend vs its averages, distance from its high, volatility, anything unusual · works offline |
| `/healthscore` | Portfolio health score 0–100: diversification, concentration, sectors, beta, volatility, drawdown, vs Nifty · works offline |
| `/income` | Dividend income: last 12 months' dividends per share × your quantity, with yield |
| `/montecarlo 10 25000` | 1,000-path Monte Carlo wealth simulator using real Nifty 50 drift & volatility (optional: years monthly_sip) · works offline |
| `/pnlflow` | Portfolio money-flow (Sankey): what you invested in each stock and what it became — gain or loss · works offline |
| `/rebalance` | Equal-weight comparison: how many rupees over or under an equal share each holding is · works offline |
| `/rebalplan` | Fresh money each holding needs to match your largest position without selling anything · works offline |
| `/redflags` | Red flags: your holdings and watched stocks on NSE's surveillance lists (ASM, GSM, ESM) |
| `/risk` | Portfolio risk: volatility, beta vs Nifty 50 and 1-day 95% value-at-risk in rupees |
| `/riskreturn` | Risk vs return scatter: each holding's 1-year volatility, return and weight |
| `/sectorcaps` | Audits your Kite portfolio against a single-stock weight cap (10% unless you type another) · works offline |
| `/stress` | Stress test: portfolio value if the Nifty fell 5, 10, 20 or 30%, using each holding's beta |
| `/watch` | Your watch list, or any symbols you type: today's move, the session's path and who is holding gains |
| `/xray` | Portfolio X-ray: allocation sunburst, largest weights and how concentrated your holdings are · works offline |

**Derivatives** (25)

| Command | What you get |
|---|---|
| `/banstreak` | F&O ban history: which stocks were in the ban each session and how long each has stayed in |
| `/expiries NIFTY` | Upcoming option expiry dates for an index or stock, with days to go |
| `/expiryweek NIFTY` | Monthly F&O expiry weeks against other weeks: average return, size of the move and range |
| `/expmove NIFTY` | Expected move by expiry: the range each expiry's straddle prices in, against how far history moved |
| `/foban` | Live NSE F&O security ban list (stocks crossing 95% Market-Wide Position Limit) |
| `/gex NIFTY` | Gamma exposure by strike (model): where option gamma concentrates and where its net sign flips |
| `/ivsmile NIFTY` | Implied volatility by strike for calls and puts (the volatility smile) for the nearest expiry |
| `/ivsmirk NIFTY` | IV smirk: how much more volatility downside puts price than upside calls, by distance and expiry |
| `/ivterm NIFTY` | IV term structure: at-the-money implied volatility across expiries, against India VIX and realised |
| `/lotvalue RELIANCE` | What one F&O lot is worth: lot size × last close for every F&O stock, with its typical daily swing |
| `/maxpain NIFTY` | Max-pain strike for the nearest expiry, worked out from open interest, with the pain curve |
| `/oichange NIFTY` | Today's biggest additions and unwinding of open interest by strike, calls and puts |
| `/oiladder NIFTY` | Today's change in open interest strike by strike, with each option's price move alongside |
| `/oishift NIFTY` | Where open interest moved today: walls, OI centres and max pain before vs now, expiry by expiry |
| `/oispurts` | Open-interest spurts: derivatives underlyings with the biggest change in open interest |
| `/oiwall NIFTY` | Open-interest walls: the put and call strikes that box in spot, and how each changed today |
| `/optionchain NIFTY` | Option chain: open interest by strike, calls vs puts, around spot for the nearest expiry |
| `/partoi` | FII, DII, Pro & Retail F&O open interest positioning (index futures long-short ratio & options) |
| `/partvol` | Daily F&O derivatives trading volume share across FII, DII, Prop desks & Retail |
| `/pcr NIFTY` | Put-call ratio by open interest and by volume for the nearest expiries, and what it means |
| `/positioning` | FII, DII, Pro and Client positioning in index futures and options over recent weeks |
| `/straddle NIFTY` | At-the-money straddle price and the move, in points and %, that options price in by expiry |
| `/strikeheat NIFTY` | Strike × expiry heat board: where put and call open interest sits across expiries, and today's change |
| `/vix` | India VIX: level, position in its 1-year range and the daily move it roughly implies |
| `/voldays` | India VIX calm and stormy spells over 3 years, the Nifty through them, and VIX vs the swings that followed · works offline |

**Funds & gold** (23)

| Command | What you get |
|---|---|
| `/amcmap [equity\|debt\|etf\|index]` | Fund houses (AMCs) by number of live schemes, and how often their equity funds beat the category median |
| `/amfi Parag Parikh Flexi Cap` | Official AMFI daily mutual fund NAV lookup across all Indian AMCs (Direct & Regular plans) |
| `/cashpark 1000000` | Parking cash: what arbitrage, liquid funds and FDs keep after tax (amount [yield%] [slab%]) · works offline |
| `/etfmap [equity\|commodity\|debt\|global]` | Where ETF money trades on NSE: value traded by asset class and underlying, and each underlying's 1-year move |
| `/etfpremium [nifty 50\|gold\|silver\|bank]` | Premium or discount of ETF prices to their NAV, for one underlying or the most traded ETFs |
| `/etfs gold` | Exchange-traded funds: the most traded, with price and day change — add a word to filter |
| `/etftrack NIFTYBEES` | An ETF's daily closing price against its NAV over a year: premium, discount and how far they drifted |
| `/fund parag flexi` | A mutual fund by name: latest NAV, 1-month to 5-year returns and the NAV chart |
| `/fundcompare parag flexi vs nifty 50 index` | Two mutual funds side by side, both rebased to 100 over three years |
| `/gold` | Gold in rupees per 10 grams, derived from the dollar price and USD/INR, with a 1-year chart |
| `/goldinr` | Gold in rupees year by year, split into the dollar gold price and the rupee's move |
| `/mfcat [equity\|debt\|hybrid\|etf\|index]` | Every live mutual fund scheme by type and SEBI category, with each category's median 1-year return |
| `/mfdd parag flexi` | A fund's falls from its highs over up to ten years: how deep, when, and how long it took to get back |
| `/mfrank flexi cap [3y]` | All direct plans of one fund category ranked by 1-year (or 3-year) return, from AMFI's own NAVs |
| `/mfrisk flexi cap` | A category's six best 3-year funds by return against volatility and their deepest fall, from daily NAVs |
| `/mfroll parag flexi` | A fund's rolling 1-year and 3-year returns over its history, how often a year lost money, and the spread |
| `/mfsipx parag flexi 10000 3y` | Lump sum vs SIP of the same total on a fund's real NAVs, for every start month in its history |
| `/mfvs parag flexi vs hdfc flexi cap` | Two funds over their shared history: who led in each rolling year and each calendar year, and by how much |
| `/rupeecost 10000` | Rupee-cost averaging on the real Nifty 50: a monthly SIP's average cost vs the index (₹ [months]) · works offline |
| `/sgb` | Sovereign gold bonds on NSE: last traded price against issue price, most traded first |
| `/sgbmap` | Sovereign gold bonds by price against gold, years to maturity and interest yield on today's price |
| `/sipreal parag flexi 10000 5y` | What a monthly SIP in a fund would be worth today, from its actual NAV history, with XIRR |
| `/tergap 25000 15` | Direct vs regular plan: what a yearly cost gap takes from a SIP (sip years [return%] [gap%]) · works offline |

**Global & macro** (30)

| Command | What you get |
|---|---|
| `/assetcorr` | How Nifty, gold, silver, crude, the dollar, the S&P 500 and bitcoin move together, in rupees |
| `/assetquilt` | Calendar-year returns of seven asset classes in rupees, ranked best to worst each year |
| `/bankniftyratio` | Bank Nifty vs Nifty 50 relative leadership & financial weight check |
| `/commodities` | Gold, silver, crude oil, natural gas and copper in dollars with day and 1-month change |
| `/crossasset` | Eight asset classes in rupees over one year: paths on one scale, return vs swing, falls |
| `/crudeinr` | Brent crude priced in rupees per barrel, and whether oil or the rupee moved it |
| `/crypto` | Bitcoin and ether in dollars and rupees with day change and a 1-month line |
| `/dollarpulse` | US dollar index (DXY) against USD/INR: is the rupee's move the dollar's or India's own |
| `/emvsindia` | India (Nifty 50) vs Emerging Markets ETF (EEM) relative strength |
| `/fx` | Rupee against USD, EUR, GBP, JPY, AED and SGD with day and 1-year change |
| `/fxboard` | The rupee's strength against USD, EUR, GBP, JPY, SGD and AED over a year and three months |
| `/gdp` | India real GDP growth by year, the latest value and the 10-year average |
| `/global` | World indices at a glance: last level, day change and a 1-month sparkline for ten markets |
| `/globalcorr` | Nifty 50 1-year return correlation against S&P 500, Nasdaq, Nikkei, Gold & Brent |
| `/globalheat` | Nine world stock indices over 1 week to 2 years as a heat grid, and distance from 1-year highs |
| `/goldsilver` | Gold-to-silver ratio over a year: how many ounces of silver one ounce of gold buys |
| `/indiaworld` | India vs 8 economies on real GDP growth and CPI inflation, World Bank yearly data |
| `/inflation` | India CPI inflation by year, the latest value and the 10-year average |
| `/itfx` | Nifty IT vs USD/INR currency tailwind & tech relative trend |
| `/macroboard` | India's growth, inflation, current account, trade balance and reserves over twenty years |
| `/macroclock IN` | Year-by-year path of growth vs inflation for India or a peer, against its own medians |
| `/metals` | Gold, silver, platinum and copper over a year on one scale, plus the copper-to-gold ratio |
| `/reserves` | India's foreign reserves by year and the months of imports they would pay for |
| `/riskmeter` | Six risk gauges (VIX, dollar, US yield, rupee, gold vs Nifty) against their own 1-year range |
| `/riskon` | Risk-on or risk-off: 1-month moves of Nifty, S&P 500, gold, US VIX and Bitcoin |
| `/sectorcycles` | Cyclicals (Bank Nifty) vs Defensives (Nifty FMCG) risk appetite ratio |
| `/tradebal` | India's current-account and trade balance by year, as % of GDP |
| `/usindia` | India (Nifty 50) vs US (S&P 500) 1-year relative leadership ratio |
| `/yieldcurve` | US Treasury yield curve (3M, 5Y, 10Y, 30Y) now vs a year ago, and the 10Y–3M spread |
| `/yields` | US 10-year yield, 13-week bill yield and the dollar index with 1-year lines |

**Tools** (19)

| Command | What you get |
|---|---|
| `/alert INFY above 1800` | Price alerts checked on the phone after each close: above, below, or a big move — with a notification · works offline |
| `/artifacts compare` | Browse every real-data visual the app can draw, by topic, and when to use each · works offline |
| `/breakeven` | Gain needed to recover from a fall — type a fall % or a stock to use its fall from the 1-year high · works offline |
| `/data` | Models and data on this phone: download 1, 3 or 5 years of NSE history, update or delete · works offline |
| `/debtladder 100000` | Emergency fund as a ladder: instant cash, next-day and slower money (monthly ₹ expenses [months]) · works offline |
| `/deskindex` | Directory of every command on the desk, grouped by what it is for · works offline |
| `/divladder 50000` | Corpus needed for a monthly dividend income at today's real NSE index yields (monthly ₹ [your yield%]) · works offline |
| `/emi 50 lakh 8.5% 20y` | Loan EMI: amount, rate and years → EMI, total interest and the yearly principal-interest split · works offline |
| `/fire 100000` | FIRE corpus for your monthly spend at 25×, 30× and 40×, growing with inflation (monthly ₹ [inflation%]) · works offline |
| `/learn momentum` | Learn a strategy: the idea, why it has worked, when it struggles, how to read it · works offline |
| `/lumpsum 12 lakh 12% 10y` | Lump sum vs SIP: the same total invested at once or monthly, at a given return · works offline |
| `/margincheck 2` | Leverage maths: the fall that wipes out your own money, or triggers a margin call (leverage [maintenance%]) · works offline |
| `/regime80c 2000000` | Old vs new income-tax regime: the deductions at which the old one starts to win (yearly salary ₹) · works offline |
| `/retire 50000 25y 25y 6% 12% 8%` | Retirement corpus: expenses today, years to and in retirement → corpus and the SIP needed · works offline |
| `/sip 10000 12% 15y` | SIP calculator: monthly amount, yearly return and years → corpus, invested and growth · works offline |
| `/stepup 10000 10% 12% 15y` | Step-up SIP: a SIP raised by X% every year, compared with keeping it flat · works offline |
| `/swp 1 crore 80000 8%` | Systematic withdrawal: how long a corpus lasts under a fixed monthly withdrawal · works offline |
| `/sync` | Check and sync all local data packs, NSE history, ontology, Kite cache and live feeds · works offline |
| `/xirr 500000 950000 4` | Yearly return (CAGR) and the return after inflation from: invested, value now, years held · works offline |
<!-- /terminal-commands -->

</details>

### Size and storage

The app ships small. The AI model, market history and the knowledge bank download only on request, straight to the phone, are checked before use, and live in one place: **⋮ → Models & data**. A command that needs one says so, downloads it with a live progress card, then runs what was asked. Installed market history **keeps itself current**: while the chat is open, the phone fetches each trading day's NSE file after 7 pm (by its own clock, in Indian time), fills any gaps on Saturdays, refreshes the stock universe monthly, tidies the database quarterly and rolls the history window yearly. The last and next runs are shown in ⋮ → Models & data. **No computer is needed** for anything; the Mac tools in [`tools/`](tools) are optional, for research.

### The What-If calculator

The side drawer opens it (**What-If calculator**): Move %, vs FD (savings, FD, PPF, gold, Nifty, inflation), in hand after LTCG/STCG, STT and charges, goals, compounding, *agar tab liya hota* regret, and gains in desi units (cutting chais, Bhrigu Express tickets, a plot in Ballia). It runs on a fictional portfolio, entirely offline.

### Install

1. Build the APK from source ([below](#build-from-source)) and install it. [Releases](https://github.com/iprajax/quantonedge/releases) has no APK under this package name.
2. Open the app and tap **⚡ Set up everything** (or type `/setup`): the AI model (2.6 GB, on Wi-Fi), three years of NSE history and the knowledge bank download at once; Web and Kite are ticked only if wanted. Commands work even before the AI arrives.
3. Ask **"What should I do today?"**

### How it works

```
 question ──► router ──► one command ────────────────────┐
              │   └───► planner: 3-5 steps, chained ─────┤
              │                                           ▼
              │          tools, all run on the phone: the NSE history engine (regime, patterns,
              │          backtests) · calculators · knowledge bank · Kite MCP (read-only, opt-in)
              │          · web lookups (opt-in, topic words only)
              │                                           │
              └───► Gemma 4 E2B on the phone ◄── cards ◄──┘   numbers checked against the tools
                                                  │
                        reply: cards · takeaway · next steps to tap · "How this was made"
```

Everything in that picture runs on the phone. The router, planner, engine and explanations are plain, unit-tested Kotlin; the model only writes text around tool results, and any figure it writes that is not in a result is removed.

## How the repository is laid out

```text
quantonedge/
├── app/                     # Android app (Kotlin, LiteRT-LM Gemma 4)
│   └── src/main/assets/viz/ # The offline chart engines, shared with web/
├── web/                     # Browser app (React, TypeScript, Vite), no backend
│   ├── src/                 # Chat, terminal engine, on-device AI, web search
│   ├── public/data/         # Market data files the page loads
│   └── README.md            # Developing, testing, refreshing data and publishing
├── scripts/kp/              # Builds the browser app's data files; the timer that starts the data job
├── .github/workflows/       # CI, and the job that rebuilds the market data
├── tools/                   # Optional Mac research tools
└── docs/                    # The project page (GitHub Pages) and the What-If calculator
```

## Build from source

```bash
git clone https://github.com/iprajax/quantonedge.git && cd quantonedge

# Android
./gradlew testDebugUnitTest lintDebug   # 800+ tests: every visual against recorded real data, privacy guards, maths
node docs/whatif.test.mjs              # the project page's calculator matches the app's maths
./gradlew assembleDebug                 # app/build/outputs/apk/debug/app-debug.apk

# Browser
cd web && npm ci && npm test && npm run build
```

The Android build requires JDK 17 and Android SDK 36; the browser app and the calculator check run on Node 24 in CI. Release signing reads `KP_KEYSTORE`, `KP_KEYSTORE_PASSWORD`, `KP_KEY_ALIAS`, `KP_KEY_PASSWORD` from the environment; keys never live in the repo. Without them `assembleRelease` builds an unsigned APK.

[ARCHITECTURE.md](ARCHITECTURE.md) explains how the code fits together. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to add a command or a visual, and the rules every change must keep.

## FAQ

**Is this investment advice?** No. Both apps show what the data and each rule say, and suggest what to look at, never what to buy or sell. QuantOnEdge is not a SEBI-registered adviser; backtests ignore costs and taxes, and past results do not promise future ones.

**How fresh are the prices on the website?** They are closing prices. The first screen states their day and the time the data was last rebuilt, and says so when a later trading day has closed.

**Does the website need an AI model or a fast graphics chip?** No. Every command works without a model. Most of the models need a browser with WebGPU.

**Does anything asked in the Android app leave the phone?** No. The AI runs on the phone. The only network use is what the user switches on (table above), and it never includes holdings, amounts, questions or chat.

**Does the Android app need a computer or a server?** No. Everything runs on the phone.

**Which AI model does the Android app use, and how big is it?** Gemma 4 E2B (Apache-2.0) via Google's LiteRT-LM: a 2.6 GB download, about 0.8 GB of RAM on the GPU. ⋮ → Models & data deletes it.

**Does the Android app read the screen or other apps?** No. It has no Accessibility service; holdings come only from the read-only Kite connection.

**Where do the Android app's prices come from?** The phone's own copy of NSE's daily files, adjusted for corporate actions from NSE's records, plus public exchange, regulator and open-data feeds when Web is on. Each card's **How this was made** names its source and how fresh it is.

**Is QuantOnEdge made by Zerodha?** No. It is an independent, open-source project. The Android app's Kite connection uses Zerodha's official, public Kite MCP, read-only.

**Is it on the Play Store?** No.

## Disclaimer

Educational only: not investment, tax or financial advice. Projections and backtests are hypothetical; markets can go down as well as up. "Zerodha" and "Kite" are trademarks of Zerodha Broking Ltd., used only to describe compatibility; this project is not affiliated with or endorsed by Zerodha.

## Credits

The Android app's colours follow Kite's dark theme. Strategy-screen thresholds are counted from public screens on [screener.in](https://www.screener.in/screens/), each credited by link in the knowledge bank.

## License

[MIT](LICENSE). Bundled and downloaded components keep their own licences: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
