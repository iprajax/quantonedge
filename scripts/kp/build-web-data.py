#!/usr/bin/env python3
"""
Zero-backend static public market feed builder for QuantOnEdge Web (https://prajax.com/quantonedge/).
Fetches public, no-login Indian market feeds (NSE Archives CSV/RSS, BSE Notices, SEBI, AMFI NAVs,
NiftyIndices, World Bank India GDP/CPI, 5 Indian business RSS wires) and writes a single compact
static JSON bundle (`web/public/data/live_feeds.json`). When a source does not answer, its last real items are kept under
their own dates and the source is named in `missing`; test data is never used.
Never handles or touches any user data.
"""
import concurrent.futures
import csv
import datetime
import email.utils
import html
import io
import json
import os
import re
import subprocess
import sys
import statistics
import time
import traceback
import xml.etree.ElementTree as ET
from pathlib import Path

import company_accounts
import corporate_actions as ca
import daily_details
import nse_files as nse
import stock_directory
import stored_prices as store
from stored_prices import DATA_DIR, read_json, write_json

OUT = DATA_DIR / "live_feeds.json"
OPTIONS_PATH = DATA_DIR / "options.json"
NSE_API = "https://www.nseindia.com/api"
IST = nse.IST

RSS_FEEDS = [
    ("Economic Times", "https://economictimes.indiatimes.com/markets/stocks/news/rssfeeds/2146843.cms"),
    ("Mint", "https://www.livemint.com/rss/markets"),
    ("NDTV Profit", "https://feeds.feedburner.com/ndtvprofit-latest"),
    ("BusinessLine", "https://www.thehindubusinessline.com/markets/feeder/default.rss"),
    ("CNBC-TV18", "https://www.cnbctv18.com/commonfeeds/v1/cne/rss/market.xml"),
]

NSE_RSS = [
    ("NSE Filing", "https://nsearchives.nseindia.com/content/RSS/Online_announcements.xml"),
    ("Corporate Action", "https://nsearchives.nseindia.com/content/RSS/Corporate_action.xml"),
    ("Board Meeting", "https://nsearchives.nseindia.com/content/RSS/Board_Meetings.xml"),
    ("Insider Trade", "https://nsearchives.nseindia.com/content/RSS/Insider_Trading.xml"),
    ("NSE Results", "https://nsearchives.nseindia.com/content/RSS/Financial_Results.xml"),
    ("NSE Circular", "https://nsearchives.nseindia.com/content/RSS/Circulars.xml"),
    ("BSE Notice", "https://www.bseindia.com/data/xml/notices.xml"),
]

# Official releases. None of these answers a browser directly (no CORS header), so they are fetched here and shipped
# as static JSON. RBI's feed addresses lead to its home page since it changed its website, so its releases come from the list
# its own page reads. PIB's own feed is undated and not in English, so its releases come from a news search limited to
# pib.gov.in over the last 7 days.
OFFICIAL_FEEDS = [
    ("RBI", "https://services.rbi.org.in/content/api/v1/listing/items?page=1&per_page=40&sort=newest&content_type=press_releases&lang=en", 40),
    ("SEBI", "https://www.sebi.gov.in/sebirss.xml", 40),
    ("PIB", "https://news.google.com/rss/search?q=site%3Apib.gov.in+when%3A7d&hl=en-IN&gl=IN&ceid=IN:en", 100),
]


def iso_date(raw: str) -> str:
    """
    RFC-822 ("Thu, 17 Dec 2026 19:00:00"), SEBI's "17 Dec, 2026 +0530" or NSE's "17-Dec-2026 19:00:00" → ISO 8601. A time
    without a zone is Indian time. A date alone stays a date.
    """
    raw = (raw or "").strip()
    if not raw or re.fullmatch(r"\d{4}-\d\d-\d\d(T.*Z)?", raw):
        return raw
    m = re.fullmatch(r"(\d{1,2}-\w{3}-\d{4})(?: (\d\d:\d\d(?::\d\d)?))?", raw)
    if m and not m[2]:
        return nse.day_of(m[1])
    try:
        d = datetime.datetime.fromisoformat(f"{nse.day_of(m[1])}T{m[2]}") if m else email.utils.parsedate_to_datetime(raw)
    except Exception:
        d = None
    if d is None:
        m = re.match(r"(\d{1,2}) (\w{3}),? (\d{4})", raw)
        if not m:
            return ""
        try:
            d = datetime.datetime.strptime(" ".join(m.groups()), "%d %b %Y")
        except ValueError:
            return ""
    if d.tzinfo is None:
        d = d.replace(tzinfo=IST)
    return d.astimezone(datetime.timezone.utc).isoformat().replace("+00:00", "Z")


def parse_rbi(text: str, limit: int) -> list[dict]:
    try:
        items = json.loads(text)["items"]
    except (ValueError, KeyError, TypeError):
        return []
    seen, out = set(), []
    for it in items[:limit]:
        title, day = clean_html(it.get("title") or ""), str(it.get("date_iso") or "")
        # The same release is sometimes listed twice under two numbers.
        if not title or not it.get("slug") or (title, day[:10]) in seen:
            continue
        seen.add((title, day[:10]))
        try:
            when = datetime.datetime.fromisoformat(day).replace(tzinfo=IST).astimezone(datetime.timezone.utc).isoformat().replace("+00:00", "Z")
        except ValueError:
            when = ""
        out.append({"title": title[:200], "link": f"https://www.rbi.org.in/{it['slug'].lstrip('/')}", "source": "RBI", "pubDate": when, "summary": ""})
    return out


