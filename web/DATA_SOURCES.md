# Free data sources a browser can read

What QuantOnEdge can add without a backend, and what it cannot. Checked on **18 Dec 2026**.

**How each was checked.** One GET per URL with an `Origin` header from a neutral domain; a source is browser-readable only if the answer carried `Access-Control-Allow-Origin` (`*`, or the origin echoed back). The five publisher feeds were also fetched from the running app in Chrome. A source with no such header works from a script (the GitHub Action that builds `public/data/`) but not from the page.

Re-test before wiring anything: these are other people's servers and the headers can change.

## 0. Where the prices come from

Two scripts in `scripts/kp/` write the price files. Both read only official daily files, and neither runs in the browser.

| Script | Does | Runs |
|---|---|---|
| `build-web-data.py` | Adds each new session, changed stock codes, new listings, splits and the day's feeds to the stored files | GitHub Action: weekdays at about 7:13 pm IST, and every night at about 9:47 pm IST. GitHub often starts a job late |
| `build-universe-3y.py` | Builds the whole price history again from the original files. About 2,300 downloads; `QOE_NSE_FILES=<folder>` keeps them for the next run | By hand, when the history itself has to be corrected |

| Source (`nsearchives.nseindia.com` unless given) | Gives |
|---|---|
| `products/content/sec_bhavdata_full_DDMMYYYY.csv` | Every NSE stock's close, previous close, volume, value and delivery |
| `content/indices/ind_close_all_DDMMYYYY.csv` | Index closes, P/E, P/B and dividend yield |
| `archives/equities/bhavcopy/pr/PRDDMMYY.zip` | Corporate actions, board meetings, announcements, and each company's shares and face value |
| `nseindia.com/api/corporates-corporateActions` | Splits, bonuses, demergers, rights and dividends |
| `content/equities/symbolchange.csv`, `namechange.csv` | Old codes and names, so a renamed stock keeps its history |
| `content/equities/EQUITY_L.csv`, `eq_etfseclist.csv`, `emerge/corporates/content/SME_EQUITY_L.csv` | Names and ISINs of companies, funds and SME companies |
| `content/indices/ind_*list.csv` | Members of the Nifty 500, its industries and the main indices |
| `portal.amfiindia.com/spages/NAVAll.txt` | Fund values, and the full names of exchange-traded funds |
| `bseindia.com` daily BhavCopy | Stocks listed only on BSE |

What the prices are and are not:

- **Every session is there**, including the weekend ones (Budget day, Diwali trading, disaster-recovery drills). The scripts ask for every calendar day.
- **Adjusted** for splits, bonuses, share consolidations and demergers. `corporate_actions.json` lists each one with its ratio. A consolidation is in no NSE list; it is read from the face value NSE publishes each day.
- **Not adjusted** for dividends and rights issues. A one-day rise of more than 40% or fall of more than 30% that remains is listed there under `steps` with its reason. `restarted` lists companies that came back from a long suspension with a different number of shares; their older prices are left out.
- If a source does not answer, the daily job keeps what is stored and tries again at the next run. The full rebuild stops and writes nothing.

## 1. In the app now

| Source | Gives | Reached | Search words sent |
|---|---|---|---|
| CNBC TV18 feeds — `/commonfeeds/v1/cne/rss/{market,economy,business}.xml` | 200 articles each with a 150–240 character summary, minutes old | Directly (`*`) | **None.** Downloaded whole, searched on the device |
| News18 business feed — `/commonfeeds/v1/eng/rss/business.xml` | Same shape | Directly (`*`) | None |
| Firstpost business feed — `/commonfeeds/v1/mfp/rss/business.xml` | Same shape | Directly (`*`) | None |
| PIB, RBI, SEBI releases | The announcement itself, as fresh as the last data build | From `live_feeds.json` (built by the GitHub Action) | **None.** No request at all |
| Bing News search | Dated articles with a line of text | Through `api.rss2json.com` | Cleaned words |
| Google News search | Dated headlines (no text) | Through `api.rss2json.com` | Cleaned words |
| Wikipedia search | Background | Directly (`origin=*`) | Cleaned words |
| DuckDuckGo instant answers | Abstract and facts for a name | Directly | Cleaned words |

The five feeds are about 215 KB each (about 44 KB compressed) and took 0.4–0.5 s together from a cold cache in Chrome. Code: `src/core/newsFeeds.ts`.

## 2. Browser-readable, not wired yet

Ranked by what they would add to the analysis.

