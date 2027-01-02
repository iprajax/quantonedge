# Data sources of the browser app

Where the figures on [prajax.com/quantonedge](https://prajax.com/quantonedge/) come from, when they are rebuilt, and which other free sources a browser can and cannot read. The site has no backend: a source is read either by the scheduled data build, which writes static files, or by the visitor's browser directly.

## Where the prices come from

Three scripts in `scripts/kp/` write the price files. They read only official daily files, and none runs in the browser.

| Script | Does | Runs |
|---|---|---|
| `build-web-data.py` | Adds each missing session, changed stock codes, listings, splits and the day's feeds to the stored files | The GitHub job `web-data.yml`, at the times below |
| `build-universe-3y.py` | Builds the whole price history again from the original files. About 2,300 downloads; `QOE_NSE_FILES=<folder>` keeps them for the next run | By hand, when the history itself has to be corrected |
| `build-details-3y.py` | Builds the candles, index days, dividends and price-band counts again from the files kept in that folder | By hand, after the one above |

| Source (`nsearchives.nseindia.com` unless given) | Gives |
|---|---|
| `products/content/sec_bhavdata_full_DDMMYYYY.csv` | Every NSE stock's open, high, low, close, previous close, volume, value, number of trades and delivery |
| `content/indices/ind_close_all_DDMMYYYY.csv` | Each index's open, high, low, close, P/E, P/B and dividend yield |
| `archives/equities/bhavcopy/pr/PRDDMMYY.zip` | Dividends and other corporate actions, board meetings, announcements, stocks that touched a price band, and each company's shares and face value |
| `nseindia.com/api/corporates-corporateActions` | Splits, bonuses, demergers, rights and dividends |
| `content/equities/symbolchange.csv`, `namechange.csv` | Old codes and names, so a renamed stock keeps its history |
| `content/equities/EQUITY_L.csv`, `eq_etfseclist.csv`, `emerge/corporates/content/SME_EQUITY_L.csv` | Names and ISINs of companies, funds and SME companies |
| `content/indices/ind_*list.csv` | Members of the Nifty 500, its industries and the main indices |
| `content/equities/sec_list.csv`, `eq_band_changes_DDMMYYYY.csv` | How far each stock may move in a day (its price band), and the bands changed that day |
| `content/equities/mrg_trading_DDMMYY.zip` | Shares held with money lent by brokers, by stock and in all |
| `archives/nsccl/mwpl/combineoi_DDMMYYYY.zip` | Open futures and options of each stock against its limit, from 1 January 2027 |
| `archives/nsccl/var/C_VAR1_DDMMYYYY_6.DAT` | The margin NSE Clearing asks for each stock |
| `archives/equities/shortSelling/shortselling_DDMMYYYY.csv` | Shares sold short, as brokers reported them |
| `nseindia.com/api/reportASM`, `reportGSM`, `reportESM` | Stocks under additional, graded and enhanced surveillance, with their stage |
| `nseindia.com/api/market-data-pre-open` | The opening auction of 9:00 to 9:08 am |
| `portal.amfiindia.com/spages/NAVAll.txt` | Fund values, and the full names of exchange-traded funds |
| `bseindia.com` daily BhavCopy | Stocks listed only on BSE |

What the prices are and are not:

- **Every session is there**, including the weekend ones (Budget day, Diwali trading, disaster-recovery drills). The scripts ask for every calendar day.
- **Adjusted** for splits, bonuses, share consolidations and demergers. `corporate_actions.json` lists each one with its ratio. A consolidation is in no NSE list; it is read from the face value NSE publishes each day.
- **Not adjusted** for dividends and rights issues. A one-day rise of more than 40% or fall of more than 30% that remains is listed there under `steps` with its reason. `restarted` lists companies that came back from a long suspension with a different number of shares; their older prices are left out.
- **A day is stored whole or not at all.** The job waits for the next run while NSE's price file is shorter than 90% of the last one, while the index file has not arrived, or while the records that would explain a jump in a price (a split, a bonus) are missing. Each run also reads the newest stored day again and corrects it if NSE has changed its file.
- If a source does not answer, the data job keeps what is stored, names the source under `missing` in `live_feeds.json` and tries again at the next run. The full rebuild stops and writes nothing.

What the site does not hold: shareholding, insider trades by company, earnings-call transcripts, prices of single minutes or hours, overseas index levels and bond yields of today.

### Company results and NSE's daily lists

These files are loaded only when a card needs them. `daily_details.py` and `company_accounts.py` write them and describe every column.

| File under `data/` | Holds | NSE source |
|---|---|---|
| `candles/<year>/<letter + 0-3>.json` | Every stock's daily open, high, low, close, trades, delivery share and price-band touches since December 2023 | The daily price file and bundle above |
| `index_days/<index>.json` | 169 indices: open, high, low, close, P/E, P/B, dividend yield | The daily index file above |
| `company/<letter + 0-3>.json` | Results by quarter: income, costs, profit, and the balance sheet where one was filed | `api/integrated-filing-results` and the filings (XBRL) it links to |
| `day_ranges.json` | The ranges, trades and delivery of the last 61 sessions, which the stock screens read instead of every candle | The candles above |
| `payouts.json`, `meetings.json` | Dividends since December 2023, and board meetings ahead | The daily bundle above |
| `stock_facts.json` | P/E, price band, number of shares | `peDetail/PE_DDMMYY.csv`, `sec_list.csv`, `eq_band_changes_DDMMYYYY.csv`, the daily bundle |
| | Shares bought with borrowed money, short sales, margins | `mrg_trading_DDMMYY.zip`, `shortselling_DDMMYYYY.csv`, `C_VAR1_DDMMYYYY_6.DAT` |
| | Open futures and options against the limit; by session in `limit_days.json` | `combineoi_DDMMYYYY.zip` |
| | Surveillance stages (ASM, GSM, ESM) | `api/reportASM`, `reportGSM`, `reportESM` |
| `market_days.json` | By session: trades, stocks at a price band, margin lending | The files above |
| `pe_months.json` | Each stock's P/E at the end of a month, February 2024 to March 2025 and from January 2027 | The daily bundle, then `PE_DDMMYY.csv` |
| `preopen.json` | The 9:00 to 9:08 opening auction | `api/market-data-pre-open` |

- **Results are as filed.** Each figure keeps the number of its filing. Figures that contradict the rest of the filing, such as rupees typed as lakhs, are left out and marked, never corrected. Consolidated results are used when a company files them, and every card says which it shows.
- **Coverage.** The quarters to June and September 2026 are there for nearly all companies, March 2026 for more than half, earlier ones for a few. New results join with the next run of the job after they are filed.
- **NSE is asked slowly**: one request a second, at most 150 filings a run, and nothing more in that run once it refuses. What is stored then stays under its own date.

### When the files are rebuilt

NSE publishes the day's prices around 7 pm IST, some indices later. The data job runs four times around each trading day:

| IST | Days | Why |
|---|---|---|
| 7:15 pm | Monday to Friday | The first prices of the day |
| 9:15 pm | Monday to Friday | Indices, delivery and deals that came later |
| 12:15 am | Tuesday to Saturday | Files that came late in the evening |
| 10:15 am | Monday to Friday | Overnight news, filings and IPO lists |

Each run builds the files, commits them and uploads them to the site's `data/` folder. The build writes its own time into `data_version.json` (`generatedAt`). `web/scripts/landing-core.mjs` copies it into `landing_core.json`, and the first screen shows it beside the day of the prices, for example "Closing prices of Fri 1 Jan 2027 · data updated 2 Jan 2027, 10:50 am IST". When a later trading day has closed, the line says that the prices are older than the last trading day.

**What starts the job.** A Google Cloud timer runs the workflow `quantonedge-data-timer`, whose source is [`scripts/kp/data-timer.yaml`](../scripts/kp/data-timer.yaml). The workflow reads a GitHub key from Google Secret Manager and asks GitHub to start `web-data.yml` on `main`.

- The key is stored only in Secret Manager, under the name `quantonedge-github-dispatch`. It is not in this repository.
- Its permission is limited to this repository's jobs. It cannot change the code.
- GitHub lets such a key live for a year at most, so it has to be renewed at least once a year. After it expires the timer's calls are refused and only the backup below is left.

**The backup.** `web-data.yml` also carries GitHub's own schedule: 7:13 pm IST on weekdays and 9:47 pm IST every day, which covers the few weekend sessions. GitHub may start these runs hours late.

## 1. What the browser reads

How browser access was checked: one GET per URL with an `Origin` header from a neutral domain. A source is browser-readable only if the answer carries `Access-Control-Allow-Origin` (`*`, or the origin echoed back). The checks in sections 1 to 5 date from **18 Dec 2026**; these are other people's servers, and their headers can change.

| Source | Gives | Reached | Search words sent |
|---|---|---|---|
| CNBC TV18 feeds, `/commonfeeds/v1/cne/rss/{market,economy,business}.xml` | 200 articles each with a 150–240 character summary, minutes old | Directly (`*`) | **None.** Downloaded whole, searched on the device |
| News18 business feed, `/commonfeeds/v1/eng/rss/business.xml` | Same shape | Directly (`*`) | None |
| Firstpost business feed, `/commonfeeds/v1/mfp/rss/business.xml` | Same shape | Directly (`*`) | None |
| Official releases (PIB, RBI, SEBI) | The announcement itself, as fresh as the last data build. An answer names only the bodies whose releases it has | From `live_feeds.json` (built by the GitHub Action) | **None.** No request at all |
| Bing News search | Dated articles with a line of text | Through `api.rss2json.com` | Cleaned words |
| Google News search | Dated headlines (no text) | Through `api.rss2json.com` | Cleaned words |
| Wikipedia search | Background | Directly (`origin=*`) | Cleaned words |
| DuckDuckGo instant answers | Abstract and facts for a name | Directly | Cleaned words |
| open.er-api.com | Dollar, euro, pound and yen rates in rupees | Directly, about every 15 minutes while the terminal is open | None |
| Economic Times, Mint, NDTV Profit and BSE notices | Headlines | Through `api.rss2json.com`, about every 15 minutes while the terminal is open | None |
| mfapi.in | Past values of a mutual fund | Directly: three index funds with the headlines, and the fund a card is about | None; the fund's number is in the address |
| World Bank | India's yearly growth and inflation | From `live_feeds.json`; asked directly only when the file has none | None |
| GitHub raw and jsDelivr copies of `public/data/` | The same data files | Directly, when the site's own copy is behind the last trading day | None |

`/web off` stops all of these. The prices themselves come from the site's own files. mfapi.in sometimes answers without the browser header; the app then keeps the fund values it has.

The five publisher feeds (CNBC TV18, News18, Firstpost) are about 215 KB each, about 44 KB compressed. Code: `src/core/newsFeeds.ts`, `src/core/webSearch.ts`, `src/core/marketRefresher.ts`.

## 2. Browser-readable and not used

Ranked by what they would add to the analysis.

| # | Source | Gives | Endpoint checked | Header seen |
|---|---|---|---|---|
| 1 | **BIS central bank policy rates** | India's policy (repo) rate, official, daily series | `stats.bis.org/api/v2/data/dataflow/BIS/WS_CBPOL/1.0/D.IN?lastNObservations=3&format=csv` | origin echoed |
| 2 | **Currency API on jsDelivr** | Daily FX for every pair, and gold (XAU) in INR | `cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/xau.min.json` | `*` |
| 3 | **gold-api.com** | Spot gold in USD | `api.gold-api.com/price/XAU` | `*` |
| 4 | **Frankfurter** | USD-INR and other reference rates | `api.frankfurter.dev/v1/latest?base=USD&symbols=INR` | `*` |
| 5 | **Wikipedia current-events portal** | A dated list of world events, one page per day | `en.wikipedia.org/w/api.php?action=parse&page=Portal:Current_events/2026_December_17&prop=wikitext&format=json&origin=*` | `*` |
| 6 | **data.gov.in** | Government datasets; the data build reads five of them (section 2a) | `api.data.gov.in/resource/<id>?api-key=…&format=json` | `*` (needs a free key; the public sample key answered) |
| 7 | **DBnomics** | IMF World Economic Outlook and other macro series, one API | `api.db.nomics.world/v22/series/IMF/WEO:2024-10/IND.NGDP_RPCH.pcent_change?observations=1` | origin echoed |
| 8 | **Open-Meteo** forecast and archive | Rainfall by place and date, a monsoon read for agriculture and consumer companies | `api.open-meteo.com/v1/forecast?…&daily=precipitation_sum`, `archive-api.open-meteo.com/v1/archive?…` | `*` |
| 9 | **NY Fed** / **US Treasury fiscal data** / **ECB** | Fed funds rate, US rates, EUR-INR | `markets.newyorkfed.org/api/rates/unsecured/effr/last/1.json`, `api.fiscaldata.treasury.gov/…`, `data-api.ecb.europa.eu/service/data/EXR/D.INR.EUR.SP00.A` | echoed / `*` / `*` |
| 10 | **Wikimedia page views** | What people are reading, an attention signal | `wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia/all-access/2026/12/16` | `*` |
| 11 | **Wikidata SPARQL** | Structured company facts (listing, parent, founders) | `query.wikidata.org/sparql?format=json&query=…` | `*` |
| 12 | **Our World in Data**, **OECD SDMX** | Long-run country series | `ourworldindata.org/grapher/<chart>.csv?…`, `sdmx.oecd.org/public/rest/…` | `*` / echoed |
| 13 | **CoinGecko**, **Binance** | Crypto in INR / USDT | `api.coingecko.com/api/v3/simple/price?…`, `api.binance.com/api/v3/ticker/price?…` | `*` |
| 14 | **GitHub raw / jsDelivr** | Any public CSV or JSON in a repository | `raw.githubusercontent.com/…`, `cdn.jsdelivr.net/gh/…` | `*` |
| 15 | **Alpha Vantage** | US quotes and more | `alphavantage.co/query?…&apikey=demo` | `*` (needs a key; the free one is rate-limited) |

Not recommended although it works: **Jina reader** (`r.jina.ai/<url>`, origin echoed). It returns the text of any page, but it is a third party that would see every article a person opens.

## 2a. Government data: data.gov.in and the ministries

**data.gov.in is browser-readable** (`Access-Control-Allow-Origin: *`), both its catalogue and every dataset tried.

- Catalogue: `api.data.gov.in/lists?format=json&filters[org]=<ministry>&sort[updated]=desc&api-key=…`, with 289,676 API datasets, filterable by ministry.
- Rows: `api.data.gov.in/resource/<id>?format=json&filters[<field>]=…&limit=…&api-key=…`.
- **The key.** The public sample key answers, but returns 10 rows a call whatever `limit` asks. A free personal key lifts that; a key placed in the page would be visible to anyone, so the data build reads it from the repository secret `DATA_GOV_IN_KEY` and ships the result as `gov_series.json`: petroleum consumption, crude processed and produced, foreign investment by sector, and vehicles by maker.
- **The "updated" date is not the data's date.** The Wholesale Price Index dataset was stamped 18 Dec 2026 and its newest column is October 2023. The last period below was read from the rows.

| Dataset (ministry) | Resource id | Newest period in the rows on 18 Dec 2026 | Use |
|---|---|---|---|
| Monthly consumption of petroleum products (Petroleum) | `7b624b4a-1456-4945-80d0-dfb5e40ddcff` | Nov 2026 | Fuel demand: oil marketing, paints, aviation |
| Monthly crude oil processed / products made by refineries (Petroleum) | `8d3b6596-b09e-4077-aebf-425193185a5b`, `8b75d7c2-814b-4eb2-9698-c96d69e5f128` | Oct 2026 | Refiners |
| Monthly indigenous crude oil production (Petroleum) | `7932c3ed-c88d-4e0c-bc39-17e3e3170483` | Oct 2026 | Upstream oil |
| Daily mandi prices (Agriculture) | `9ef84268-d588-465a-a308-a864a43d0070` | 18 Dec 2026 (same day) | Food prices: consumer goods, farm inputs. Not used |
| Vehicle count by state, RTO and maker (Road Transport) | `e2d336da-6bc9-4199-9a08-f1dffda51b6b` | Snapshot, stamped 28 Nov 2026; rows carry no date | Auto makers' registered base (221,044 rows) |
| FDI equity inflows by sector (Commerce, DPIIT) | `e1c37ff8-df5a-43b8-bca2-f77ba6d2ac58` | To 30 Sep 2025 | Which sectors foreign money enters |
| National accounts (MoSPI) | `44842dc8-955c-4bf4-bb39-75219affd568` | Stamped 2 Dec 2026; period not checked | GDP and value added by industry |
| Daily FCI stock (Food) | `60eed46c-190a-45e1-9807-c5b37f960fff` | Stamped 17 Dec 2026; first rows are from 2011, newest not checked | Grain stocks |
| Steel production, consumption, import, export (Steel) | `829137af-5e90-4400-bffe-5d65b66e5956` | Feb 2025, stale | Not used |
| Wholesale Price Index, monthly (Commerce) | `239ac3d0-f08d-40d0-b03c-9b7a426a62d5` | Oct 2023, stale | Not used |

Ministries with nothing current on data.gov.in when checked: Finance (budget tables to 2023-24), Power (to early 2024), Railways (to 2013-14), Coal (2022), Textiles, New and Renewable Energy (2022), Corporate Affairs (2021 apart from a company master list). Heavy Industries, Electronics and IT, and the Reserve Bank list no API datasets there.

**Ministry websites themselves give a browser nothing.** 25 were tried for a feed or a content API (Commerce, DGFT, DPIIT, Finance, Economic Affairs, Power, Renewable Energy, Steel, Coal, Mines, Textiles, Pharmaceuticals, Chemicals, Fertilizers, Heavy Industries, Food Processing, Petroleum, Agriculture, Telecom, Electronics and IT, Housing, Road Transport, Civil Aviation, MSME, Invest India): every one returned a web page, a 404 or no answer. The same for the trade statistics site (`tradestat.commerce.gov.in`), the commerce dashboard, NIRYAT, the Budget site, CBIC, the GST Council, PPAC and the RBI database. NITI Aayog's data platform API answers a script but without the browser header.

**So ministry announcements come through PIB**, which carries every ministry's releases. A ministry-wise list works from the data build: a Google News search such as `"Ministry of Commerce" site:pib.gov.in when:14d` returned a full dated feed. (Through the rss2json reader the same search hit that reader's daily limit.)