def parse_official(xml_text: str, source: str, limit: int) -> list[dict]:
    if source == "RBI":
        return parse_rbi(xml_text, limit)
    out = []
    if not xml_text.strip():
        return out
    try:
        root = ET.fromstring(xml_text.strip())
    except Exception:
        return out
    seen = set()
    for item in root.findall(".//item")[:limit]:
        title = clean_html(item.findtext("title") or "")
        link = (item.findtext("link") or "").strip()
        if source == "PIB":
            title = re.sub(r"\s+-\s+(?:Press Information Bureau|PIB)$", "", title)
            desc = ""
        else:
            desc = clean_html(item.findtext("description") or "")
            if desc.lower().startswith(title[:36].lower()):
                desc = ""
        key = re.sub(r"[^a-z0-9]+", " ", title.lower()).strip()
        if title and link.startswith("https://") and key not in seen:
            seen.add(key)
            out.append({"title": title[:200], "link": link, "source": source, "pubDate": iso_date(item.findtext("pubDate") or ""), "summary": desc[:280]})
    return out


def fetch_text(url: str, timeout: int = 8) -> str:
    return nse.text_of(nse.fetch_bytes(url, (timeout,)))


def clean_html(s: str) -> str:
    if not s:
        return ""
    s = s.replace("<![CDATA[", "").replace("]]>", "")
    s = re.sub(r"<[^>]+>", " ", html.unescape(html.unescape(s)))  # some feeds escape twice
    return re.sub(r"\s+", " ", s).strip()


def parse_rss(xml_text: str, source: str, limit: int = 20) -> list[dict]:
    if not xml_text.strip():
        return []
    out = []
    try:
        root = ET.fromstring(xml_text.strip())
        for item in root.findall(".//item")[:limit]:
            title = clean_html(item.findtext("title") or "")
            link = (item.findtext("link") or "").strip()
            desc = clean_html(item.findtext("description") or "")
            if desc.lower().startswith(title[:36].lower()):
                desc = ""
            if title:
                out.append({"title": title[:180], "link": link, "source": source, "pubDate": iso_date(item.findtext("pubDate") or ""), "summary": desc[:200]})
    except Exception:
        pass
    return out


def parse_deals(csv_text: str, kind: str) -> list[dict]:
    out = []
    if not csv_text.strip():
        return out
    reader = csv.reader(io.StringIO(csv_text))
    header = next(reader, None)
    if not header:
        return out
    for cols in reader:
        if len(cols) < 7:
            continue
        try:
            dt, sym, comp, client, side, qty_s, price_s = [c.strip() for c in cols[:7]]
            qty = int(float(qty_s.replace(",", "")))
            price = float(price_s.replace(",", ""))
            val_cr = round(qty * price / 1e7, 2)
            out.append({
                "date": dt, "symbol": sym.upper(), "company": comp[:48], "client": client[:60],
                "buy": side.upper().startswith("B"), "qty": qty, "price": round(price, 2),
                "valueCr": val_cr, "kind": kind,
            })
        except Exception:
            continue
    out.sort(key=lambda x: x["valueCr"], reverse=True)
    return out


def parse_part_oi(csv_text: str) -> list[dict]:
    out = []
    for line in csv_text.splitlines():
        cols = [c.strip() for c in line.split(",")]
        if not cols or cols[0] not in {"Client", "DII", "FII", "Pro"} or len(cols) < 15:
            continue
        try:
            fi_l, fi_s = int(cols[1]), int(cols[2])
            fs_l, fs_s = int(cols[3]), int(cols[4])
            oc_l, op_l, oc_s, op_s = int(cols[5]), int(cols[6]), int(cols[7]), int(cols[8])
            tot_l, tot_s = int(cols[13]), int(cols[14])
            long_pct = round(fi_l * 100.0 / max(1, fi_l + fi_s), 1)
            out.append({
                "type": cols[0], "futIdxLong": fi_l, "futIdxShort": fi_s, "futIdxNet": fi_l - fi_s,
                "futIdxLongPct": long_pct, "futStkNet": fs_l - fs_s,
                "optIdxCallNet": oc_l - oc_s, "optIdxPutNet": op_l - op_s,
                "totalLong": tot_l, "totalShort": tot_s,
            })
        except Exception:
            continue
    return out


def parse_foban(csv_text: str) -> dict:
    date_str = ""
    syms = []
    for line in csv_text.splitlines():
        s = line.strip()
        if not s:
            continue
        m = re.search(r"Trade Date\s+([0-9A-Za-z\-]+)", s)
        if m:
            date_str = m.group(1)
            continue
        parts = [p.strip() for p in s.split(",")]
        if len(parts) >= 2 and parts[0].isdigit():
            syms.append(parts[1].upper())
    return {"date": date_str, "symbols": syms}