| # | Source | Gives | Endpoint checked | Header seen |
|---|---|---|---|---|
| 1 | **BIS central bank policy rates** | India's policy (repo) rate, official, daily series | `stats.bis.org/api/v2/data/dataflow/BIS/WS_CBPOL/1.0/D.IN?lastNObservations=3&format=csv` | origin echoed |
| 2 | **Currency API on jsDelivr** | Daily FX for every pair, and gold (XAU) in INR | `cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/xau.min.json` | `*` |
| 3 | **gold-api.com** | Spot gold in USD | `api.gold-api.com/price/XAU` | `*` |
| 4 | **Frankfurter** / **open.er-api.com** | USD-INR and other reference rates | `api.frankfurter.dev/v1/latest?base=USD&symbols=INR`, `open.er-api.com/v6/latest/USD` | `*` |
| 5 | **Wikipedia current-events portal** | A dated list of world events, one page per day | `en.wikipedia.org/w/api.php?action=parse&page=Portal:Current_events/2026_December_17&prop=wikitext&format=json&origin=*` | `*` |
| 6 | **data.gov.in** | Government datasets (mandi prices and many more) | `api.data.gov.in/resource/<id>?api-key=…&format=json` | `*` (needs a free key; the public sample key answered) |
| 7 | **DBnomics** | IMF World Economic Outlook and other macro series, one API | `api.db.nomics.world/v22/series/IMF/WEO:2024-10/IND.NGDP_RPCH.pcent_change?observations=1` | origin echoed |
| 8 | **Open-Meteo** forecast and archive | Rainfall by place and date — a monsoon read for agri, FMCG, two-wheelers | `api.open-meteo.com/v1/forecast?…&daily=precipitation_sum`, `archive-api.open-meteo.com/v1/archive?…` | `*` |
| 9 | **NY Fed** / **US Treasury fiscal data** / **ECB** | Fed funds rate, US rates, EUR-INR | `markets.newyorkfed.org/api/rates/unsecured/effr/last/1.json`, `api.fiscaldata.treasury.gov/…`, `data-api.ecb.europa.eu/service/data/EXR/D.INR.EUR.SP00.A` | echoed / `*` / `*` |
| 10 | **mfapi.in** fund search | Mutual fund scheme lookup | `api.mfapi.in/mf/search?q=nifty` | `*` — but `/mf/{code}/latest` answered **without** the header |
| 11 | **Wikimedia page views** | What people are reading — an attention signal | `wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia/all-access/2026/12/16` | `*` |
| 12 | **Wikidata SPARQL** | Structured company facts (listing, parent, founders) | `query.wikidata.org/sparql?format=json&query=…` | `*` |
| 13 | **Our World in Data**, **OECD SDMX** | Long-run country series | `ourworldindata.org/grapher/<chart>.csv?…`, `sdmx.oecd.org/public/rest/…` | `*` / echoed |
| 14 | **CoinGecko**, **Binance** | Crypto in INR / USDT | `api.coingecko.com/api/v3/simple/price?…`, `api.binance.com/api/v3/ticker/price?…` | `*` |
| 15 | **GitHub raw / jsDelivr** | Any public CSV or JSON in a repository — the cheapest way to host our own derived data | `raw.githubusercontent.com/…`, `cdn.jsdelivr.net/gh/…` | `*` |
| 16 | **Alpha Vantage** | US quotes and more | `alphavantage.co/query?…&apikey=demo` | `*` (needs a key; the free one is rate-limited) |

Not recommended although it works: **Jina reader** (`r.jina.ai/<url>`, origin echoed). It returns the text of any page, but it is a third party that would see every article a person opens.

**World Bank** (`api.worldbank.org/v2/country/IN/indicator/…`) answered with the header once and then gave no answer on three later tries from this network. Re-test from another network before relying on it.

## 2a. Government data: data.gov.in and the ministries

**data.gov.in is browser-readable** (`Access-Control-Allow-Origin: *`), both its catalogue and every dataset tried.

- Catalogue: `api.data.gov.in/lists?format=json&filters[org]=<ministry>&sort[updated]=desc&api-key=…` — 289,676 API datasets, filterable by ministry.
- Rows: `api.data.gov.in/resource/<id>?format=json&filters[<field>]=…&limit=…&api-key=…`.
- **The key.** The public sample key answers, but returns 10 rows a call whatever `limit` asks. A free personal key lifts that; a key placed in the page is visible to anyone, so the place for it is the GitHub Action (as a repository secret), shipping the result as static JSON.
- **The "updated" date is not the data's date.** The Wholesale Price Index dataset was stamped 18 Dec 2026 and its newest column is October 2023. The last period below was read from the rows.

| Dataset (ministry) | Resource id | Newest period in the rows | Use |
|---|---|---|---|
| Monthly consumption of petroleum products (Petroleum) | `7b624b4a-1456-4945-80d0-dfb5e40ddcff` | Nov 2026 | Fuel demand — oil marketing, paints, aviation |
| Monthly crude oil processed / products made by refineries (Petroleum) | `8d3b6596-b09e-4077-aebf-425193185a5b`, `8b75d7c2-814b-4eb2-9698-c96d69e5f128` | Oct 2026 | Refiners |
| Monthly indigenous crude oil production (Petroleum) | `7932c3ed-c88d-4e0c-bc39-17e3e3170483` | Oct 2026 | Upstream oil |
| Daily mandi prices (Agriculture) | `9ef84268-d588-465a-a308-a864a43d0070` | 18 Dec 2026 (same day) | Food prices — FMCG, agri inputs |
| Vehicle count by state, RTO and maker (Road Transport) | `e2d336da-6bc9-4199-9a08-f1dffda51b6b` | Snapshot, stamped 28 Nov 2026; rows carry no date | Auto makers' registered base (221,044 rows) |
| FDI equity inflows by sector (Commerce, DPIIT) | `e1c37ff8-df5a-43b8-bca2-f77ba6d2ac58` | To 30 Sep 2025 | Which sectors foreign money enters |
| National accounts (MoSPI) | `44842dc8-955c-4bf4-bb39-75219affd568` | Stamped 2 Dec 2026; period not checked | GDP and value added by industry |
| Daily FCI stock (Food) | `60eed46c-190a-45e1-9807-c5b37f960fff` | Stamped 17 Dec 2026; first rows are from 2011, newest not checked | Grain stocks |
| Steel production, consumption, import, export (Steel) | `829137af-5e90-4400-bffe-5d65b66e5956` | Feb 2025 — stale | — |
| Wholesale Price Index, monthly (Commerce) | `239ac3d0-f08d-40d0-b03c-9b7a426a62d5` | Oct 2023 — stale | — |