## 3. Readable only through the rss2json reader

No header of their own, but `api.rss2json.com` fetches them and adds one. The reader sees the feed URL, which for a search feed contains the search words. It also rate-limits Google feeds now and then.

| Source | Feed |
|---|---|
| **PIB press releases** (government announcements, schemes, cabinet decisions) | `pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3` |
| **PIB by topic** | Google News search with `site:pib.gov.in`, e.g. `PLI scheme site:pib.gov.in` |
| **SEBI** | `sebi.gov.in/sebirss.xml` |
| **Economic Times** markets and economy (read by the app) | `economictimes.indiatimes.com/…/rssfeeds/<id>.cms` |

## 4. No browser access, only from the data build

These answer a script, but without the header. `scripts/kp/build-web-data.py` can read them and write static JSON that the page then loads; it uses NSE, PIB, RBI, SEBI, Economic Times, Mint, NDTV Profit, BusinessLine, CNBC-TV18, AMFI and the World Bank.

Yahoo chart (`query1.finance.yahoo.com/v8/finance/chart/…`) · NSE archives (`nsearchives.nseindia.com`) · direct RSS of PIB, SEBI, Economic Times, Mint, Business Standard, Indian Express, NDTV Profit, Business Today · World Bank WITS trade statistics · UN Comtrade preview · Bing News and Google News RSS without the reader.