def parse_amfi(txt: str) -> list[dict]:
    """
    Direct growth plans from AMFI's NAVAll.txt (code;isin;isin;scheme;plan;option;nav;date, or the older form without plan
    and option). Left out: a scheme with no value, and one whose last value is over 30 days older than the newest in the file.
    """
    out: dict[str, tuple[str, dict]] = {}
    for line in txt.splitlines():
        cols = [c.strip() for c in line.split(";")]
        if not cols[0].isdigit() or len(cols) < 6:
            continue
        scheme, plan, opt = cols[3:6] if len(cols) >= 8 else (cols[3], "", "")
        nav, on = nse.number(cols[6] if len(cols) >= 8 else cols[4]), cols[7] if len(cols) >= 8 else cols[5]
        if nav and nav > 0 and nse.day_of(on) and "direct" in f"{scheme} {plan}".lower() and "growth" in f"{scheme} {opt}".lower():
            name = f"{scheme} - {plan} - {opt}".strip(" -")[:110]
            out.setdefault(cols[0], (nse.day_of(on), {"code": cols[0], "name": name, "nav": round(nav, 2), "date": on}))
    if not out:
        return []
    newest = datetime.date.fromisoformat(max(on for on, _ in out.values()))
    return [row for on, row in out.values() if on >= (newest - datetime.timedelta(days=30)).isoformat()]


def refresh_prices(today: datetime.date, amfi_txt: str) -> tuple[dict, list[dict], dict, dict, list[dict]]:
    """
    Bring the price files up to `today` and rebuild the stock directory from them: new sessions, changed codes, new listings,
    splits, and BSE's own stocks. Each part that does not arrive keeps what is stored. Returns (panel, history files, ledger,
    directory, the 500 most traded stocks with their delivery share; empty when the newest session's file did not arrive).
    """
    changes = nse.code_changes(today.isoformat())
    if not changes:  # without it a renamed stock would stop at its old code and start again under the new one
        print("NSE's list of changed codes did not arrive - prices stay as they are until the next run")
        return *store.load(), []
    until = today
    while True:
        panel, shards, ledger, directory = store.load()
        stored = panel["asOf"]
        for old, new in store.join_renamed(panel, shards, ledger, changes):
            print(f"  {old} is now {new}")
        store.repair_newest(panel, shards, changes)
        store.add_sessions(panel, shards, until, changes)
        late = store.catch_up_indices(panel)
        if late:
            print(f"  {late} late index value(s) filled in")
        # A split without its record looks like a fall, so a new session waits until NSE has sent the records for that day.
        waiting = {d for d in ca.update(panel, shards, ledger, changes) if d > stored}
        if not waiting:
            break
        until = datetime.date.fromisoformat(min(waiting)) - datetime.timedelta(days=1)
        print(f"  Session {min(waiting)} is not stored yet: NSE's records of share changes for that day have not arrived")
    day = ca.prices_on(panel["asOf"], changes)
    if len(day) >= store.WHOLE_DAY * store.traded(shards):
        names, isins, missing = stock_directory.load_names(amfi_txt)
        industries = stock_directory.load_nifty500()
        bse = stock_directory.load_bse(panel["dates"][-stock_directory.RECENT_SESSIONS:])
        directory = stock_directory.build(shards, day, names, isins, industries, changes, bse, directory, ledger["restarted"])
        stock_directory.refresh_members(panel, industries)
        store.finish(panel, shards, directory)
        print(f"  Directory: {directory['total']} listings, {directory['nseCount']} on NSE; BSE prices of {directory['bseDate']} "
              f"({bse[2]} of its daily files missing); name lists missing: {', '.join(missing) or 'none'}")
    written = store.save(panel, shards, ledger, directory)
    print(f"Prices to {panel['asOf']}, {panel['days']} sessions: {'written' if written else 'no change'}")

    # Stocks outside the main series settle trade by trade, so all of their volume counts as delivery.
    main_series = nse.parse_prices(nse.price_text(panel["asOf"]) or "", {"EQ"})
    delivery = [{"symbol": r[0], "close": r[4], "chg": r[5], "deliveryPct": r[8], "turnoverCr": r[7], "qty": r[6]}
                for r in directory["rows"] if r[2] != "BSE" and r[0] in nse.under_current_codes(main_series, panel["asOf"], changes)]
    return panel, shards, ledger, directory, delivery[:500]


def fetch_json(url: str, waits: tuple[int, ...] = (8, 15)):
    """Parsed JSON, or None when the source refuses or answers with something else."""
    for wait in waits:
        try:
            return json.loads(fetch_text(url, wait))
        except ValueError:
            continue
    return None


# ---------------------------------------------------------------------------------------------- options
INDEX_OPTIONS = ("NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50")


def summarise_chain(chain: dict[float, dict[str, tuple]], spot: float, band: float) -> dict | None:
    """Put/call ratio, max pain and the strikes with the most open contracts, over every strike of one expiry."""
    call_oi = sum(v["CE"][0] for v in chain.values() if "CE" in v)
    put_oi = sum(v["PE"][0] for v in chain.values() if "PE" in v)
    if not call_oi or not put_oi:
        return None
    oi = {k: (v.get("CE", (0,))[0], v.get("PE", (0,))[0]) for k, v in chain.items()}
    worth = {s: sum(max(0.0, s - k) * c + max(0.0, k - s) * p for k, (c, p) in oi.items()) for s in oi}
    near = [k for k in sorted(chain) if abs(k / spot - 1) <= band]
    empty = (0, 0, None)
    return {
        "pcr": round(put_oi / call_oi, 2), "maxPain": min(worth, key=worth.get), "callOi": call_oi, "putOi": put_oi,
        "callWall": max(oi, key=lambda k: oi[k][0]), "putWall": max(oi, key=lambda k: oi[k][1]),
        # [strike, call OI, change, close, put OI, change, close]
        "strikes": [[k, *chain[k].get("CE", empty), *chain[k].get("PE", empty)] for k in near],
        "pain": [[k, round(worth[k] / 1e7, 1)] for k in near],  # what open options would be worth at each level, in crore rupees
    }