Ministries with nothing current on data.gov.in when checked: Finance (budget tables to 2023-24), Power (to early 2024), Railways (to 2013-14), Coal (2022), Textiles, New and Renewable Energy (2022), Corporate Affairs (2021 apart from a company master list). Heavy Industries, Electronics and IT, and the Reserve Bank list no API datasets there.

**Ministry websites themselves give a browser nothing.** 25 were tried for a feed or a content API (Commerce, DGFT, DPIIT, Finance, Economic Affairs, Power, Renewable Energy, Steel, Coal, Mines, Textiles, Pharmaceuticals, Chemicals, Fertilizers, Heavy Industries, Food Processing, Petroleum, Agriculture, Telecom, Electronics and IT, Housing, Road Transport, Civil Aviation, MSME, Invest India): every one returned a web page, a 404 or no answer. The same for the trade statistics site (`tradestat.commerce.gov.in`), the commerce dashboard, NIRYAT, the Budget site, CBIC, the GST Council, PPAC and the RBI database. NITI Aayog's data platform API answers a script but without the browser header.

**So ministry announcements come through PIB**, which carries every ministry's releases. A ministry-wise list works from the data build: a Google News search such as `"Ministry of Commerce" site:pib.gov.in when:14d` returned a full dated feed. (Through the rss2json reader the same search hit that reader's daily limit — one more reason to keep it in the build.)

## 3. Readable only through the rss2json reader

No header of their own, but `api.rss2json.com` (already used by the app) fetches them and adds one. The reader sees the feed URL, which for a search feed contains the search words. It also rate-limits Google feeds now and then.

| Source | Feed |
|---|---|
| **PIB press releases** (government announcements, schemes, cabinet decisions) | `pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3` |
| **PIB by topic** | Google News search with `site:pib.gov.in`, e.g. `PLI scheme site:pib.gov.in` |
| **RBI press releases** | `rbi.org.in/pressreleases_rss.xml` |
| **SEBI** | `sebi.gov.in/sebirss.xml` |
| **Economic Times** markets and economy | `economictimes.indiatimes.com/…/rssfeeds/<id>.cms` |

## 4. No browser access — only from the data build

These answered, but without the header. They can feed `scripts/kp/build-web-data.py` (the GitHub Action), which writes static JSON the page then loads.

Yahoo chart (`query1.finance.yahoo.com/v8/finance/chart/…`) · NSE archives (`nsearchives.nseindia.com`) · direct RSS of PIB, RBI, SEBI, Economic Times, Mint, Business Standard, Indian Express, NDTV Profit, Business Today · World Bank WITS trade statistics · UN Comtrade preview · Bing News and Google News RSS without the reader · mfapi.in latest NAV.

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

## 6. What to add next

1. **BIS policy rate** as the official figure for "what is the repo rate", beside the news count the card shows today. One small CSV, no key.
2. **Gold and USD-INR** from the currency API: two numbers people ask for daily, no key, served from a CDN.
3. ~~PIB, RBI and SEBI releases into the data build~~ — **done 18 Dec 2026.** `scripts/kp/build-web-data.py` writes them to `live_feeds.json` under `official`; the search reads them on the device as "Official releases" and makes no request for them. PIB's own feed turned out to be undated and not in English when fetched by a script, so PIB releases come from a Google News search limited to `pib.gov.in` over the last 7 days (titles and dates, no summary; links go through Google News).
4. **Wikipedia current-events portal** as a second, dated event list for the suggestions.
5. **Open-Meteo rainfall** for a monsoon line in sector views — only once a view needs it.

6. ~~data.gov.in series in the data build~~ — **done 18 Dec 2026** for petroleum consumption, crude processed by refinery company, FDI by sector and vehicles by maker (`gov_series.json`; key from the `DATA_GOV_IN_KEY` secret). Mandi prices are not in yet.
7. **Ministry-wise PIB lists in the data build** (Commerce, Finance, Petroleum, Power, Railways, Heavy Industries) using the search above.

Each new browser source needs: its host in the search module's allow-list, a recorded real response under `src/core/__fixtures__/web/`, and a line in the "what was sent" note on the card.