## 5. Checked and ruled out

| Source | Result |
|---|---|
| Moneycontrol RSS | Readable (`*`) but stale: the newest item was from April 2024 |
| MoSPI API (`api.mospi.gov.in`) | 403 "CORS blocked"; official CPI/WPI API exists but needs sign-up |
| IMF DataMapper | 403 |
| NSE live API (`nseindia.com/api`) | No answer |
| AMFI `NAVAll.txt` | No answer |
| Financial Express feed | Returned an HTML page, not a feed |
| Zee Business feed | 403 |
| Hindu BusinessLine, The Hindu business feeds | No answer |
| GDELT | 429, one request every 5 seconds; header not confirmed |
| Stooq | 404 · goldprice.org 403 · metals.live 403 · Reddit 403 |
| myScheme | 401 |
| FRED | Needs a key |
| Trading Economics guest login | Discontinued (410) |
| Nager public holidays | No data for India (204) |
| allorigins, codetabs, corsproxy.io (open proxies) | 522, 521, 403 |

## 6. Official releases and search feeds in the build

PIB's own feed is undated and not in English when a script fetches it, so PIB releases come from a Google News search limited to `pib.gov.in` over the last 7 days: titles and dates, no summary, with links that go through Google News. SEBI releases come from its own feed. RBI's feed addresses lead to its home page since it changed its website, so its releases come from `services.rbi.org.in/content/api/v1/listing/items`, the list its own press-release page reads: titles and dates, no summary. They are stored in `live_feeds.json` under `official`, and a search reads them on the device without a request.

A browser source is added with its host in the search module's allow-list, a recorded real response under `src/core/__fixtures__/web/`, a line in the "what was sent" note on the card, and a row in [PRIVACY.md](../PRIVACY.md#the-browser-app).