def build_options(today: datetime.date) -> str:
    """Every option chain from NSE's end-of-day F&O file. Returns the session it covers ('' if none could be read)."""
    stored = read_json(OPTIONS_PATH, {}).get("asOf", "")
    for off in range(0, 7):
        d = today - datetime.timedelta(days=off)
        if d.isoformat() < stored:  # never an older day over a newer one
            break
        raw = nse.fetch_bytes(f"{nse.ARCHIVE}/content/fo/BhavCopy_NSE_FO_0_0_0_{d:%Y%m%d}_F_0000.csv.zip")
        text = nse.unzip_member(raw, "bhavcopy_nse_fo") if raw else ""
        rows = list(csv.DictReader(io.StringIO(text)))
        if not rows or rows[0].get("TradDt") != d.isoformat():
            continue
        books: dict[str, dict[str, dict[float, dict[str, tuple]]]] = {}
        spots: dict[str, float] = {}
        for r in rows:
            if r["OptnTp"] not in ("CE", "PE") or r["XpryDt"] <= d.isoformat():
                continue
            sym = r["TckrSymb"]
            spots[sym] = float(r["UndrlygPric"])
            books.setdefault(sym, {}).setdefault(r["XpryDt"], {}).setdefault(float(r["StrkPric"]), {})[r["OptnTp"]] = (
                int(r["OpnIntrst"]), int(r["ChngInOpnIntrst"]), float(r["ClsPric"]) if int(r["TtlTradgVol"]) else None)
        out = {}
        for sym, by_expiry in books.items():
            index = sym in INDEX_OPTIONS
            expiries = []
            for x in sorted(by_expiry)[: 3 if index else 1]:
                s = summarise_chain(by_expiry[x], spots[sym], 0.08 if index else 0.15)
                if s:
                    expiries.append({"expiry": x, **s})
            if expiries:
                out[sym] = {"spot": spots[sym], "expiries": expiries, "expiryDates": sorted(by_expiry)}
        write_json(OPTIONS_PATH, {"asOf": d.isoformat(), "source": "NSE F&O bhavcopy", "chains": out})
        print(f"Wrote {OPTIONS_PATH} ({OPTIONS_PATH.stat().st_size // 1024} KB): {len(out)} underlyings for {d}")
        return d.isoformat()
    print("options: no F&O file could be read - previous file kept")
    return stored


# ---------------------------------------------------------------------------------------------- NSE website feeds
def fetch_fiidii(prev: list[dict]) -> list[dict]:
    """Cash-market FII and DII totals, newest first, one row per day and category; NSE gives one day at a time, so days add up."""
    got = fetch_json(f"{NSE_API}/fiidiiTradeReact") or []
    rows = {}
    for r in [*prev, *got]:
        if nse.day_of(str(r.get("date"))) and r.get("category"):
            rows[(nse.day_of(r["date"]), "FII" if "FII" in r["category"] else "DII")] = r
    return [rows[k] for k in sorted(rows, reverse=True)][:120]


def fetch_holidays(prev: list[dict]) -> list[dict]:
    """Cash-market trading holidays, kept across years."""
    got = (fetch_json(f"{NSE_API}/holiday-master?type=trading") or {}).get("CM") or []
    days = {h["date"]: h for h in prev}
    for h in got:
        if nse.day_of(h.get("tradingDate")):
            days[nse.day_of(h["tradingDate"])] = {"date": nse.day_of(h["tradingDate"]), "name": h.get("description", "").strip(" *")}
    return [days[k] for k in sorted(days)]


def price_band(raw: str) -> tuple[float | None, float | None]:
    n = [float(x) for x in re.findall(r"\d+(?:\.\d+)?", (raw or "").replace(",", ""))]
    return (n[0], n[-1]) if n else (None, None)


def ipo_demand(sym: str) -> dict:
    """Times subscribed by category, from the combined NSE and BSE order book."""
    out = {}
    for r in (fetch_json(f"{NSE_API}/ipo-active-category?symbol={sym}") or {}).get("dataList") or []:
        name = str(r.get("category", "")).lower()
        key = ("qib" if name.startswith("qualified") else "nii" if re.fullmatch(r"non institutional investors", name)
               else "retail" if name.startswith("retail") else "total" if name == "total" else None)
        try:
            if key:
                out[key] = round(float(r["noOfTotalMeant"]), 2)
        except (TypeError, ValueError):
            continue
    return out if out.get("total") else {}  # NSE answers zeros for issues whose book it does not carry


def ipo_lot(sym: str, series: str) -> int | None:
    info = (fetch_json(f"{NSE_API}/ipo-detail?symbol={sym}&series={series}") or {}).get("issueInfo") or {}
    for r in info.get("dataList") or []:
        if re.search(r"bid lot|lot size|minimum order", str(r.get("title")), re.I):
            m = re.search(r"\d[\d,]*", str(r.get("value")))
            return int(m[0].replace(",", "")) if m else None
    return None


def ipo_stats(listed: list[dict]) -> dict:
    out = {}
    for board in ("Mainboard", "SME"):
        g = [x for x in listed if x["board"] == board]
        if g:
            out[board] = {"count": len(g), "aboveIssue": sum(x["gain"] > 0 for x in g),
                          "medianFirstDay": round(statistics.median(x["firstGain"] for x in g), 1),
                          "medianNow": round(statistics.median(x["gain"] for x in g), 1)}
    return out


def build_ipos(today: datetime.date, prev: dict, panel: dict, shards: list[dict], ledger: dict, renamed: dict[str, str]) -> dict:
    """
    IPOs bidding now, due soon, waiting to list, and how the last 180 days of listings have done since. NSE's own lists only.
    NSE also gives a listing date to SME companies that move to its main board; those traded before it and are left out.
    """
    history = {s: (sh["dates"][d["o"]:], d) for sh in shards for s, d in sh["stocks"].items()}
    past = fetch_json(f"{NSE_API}/public-past-issues")
    now = fetch_json(f"{NSE_API}/ipo-current-issue")
    soon = fetch_json(f"{NSE_API}/all-upcoming-issues?category=ipo")
    if past is None or now is None:
        print("ipo: NSE did not answer - previous list kept under its own date")
        listed = [x for x in prev.get("listed", []) if x["symbol"] in history and history[x["symbol"]][0][0] >= x["listed"]]
        return {**prev, "listed": listed, "stats": ipo_stats(listed)} if prev else prev
    iso = today.isoformat()
    books, seen = [], set()
    for r in [*now, *(soon or [])]:
        sym, start, end = r.get("symbol"), nse.day_of(r.get("issueStartDate")), nse.day_of(r.get("issueEndDate"))
        if not sym or sym in seen or not end or end < iso or str(r.get("series", "")).upper() not in ("EQ", "SME", ""):
            continue
        seen.add(sym)
        low, high = price_band(str(r.get("issuePrice") or r.get("priceRange") or ""))
        books.append({"symbol": sym, "name": r.get("companyName") or sym, "board": "SME" if r.get("series") == "SME" else "Mainboard",
                      "start": start, "end": end, "low": low, "high": high, "series": r.get("series") or "EQ"})
    cutoff = (today - datetime.timedelta(days=180)).isoformat()
    listed = []
    for r in past:
        if r.get("securityType") not in ("Equity", "SME"):
            continue
        sym, end, on = r["symbol"], nse.day_of(r.get("ipoEndDate")), nse.day_of(r.get("listingDate"))
        board = "SME" if r["securityType"] == "SME" else "Mainboard"
        if not on:
            if end and end >= (today - datetime.timedelta(days=14)).isoformat() and sym not in seen:
                seen.add(sym)
                low, high = price_band(r.get("priceRange"))
                books.append({"symbol": sym, "name": r["company"], "board": board, "start": nse.day_of(r.get("ipoStartDate")), "end": end,
                              "low": low, "high": high, "series": "SME" if board == "SME" else "EQ"})
            continue
        issue = nse.number(str(r.get("issuePrice") or ""))
        sym = renamed.get(sym, sym)
        if on < cutoff or on > iso or not issue or sym not in history:
            continue
        days, d = history[sym]
        if days[0] < on or (end and on > (datetime.date.fromisoformat(end) + datetime.timedelta(days=30)).isoformat()):
            continue
        first = next((i for i, v in enumerate(d["v"]) if v), None)
        if first is None:
            continue
        for a in ledger.get("applied", []):  # the issue price predates any later split, the stored closes do not
            if a["symbol"] == sym and a["exDate"] > on:
                issue *= a["ratio"]
        listed.append({"symbol": sym, "name": r["company"], "board": board, "listed": on, "issue": round(issue, 2),
                       "firstClose": d["c"][first], "last": d["c"][-1],
                       "firstGain": round((d["c"][first] / issue - 1) * 100, 1), "gain": round((d["c"][-1] / issue - 1) * 100, 1)})
    before = {b["symbol"]: b for b in prev.get("books", [])}
    for b in books:
        if b["start"] and b["start"] <= iso:
            b["demand"] = ipo_demand(b["symbol"]) or before.get(b["symbol"], {}).get("demand") or {}
        b["lot"] = ipo_lot(b["symbol"], b.pop("series")) or before.get(b["symbol"], {}).get("lot")
    listed.sort(key=lambda x: x["listed"], reverse=True)
    books.sort(key=lambda x: x["end"], reverse=True)
    stats = ipo_stats(listed)
    print(f"ipo: {len(books)} open/upcoming/awaiting, {len(listed)} listed in 180 days, {stats}")
    return {"asOf": iso, "pricesAsOf": panel["asOf"], "books": books, "listed": listed, "stats": stats}


def parse_daily_notices(raw_zip: bytes, iso: str) -> tuple[list[dict], list[dict]]:
    """Board meetings and company announcements from NSE's end-of-day bundle (its RSS versions are often empty)."""
    meets, news = [], []
    for line in nse.unzip_member(raw_zip, "bm").splitlines()[1:]:
        m = re.match(r"(.+?)\s+([A-Z0-9&-]+)\s*:\s*(\d{2}-[A-Z]{3}-\d{4})\s*:\s*(.+)", line.strip())
        if m:
            when = datetime.date.fromisoformat(nse.day_of(m[3])).strftime("%d %b %Y")
            meets.append({"title": f"{m[1]} ({m[2]}): board meeting on {when}", "summary": m[4][:200], "pubDate": iso, "source": "Board Meeting",
                          "kind": "Board Meeting", "link": "https://www.nseindia.com/companies-listing/corporate-filings-board-meetings"})
    for line in nse.unzip_member(raw_zip, "an").splitlines()[1:]:
        m = re.match(r"(.+?)\s+([A-Z0-9&-]+)\s*:\s*(.+)", line.strip())
        if m:
            news.append({"title": f"{m[1]} ({m[2]})", "summary": m[3][:200], "pubDate": iso, "source": "NSE Filing", "kind": "NSE Filing",
                         "link": f"https://www.nseindia.com/get-quotes/equity?symbol={m[2].replace('&', '%26')}"})
    return meets, news


def keep_last(items: list[dict], prev: list[dict], source: str, missing: list[str], key: str = "source") -> list[dict]:
    """A source that sent nothing keeps its last real items (they carry their own dates) and is reported as missing."""
    if items:
        return items
    missing.append(source)
    return [{**x, "pubDate": iso_date(x.get("pubDate", ""))} for x in prev if x.get(key) == source]


# ---------------------------------------------------------------------------------------------- data.gov.in series
# Government series for the impact brief. The key is read from the environment (a repository secret in the Action);
# without it this step is skipped and the previous file stays.
GOV_OUT = DATA_DIR / "gov_series.json"
GOV_API = "https://api.data.gov.in/resource/"
GOV_RESOURCES = {
    "petroleumConsumption": "7b624b4a-1456-4945-80d0-dfb5e40ddcff",
    "crudeProcessed": "8d3b6596-b09e-4077-aebf-425193185a5b",
    "crudeProduction": "7932c3ed-c88d-4e0c-bc39-17e3e3170483",
    "fdiBySector": "e1c37ff8-df5a-43b8-bca2-f77ba6d2ac58",
    "vehiclesByMaker": "e2d336da-6bc9-4199-9a08-f1dffda51b6b",
}
MONTH_NO = {m: i for i, m in enumerate(
    ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"], 1)}


def gov_rows(resource_id: str, key: str, page: int = 10000, max_pages: int = 40) -> list[dict]:
    """Every row of a data.gov.in resource. The key travels in curl's config on stdin, never on the command line."""
    rows: list[dict] = []
    for n in range(max_pages):
        url = f"{GOV_API}{resource_id}?api-key={key}&format=json&limit={page}&offset={n * page}"
        got = None
        for attempt in range(3):
            try:
                r = subprocess.run(["curl", "-g", "-fsS", "--max-time", "90", "-K", "-"], input=f'url = "{url}"\n',
                                   capture_output=True, text=True, timeout=100)
                got = json.loads(r.stdout).get("records") if r.returncode == 0 else None
            except Exception:
                got = None
            if got is not None:
                break
            time.sleep(2 + 3 * attempt)
        if got is None:
            return []  # a partial series would look like a fall; all or nothing
        rows.extend(got)
        if len(got) < page:
            return rows
    return rows


def monthly_series(rows: list[dict], month_key: str, name_key: str, months: int = 26) -> list[dict]:
    """[{period: 'YYYY-MM', values: {name: thousand tonnes}}], newest last, only the last [months]."""
    by: dict[str, dict[str, float]] = {}
    for r in rows:
        m = MONTH_NO.get(str(r.get(month_key, "")).strip())
        try:
            year = int(r.get("year"))
            qty = float(r.get("quantity_000_metric_tonnes_"))
        except (TypeError, ValueError):
            continue
        name = str(r.get(name_key, "")).strip()
        if m and name:
            by.setdefault(f"{year}-{m:02d}", {})[name] = round(qty, 2)
    return [{"period": p, "values": by[p]} for p in sorted(by)[-months:]]


def build_gov_series() -> None:
    key = os.environ.get("DATA_GOV_IN_KEY", "").strip()
    if not key:
        print("gov_series: DATA_GOV_IN_KEY not set - skipped")
        return
    prev = {}
    if GOV_OUT.is_file():
        try:
            prev = json.loads(GOV_OUT.read_text(encoding="utf-8"))
        except Exception:
            prev = {}
    out = {"generatedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(), "source": "data.gov.in", "resources": GOV_RESOURCES}

    rows = gov_rows(GOV_RESOURCES["petroleumConsumption"], key)
    out["petroleumConsumption"] = monthly_series(rows, "_month_", "products") or prev.get("petroleumConsumption", [])
    rows = gov_rows(GOV_RESOURCES["crudeProcessed"], key)
    # Company totals only: the refinery-by-refinery rows add up to these.
    totals = [r for r in rows if re.search(r"TOTAL$", str(r.get("oil_companies_", "")).strip())]
    out["crudeProcessed"] = monthly_series(totals, "_month_", "oil_companies_") or prev.get("crudeProcessed", [])
    rows = gov_rows(GOV_RESOURCES["crudeProduction"], key)
    out["crudeProduction"] = monthly_series(rows, "month", "company_name") or prev.get("crudeProduction", [])

    # FDI equity inflows are cumulative from April 2000 to each cut-off date.
    fdi: dict[str, dict[str, dict]] = {}
    for r in gov_rows(GOV_RESOURCES["fdiBySector"], key):
        try:
            to = datetime.datetime.strptime(str(r.get("TO_DATE")), "%d/%m/%Y").date().isoformat()
            usd = float(r.get("AMOUNT_IN_USD"))
        except (TypeError, ValueError):
            continue
        if str(r.get("UNIT", "")).upper() != "MILLION":
            continue
        fdi.setdefault(str(r.get("SECTOR_NAME", "")).strip(), {})[to] = round(usd, 2)
    out["fdiBySector"] = [{"sector": k, "cumulativeUsdMn": dict(sorted(v.items()))} for k, v in sorted(fdi.items()) if k] or prev.get("fdiBySector", [])

    makers: dict[str, int] = {}
    for r in gov_rows(GOV_RESOURCES["vehiclesByMaker"], key):
        try:
            makers[str(r.get("maker", "")).strip()] = makers.get(str(r.get("maker", "")).strip(), 0) + int(r.get("count"))
        except (TypeError, ValueError):
            continue
    ranked = sorted(((m, c) for m, c in makers.items() if m), key=lambda x: -x[1])
    out["vehiclesByMaker"] = (
        {"makersCounted": len(ranked), "totalVehicles": sum(c for _, c in ranked), "top": [{"maker": m, "count": c} for m, c in ranked[:60]]}
        if ranked else prev.get("vehiclesByMaker", {})
    )

    GOV_OUT.write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {GOV_OUT} ({GOV_OUT.stat().st_size // 1024} KB): petroleum={len(out['petroleumConsumption'])} months, "
          f"refining={len(out['crudeProcessed'])}, crude={len(out['crudeProduction'])}, fdi={len(out['fdiBySector'])} sectors, "
          f"makers={out['vehiclesByMaker'].get('makersCounted', 0) if out['vehiclesByMaker'] else 0}")


def refresh_details(missing: list[str], today: datetime.date, panel: dict, shards: list[dict], ledger: dict) -> None:
    """Candles, dividends, NSE's daily lists and newly filed results. A fault in one of them must not hold up the day's prices."""
    changes = nse.code_changes(today.isoformat())
    if not changes:  # a renamed stock would start again under its new code
        missing.append("Session details")
        return
    for what, step in (("Session details", lambda: daily_details.update(missing, panel, shards, ledger, changes, today)),
                       (company_accounts.SOURCE, lambda: company_accounts.update(missing, today, changes, nse.share_capital(panel["asOf"]), ledger, 150))):
        try:
            step()
        except Exception:
            traceback.print_exc()
            missing.append(what)


def main():
    if "--gov-only" in sys.argv:
        build_gov_series()
        return
    build_gov_series()
    today = datetime.datetime.now(IST).date()
    prev_bundle = {}
    if OUT.is_file():
        try:
            prev_bundle = json.loads(OUT.read_text(encoding="utf-8"))
        except Exception:
            prev_bundle = {}
    amfi_txt = nse.text_of(nse.fetch_bytes(stock_directory.AMFI_NAVS, (20, 40)))
    panel, shards, ledger, directory, delivery = refresh_prices(today, amfi_txt)
    latest = panel["asOf"]
    options_date = build_options(today)
    part_oi_txt, part_date = "", ""
    for off in range(0, 6):
        d = today - datetime.timedelta(days=off)
        t = fetch_text(f"{nse.ARCHIVE}/content/nsccl/fao_participant_oi_{d:%d%m%Y}.csv")
        if "Client Type" in t or "FII," in t:
            part_oi_txt, part_date = t, d.isoformat()
            break

    parsed_part = parse_part_oi(part_oi_txt) if part_oi_txt else []
    prev_part_date = str(prev_bundle.get("participantDate") or "")
    if (not parsed_part or (prev_part_date and part_date < prev_part_date)) and prev_bundle.get("participantOi"):
        parsed_part = prev_bundle["participantOi"]
        part_date = prev_part_date

    bulk_txt = fetch_text("https://nsearchives.nseindia.com/content/equities/bulk.csv", 5)
    block_txt = fetch_text("https://nsearchives.nseindia.com/content/equities/block.csv", 5)
    foban_txt = fetch_text("https://nsearchives.nseindia.com/content/fo/fo_secban.csv", 5)

    missing: list[str] = []
    # Side by side, each tried twice: one slow or dropped feed should not cost the others.
    urls = [u for _, u in RSS_FEEDS] + [u for _, u in NSE_RSS] + [u for _, u, _ in OFFICIAL_FEEDS]
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        feed_text = dict(zip(urls, pool.map(lambda u: fetch_text(u, 10) or fetch_text(u, 10), urls)))
    news = []
    for name, url in RSS_FEEDS:
        news.extend(keep_last(parse_rss(feed_text[url], name, 25), prev_bundle.get("news", []), name, missing))
    meetings, announcements = parse_daily_notices(nse.daily_zip(latest), latest)
    filings = []
    for kind, url in NSE_RSS:
        items = parse_rss(feed_text[url], kind, 25)
        for it in items:
            it["kind"] = kind
        items = items or {"Board Meeting": meetings, "NSE Filing": announcements}.get(kind, [])[:40]
        filings.extend(keep_last(items, prev_bundle.get("filings", []), kind, missing, "kind"))

    official = []
    for name, url, limit in OFFICIAL_FEEDS:
        official.extend(keep_last(parse_official(feed_text[url], name, limit), prev_bundle.get("official", []), name, missing))

    amfi = parse_amfi(amfi_txt)

    prev_fiidii = prev_bundle.get("fiidii", [])
    fiidii = fetch_fiidii(prev_fiidii)
    if not fiidii or (prev_fiidii and fiidii[0].get("date") == prev_fiidii[0].get("date") and nse.day_of(fiidii[0]["date"]) < latest):
        missing.append("FII/DII")
    holidays = fetch_holidays(prev_bundle.get("holidays", []))
    ipo = build_ipos(today, prev_bundle.get("ipo", {}), panel, shards, ledger, directory.get("renamed", {}))

    # World Bank macro (CORS-open too, also snapshotted for instant boot)
    wb_gdp = []
    wb_cpi = []
    for ind, bucket in [("NY.GDP.MKTP.KD.ZG", wb_gdp), ("FP.CPI.TOTL.ZG", wb_cpi)]:
        raw = fetch_text(f"https://api.worldbank.org/v2/country/IND/indicator/{ind}?format=json&per_page=16", 6)
        try:
            arr = json.loads(raw)[1]
            for row in arr:
                if row.get("value") is not None:
                    bucket.append({"year": row["date"], "value": round(float(row["value"]), 2)})
        except Exception:
            pass

    # Live USD/INR, EUR/INR, GBP/INR, JPY/INR FX snapshot (CORS-open too, also refreshed live in browser)
    fx_obj = None
    fx_raw = fetch_text("https://open.er-api.com/v6/latest/USD", 6)
    try:
        fx_j = json.loads(fx_raw) if fx_raw else {}
        rates = fx_j.get("rates") or {}
        if fx_j.get("result") == "success" and all(rates.get(c) for c in ("INR", "EUR", "GBP", "JPY", "AED")):
            inr = float(rates["INR"])
            fx_obj = {
                "base": "USD",
                "updatedAt": fx_j.get("time_last_update_utc") or datetime.datetime.now(datetime.timezone.utc).isoformat(),
                "usdInr": round(inr, 2),
                "eurInr": round(inr / float(rates["EUR"]), 2),
                "gbpInr": round(inr / float(rates["GBP"]), 2),
                "jpyInr": round((inr / float(rates["JPY"])) * 100.0, 2),
                "aedInr": round(inr / float(rates["AED"]), 2),
                "source": "ExchangeRate API",
            }
    except Exception:
        fx_obj = None

    refresh_details(missing, today, panel, shards, ledger)
    bundle = {
        "generatedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "deliveryDate": latest if delivery else prev_bundle.get("deliveryDate", ""),
        "delivery": delivery or prev_bundle.get("delivery", []),
        "participantDate": part_date,
        "participantOi": parsed_part,
        "bulkDeals": parse_deals(bulk_txt, "Bulk") if "Symbol" in bulk_txt else prev_bundle.get("bulkDeals", []),
        "blockDeals": parse_deals(block_txt, "Block") if "Symbol" in block_txt else prev_bundle.get("blockDeals", []),
        "foBan": parse_foban(foban_txt) if "Ban" in foban_txt else prev_bundle.get("foBan", {}),
        "news": sorted(news, key=lambda n: n["pubDate"], reverse=True)[:150],
        "filings": filings[:240],
        "official": official,
        "missing": missing,
        "amfiTop": amfi or prev_bundle.get("amfiTop", []),
        "fiidii": fiidii,
        "holidays": holidays,
        "ipo": ipo,
        **({"fx": fx_obj or prev_bundle.get("fx")} if (fx_obj or prev_bundle.get("fx")) else {}),
        "worldBank": {"gdp": wb_gdp or prev_bundle.get("worldBank", {}).get("gdp", []), "cpi": wb_cpi or prev_bundle.get("worldBank", {}).get("cpi", [])},
    }
    write_json(OUT, bundle)
    store.stamp_version(panel, deliveryDate=bundle["deliveryDate"], generatedAt=bundle["generatedAt"], optionsAsOf=options_date,
                        holidays=[h["date"] for h in holidays if h["date"] >= latest])
    print(f"Sources that sent nothing: {', '.join(missing) or 'none'}")
    print(f"Wrote {OUT} ({OUT.stat().st_size // 1024} KB): "
          f"deliv={len(bundle['delivery'])}, bulk={len(bundle['bulkDeals'])}, "
          f"partOI={len(bundle['participantOi'])}, news={len(bundle['news'])}, "
          f"filings={len(bundle['filings'])}, official={len(bundle['official'])}, amfi={len(bundle['amfiTop'])}")


if __name__ == "__main__":
    main()
