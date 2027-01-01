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
import io
import json
import os
import re
import subprocess
import sys
import statistics
import time
import xml.etree.ElementTree as ET
from pathlib import Path

import corporate_actions as ca

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "web" / "public" / "data" / "live_feeds.json"
PANEL_PATH = ROOT / "web" / "public" / "data" / "market_panel.json"
UNIVERSE_PATH = ROOT / "web" / "public" / "data" / "universe_latest.json"
HISTORY_DIR = ROOT / "web" / "public" / "data" / "history"
ACTIONS_PATH = ROOT / "web" / "public" / "data" / "corporate_actions.json"
OPTIONS_PATH = ROOT / "web" / "public" / "data" / "options.json"
VERSION_PATH = ROOT / "web" / "public" / "data" / "data_version.json"
NSE_API = "https://www.nseindia.com/api"
IST = datetime.timezone(datetime.timedelta(hours=5, minutes=30))
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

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
# as static JSON. PIB's own feed is undated and not in English, so its releases come from a news search limited to
# pib.gov.in over the last 7 days.
OFFICIAL_FEEDS = [
    ("RBI", "https://www.rbi.org.in/pressreleases_rss.xml", 40),
    ("SEBI", "https://www.sebi.gov.in/sebirss.xml", 40),
    ("PIB", "https://news.google.com/rss/search?q=site%3Apib.gov.in+when%3A7d&hl=en-IN&gl=IN&ceid=IN:en", 100),
]


def iso_date(raw: str) -> str:
    """RFC-822 ("Thu, 17 Dec 2026 19:00:00", IST when no zone is given) or SEBI's "17 Dec, 2026 +0530" → ISO 8601."""
    raw = (raw or "").strip()
    if not raw:
        return ""
    try:
        d = email.utils.parsedate_to_datetime(raw)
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


def parse_official(xml_text: str, source: str, limit: int) -> list[dict]:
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
            desc = clean_html(clean_html(item.findtext("description") or ""))
            if desc.lower().startswith(title[:36].lower()):
                desc = ""
        key = re.sub(r"[^a-z0-9]+", " ", title.lower()).strip()
        if title and link.startswith("https://") and key not in seen:
            seen.add(key)
            out.append({"title": title[:200], "link": link, "source": source, "pubDate": iso_date(item.findtext("pubDate") or ""), "summary": desc[:280]})
    return out


def fetch_text(url: str, timeout: int = 8) -> str:
    try:
        r = subprocess.run(
            ["curl", "-fsSL", "--max-time", str(timeout), "-A", UA, url],
            capture_output=True, text=True, timeout=timeout + 2,
        )
        return r.stdout if r.returncode == 0 else ""
    except Exception:
        return ""


def clean_html(s: str) -> str:
    if not s:
        return ""
    s = s.replace("<![CDATA[", "").replace("]]>", "")
    s = s.replace("&amp;", "&").replace("&nbsp;", " ").replace("&#160;", " ")
    s = s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"').replace("&#39;", "'")
    s = re.sub(r"<[^>]+>", " ", s)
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
            pub = (item.findtext("pubDate") or "").strip()
            desc = clean_html(item.findtext("description") or "")
            if desc.lower().startswith(title[:36].lower()):
                desc = ""
            if title:
                out.append({"title": title[:180], "link": link, "source": source, "pubDate": pub[:32], "summary": desc[:200]})
    except Exception:
        pass
    return out


def parse_delivery(csv_text: str) -> list[dict]:
    rows = []
    if not csv_text.strip():
        return rows
    reader = csv.DictReader(io.StringIO(csv_text))
    for r in reader:
        norm = {k.strip().upper(): (v or "").strip() for k, v in r.items() if k}
        if norm.get("SERIES") != "EQ":
            continue
        sym = norm.get("SYMBOL", "")
        try:
            close = float(norm.get("CLOSE_PRICE", "0") or 0)
            prev = float(norm.get("PREV_CLOSE", "0") or 0)
            deliv = float(norm.get("DELIV_PER", "0") or 0)
            turn_lakh = float(norm.get("TURNOVER_LACS", "0") or 0)
            qty = int(float(norm.get("TTL_TRD_QNTY", "0") or 0))
            if sym and close > 0:
                chg = ((close / prev) - 1.0) * 100.0 if prev > 0 else 0.0
                rows.append({
                    "symbol": sym, "close": round(close, 2), "chg": round(chg, 2),
                    "deliveryPct": round(deliv, 1), "turnoverCr": round(turn_lakh / 100.0, 2), "qty": qty,
                })
        except Exception:
            continue
    rows.sort(key=lambda x: x["turnoverCr"], reverse=True)
    return rows[:500]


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
    """Parses BOTH the new 8-column AMFI NAVAll.txt format and the legacy 6-column format (uncapped!)."""
    out = []
    seen: set[str] = set()
    for line in txt.splitlines():
        if ";" not in line:
            continue
        cols = [c.strip() for c in line.split(";")]
        if not cols or not cols[0].isdigit():
            continue
        try:
            if len(cols) >= 8:
                # New AMFI 8-col format: code;isin1;isin2;scheme;plan;option;nav;date
                scheme, plan, opt = cols[3], cols[4], cols[5]
                if "direct" in f"{scheme} {plan}".lower() and "growth" in f"{scheme} {opt}".lower():
                    nav = float(cols[6])
                    full_name = f"{scheme} - {plan} - {opt}".strip(" -")[:110]
                    if cols[0] not in seen:
                        seen.add(cols[0])
                        out.append({"code": cols[0], "name": full_name, "nav": round(nav, 2), "date": cols[7]})
            elif len(cols) >= 6:
                nav = float(cols[4])
                if "direct" in cols[3].lower() and "growth" in cols[3].lower():
                    if cols[0] not in seen:
                        seen.add(cols[0])
                        out.append({"code": cols[0], "name": cols[3][:110], "nav": round(nav, 2), "date": cols[5]})
        except Exception:
            continue
    return out


def _to_float(val: str) -> float | None:
    if not val:
        return None
    s = val.strip().replace(",", "")
    if not s or s == "-":
        return None
    try:
        return float(s)
    except Exception:
        return None


def parse_bhav_map(csv_text: str) -> dict[str, tuple[float, int, float]]:
    """Map NSE symbol -> (close, qty, valCr) from official sec_bhavdata_full_DDMMYYYY.csv."""
    out: dict[str, tuple[float, int, float]] = {}
    if not csv_text.strip() or "CLOSE_PRICE" not in csv_text:
        return out
    for r in csv.DictReader(io.StringIO(csv_text)):
        norm = {k.strip().upper(): (v or "").strip() for k, v in r.items() if k}
        series = norm.get("SERIES", "")
        if series not in ("EQ", "BE", "BZ", "SM", "ST"):
            continue
        sym = norm.get("SYMBOL", "")
        close = _to_float(norm.get("CLOSE_PRICE", ""))
        if not sym or not close or close <= 0:
            continue
        # Prefer EQ series over BE/BZ if both appear
        if sym in out and series != "EQ":
            continue
        qty = int(_to_float(norm.get("TTL_TRD_QNTY", "")) or 0)
        turn_lacs = _to_float(norm.get("TURNOVER_LACS", "")) or 0.0
        out[sym] = (round(close, 2), qty, round(turn_lacs / 100.0, 2))
    return out


def bhav_date(csv_text: str) -> str:
    """Trading date written inside sec_bhavdata_full. On a holiday NSE serves the previous session's file under the holiday's name."""
    row = next(csv.DictReader(io.StringIO(csv_text)), None) or {}
    raw = next(((v or "").strip() for k, v in row.items() if k and k.strip().upper() == "DATE1"), "")
    try:
        return datetime.datetime.strptime(raw, "%d-%b-%Y").date().isoformat()
    except ValueError:
        return ""


def parse_indices_map(csv_text: str) -> dict[str, dict]:
    """Map lowercased index name -> parsed row from official ind_close_all_DDMMYYYY.csv."""
    out: dict[str, dict] = {}
    if not csv_text.strip() or "Closing Index Value" not in csv_text:
        return out
    for r in csv.DictReader(io.StringIO(csv_text)):
        name = (r.get("Index Name") or "").strip()
        close = _to_float(r.get("Closing Index Value") or "")
        if not name or close is None:
            continue
        out[name.lower()] = {
            "close": round(close, 2),
            "chg": round(_to_float(r.get("Change(%)") or "") or 0.0, 2),
            "pe": _to_float(r.get("P/E") or ""),
            "pb": _to_float(r.get("P/B") or ""),
            "dy": _to_float(r.get("Div Yield") or ""),
        }
    return out


def fetch_indices_map(iso: str) -> dict[str, dict]:
    ds = datetime.date.fromisoformat(iso).strftime("%d%m%Y")
    return parse_indices_map(fetch_text(f"https://nsearchives.nseindia.com/content/indices/ind_close_all_{ds}.csv", 8))


def apply_indices(panel: dict, ind_map: dict[str, dict], iso: str) -> int:
    """Write one session's index closes into the panel. Skips an index already at or past `iso`. Returns how many moved."""
    moved = 0
    for idx_name, idata in panel.get("indices", {}).items():
        hit = ind_map.get(idx_name.lower())
        if not hit or str(idata.get("date") or "") >= iso:
            continue
        idata["date"] = iso
        idata["close"] = hit["close"]
        idata["chg"] = hit["chg"]
        if hit["pe"] is not None:
            idata["pe"] = round(hit["pe"], 2)
        if hit["pb"] is not None:
            idata["pb"] = round(hit["pb"], 2)
        if hit["dy"] is not None:
            idata["dy"] = round(hit["dy"], 2)
        moved += 1
    return moved


def fill_index_history(panel: dict, ind_map: dict[str, dict], iso: str) -> None:
    """`series` holds one close per panel date (null where NSE has none), so it always lines up with the stocks."""
    dates: list[str] = panel["dates"]
    at = dates.index(iso)
    for idx_name, idata in panel.get("indices", {}).items():
        series = idata.get("series")
        hit = ind_map.get(idx_name.lower())
        if isinstance(series, list):
            series.extend([None] * (len(dates) - len(series)))
            if hit:
                series[at] = hit["close"]


def catch_up_indices(panel: dict, max_sessions: int = 10) -> int:
    """
    NSE publishes some indices (G-Sec, Bharat Bond, futures, USD) later than the rest, so a run soon after the close
    leaves them a session behind. Re-read the index file for every recent session an index has missed.
    """
    dates: list[str] = panel.get("dates") or []
    behind = [str(i.get("date") or "") for i in panel.get("indices", {}).values() if str(i.get("date") or "") < (panel.get("asOf") or "")]
    for i in panel.get("indices", {}).values():
        tail = (i.get("series") or [])[-max_sessions:]
        behind += [dates[len(i["series"]) - len(tail) + k - 1] for k, v in enumerate(tail) if v is None]
    if not behind or not dates:
        return 0
    oldest = min(d for d in behind if d) if any(behind) else dates[-1]
    moved = 0
    for iso in [d for d in dates if d > oldest][-max_sessions:]:
        ind_map = fetch_indices_map(iso)
        if ind_map:
            moved += apply_indices(panel, ind_map, iso)
            fill_index_history(panel, ind_map, iso)
    return moved


def refresh_market_panel(today_ist: datetime.date) -> tuple[str, int]:
    """Backfill every missing NSE trading day strictly after market_panel.json's `asOf` up to `today_ist`."""
    if not PANEL_PATH.is_file():
        return ("", 0)
    panel = json.loads(PANEL_PATH.read_text(encoding="utf-8"))
    as_of_s = panel.get("asOf") or ""
    dates: list[str] = panel.get("dates") or []
    if not as_of_s:
        return ("", 0)
    cur = datetime.date.fromisoformat(as_of_s)
    added = 0
    d = cur + datetime.timedelta(days=1)
    while d <= today_ist:
        if d.weekday() < 5:  # Mon..Fri
            iso = d.isoformat()
            if iso not in dates:
                ds = d.strftime("%d%m%Y")
                url = f"https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_{ds}.csv"
                # A session missed here is never fetched again once a later one is added, so retry before moving on.
                bhav_txt = next(filter(None, (fetch_text(url, 8) for _ in range(3))), "")
                bhav = parse_bhav_map(bhav_txt)
                if len(bhav) >= 100 and bhav_date(bhav_txt) == iso:  # a real session, not a holiday
                    dates.append(iso)
                    for sym, sdata in panel.get("stocks", {}).items():
                        hit = bhav.get(sym)
                        if hit:
                            sdata["close"].append(hit[0])
                            sdata["vol"].append(hit[1])
                            sdata["valCr"].append(hit[2])
                        else:
                            last_c = sdata["close"][-1] if sdata.get("close") else 0.0
                            sdata["close"].append(last_c)
                            sdata["vol"].append(0)
                            sdata["valCr"].append(0.0)

                    ind_map = fetch_indices_map(iso)
                    apply_indices(panel, ind_map, iso)
                    fill_index_history(panel, ind_map, iso)
                    panel["asOf"] = iso
                    panel["days"] = len(dates)
                    # Incrementally append this new trading day to all 27 A-Z history shards too!
                    if HISTORY_DIR.is_dir():
                        for fp in HISTORY_DIR.glob("*.json"):
                            try:
                                sh = json.loads(fp.read_text(encoding="utf-8"))
                                sdates = sh.get("dates") or []
                                if iso not in sdates:
                                    sdates.append(iso)
                                    sh["dates"] = sdates
                                    sh["asOf"] = iso
                                    for sym, sd in (sh.get("stocks") or {}).items():
                                        h = bhav.get(sym)
                                        if h:
                                            sd["c"].append(h[0])
                                            sd["v"].append(h[1])
                                        else:
                                            sd["c"].append(sd["c"][-1] if sd.get("c") else 0.0)
                                            sd["v"].append(0)
                                    fp.write_text(json.dumps(sh, separators=(",", ":")), encoding="utf-8")
                            except Exception:
                                pass
                    added += 1
                    print(f"  + Appended NSE EOD session {iso} (stocks={len(panel.get('stocks', {}))}, indices={len(ind_map)})")
        d += datetime.timedelta(days=1)

    caught_up = catch_up_indices(panel)
    if caught_up:
        print(f"  + Caught up {caught_up} late index value(s) to {panel.get('asOf')}")
    if added > 0 or caught_up:
        PANEL_PATH.write_text(json.dumps(panel, separators=(",", ":")), encoding="utf-8")
        print(f"Updated {PANEL_PATH} -> asOf={panel['asOf']} ({panel['days']} sessions, +{added} days)")
    if added == 0:
        print(f"Panel already current at asOf={panel.get('asOf')} ({panel.get('days')} sessions)")
    return (panel.get("asOf", ""), added)


def read_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def write_json(path: Path, data) -> None:
    path.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")


def fetch_json(url: str, waits: tuple[int, ...] = (8, 15)):
    """Parsed JSON, or None when the source refuses or answers with something else."""
    for wait in waits:
        try:
            return json.loads(fetch_text(url, wait))
        except ValueError:
            continue
    return None


def backfill_index_history(cache: Path) -> None:
    """One-time: fill every index that has a `series` with NSE's official close for every session in the panel."""
    panel = read_json(PANEL_PATH, {})
    for idata in panel["indices"].values():
        if isinstance(idata.get("series"), list):
            idata["series"] = [None] * len(panel["dates"])
            idata.pop("dates", None)
    cache.mkdir(parents=True, exist_ok=True)

    def load(iso: str) -> tuple[str, str]:
        f = cache / f"{iso[8:]}{iso[5:7]}{iso[:4]}.csv"
        if not f.is_file():
            text = next(filter(None, (fetch_text(f"{ca.ARCHIVE}/content/indices/ind_close_all_{f.name}", 15) for _ in range(3))), "")
            if text:
                f.write_text(text, encoding="utf-8")
            return iso, text
        return iso, f.read_text(encoding="utf-8", errors="replace")

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        for iso, text in pool.map(load, panel["dates"]):
            fill_index_history(panel, parse_indices_map(text), iso)
    gaps = {n: i["series"].count(None) for n, i in panel["indices"].items() if i.get("series") and None in i["series"]}
    write_json(PANEL_PATH, panel)
    print(f"Index history: {sum(bool(i.get('series')) for i in panel['indices'].values())} indices x {len(panel['dates'])} sessions, gaps: {gaps or 'none'}")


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
    for off in range(0, 7):
        d = today - datetime.timedelta(days=off)
        if d.weekday() > 4:
            continue
        raw = ca.fetch_bytes(f"{ca.ARCHIVE}/content/fo/BhavCopy_NSE_FO_0_0_0_{d:%Y%m%d}_F_0000.csv.zip")
        text = ca.unzip_member(raw, "bhavcopy_nse_fo") if raw else ""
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
                out[sym] = {"spot": spots[sym], "expiries": expiries}
        write_json(OPTIONS_PATH, {"asOf": d.isoformat(), "source": "NSE F&O bhavcopy", "chains": out})
        print(f"Wrote {OPTIONS_PATH} ({OPTIONS_PATH.stat().st_size // 1024} KB): {len(out)} underlyings for {d}")
        return d.isoformat()
    print("options: no F&O file could be read - previous file kept")
    return read_json(OPTIONS_PATH, {}).get("asOf", "")


# ---------------------------------------------------------------------------------------------- NSE website feeds
def nse_day(raw: str) -> str:
    """'01-Jan-2027' / '30-DEC-2026' -> ISO."""
    try:
        return datetime.datetime.strptime((raw or "").strip().title(), "%d-%b-%Y").date().isoformat()
    except ValueError:
        return ""


def fetch_fiidii(prev: list[dict]) -> list[dict]:
    """Cash-market FII and DII totals, newest first, one row per day and category; NSE gives one day at a time, so days add up."""
    got = fetch_json(f"{NSE_API}/fiidiiTradeReact") or []
    rows = {}
    for r in [*prev, *got]:
        if nse_day(str(r.get("date"))) and r.get("category"):
            rows[(nse_day(r["date"]), "FII" if "FII" in r["category"] else "DII")] = r
    return [rows[k] for k in sorted(rows, reverse=True)][:120]


def fetch_holidays(prev: list[dict]) -> list[dict]:
    """Cash-market trading holidays, kept across years."""
    got = (fetch_json(f"{NSE_API}/holiday-master?type=trading") or {}).get("CM") or []
    days = {h["date"]: h for h in prev}
    for h in got:
        if nse_day(h.get("tradingDate")):
            days[nse_day(h["tradingDate"])] = {"date": nse_day(h["tradingDate"]), "name": h.get("description", "").strip(" *")}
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


def build_ipos(today: datetime.date, prev: dict, ledger: dict) -> dict:
    """IPOs bidding now, due soon, waiting to list, and how the last 180 days of listings have done since. NSE's own lists only."""
    past = fetch_json(f"{NSE_API}/public-past-issues")
    now = fetch_json(f"{NSE_API}/ipo-current-issue")
    soon = fetch_json(f"{NSE_API}/all-upcoming-issues?category=ipo")
    if past is None or now is None:
        print("ipo: NSE did not answer - previous list kept under its own date")
        return prev
    iso = today.isoformat()
    books, seen = [], set()
    for r in [*now, *(soon or [])]:
        sym, start, end = r.get("symbol"), nse_day(r.get("issueStartDate")), nse_day(r.get("issueEndDate"))
        if not sym or sym in seen or not end or end < iso or str(r.get("series", "")).upper() not in ("EQ", "SME", ""):
            continue
        seen.add(sym)
        low, high = price_band(str(r.get("issuePrice") or r.get("priceRange") or ""))
        books.append({"symbol": sym, "name": r.get("companyName") or sym, "board": "SME" if r.get("series") == "SME" else "Mainboard",
                      "start": start, "end": end, "low": low, "high": high, "series": r.get("series") or "EQ"})
    cutoff = (today - datetime.timedelta(days=180)).isoformat()
    panel = read_json(PANEL_PATH, {"stocks": {}, "dates": []})
    shards: dict[str, dict] = {}
    listed = []
    for r in past:
        if r.get("securityType") not in ("Equity", "SME"):
            continue
        sym, end, on = r["symbol"], nse_day(r.get("ipoEndDate")), nse_day(r.get("listingDate"))
        board = "SME" if r["securityType"] == "SME" else "Mainboard"
        if not on:
            if end and end >= (today - datetime.timedelta(days=14)).isoformat() and sym not in seen:
                seen.add(sym)
                low, high = price_band(r.get("priceRange"))
                books.append({"symbol": sym, "name": r["company"], "board": board, "start": nse_day(r.get("ipoStartDate")), "end": end,
                              "low": low, "high": high, "series": "SME" if board == "SME" else "EQ"})
            continue
        issue = _to_float(str(r.get("issuePrice") or ""))
        if on < cutoff or on > iso or not issue:
            continue
        key = sym[0] if sym[0].isalpha() else "0"
        sh = shards.setdefault(key, read_json(HISTORY_DIR / f"{key}.json", {"stocks": {}, "dates": []}))
        d = sh["stocks"].get(sym)
        if not d:
            continue
        days = sh["dates"][int(d.get("o") or 0):]
        first = next((i for i, day in enumerate(days) if day >= on and d["c"][i] and d["v"][i]), None)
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
    stats = {}
    for board in ("Mainboard", "SME"):
        g = [x for x in listed if x["board"] == board]
        if g:
            stats[board] = {"count": len(g), "aboveIssue": sum(x["gain"] > 0 for x in g),
                            "medianFirstDay": round(statistics.median(x["firstGain"] for x in g), 1),
                            "medianNow": round(statistics.median(x["gain"] for x in g), 1)}
    print(f"ipo: {len(books)} open/upcoming/awaiting, {len(listed)} listed in 180 days, {stats}")
    return {"asOf": iso, "pricesAsOf": panel.get("asOf", ""), "books": books, "listed": listed, "stats": stats}


def parse_daily_notices(raw_zip: bytes, iso: str) -> tuple[list[dict], list[dict]]:
    """Board meetings and company announcements from NSE's end-of-day bundle (its RSS versions are often empty)."""
    day = datetime.date.fromisoformat(iso).strftime("%d-%b-%Y")
    meets, news = [], []
    for line in ca.unzip_member(raw_zip, "bm").splitlines()[1:]:
        m = re.match(r"(.+?)\s+([A-Z0-9&-]+)\s*:\s*(\d{2}-[A-Z]{3}-\d{4})\s*:\s*(.+)", line.strip())
        if m:
            when = datetime.date.fromisoformat(nse_day(m[3])).strftime("%d %b %Y")
            meets.append({"title": f"{m[1]} ({m[2]}): board meeting on {when}", "summary": m[4][:200], "pubDate": day, "source": "Board Meeting",
                          "kind": "Board Meeting", "link": "https://www.nseindia.com/companies-listing/corporate-filings-board-meetings"})
    for line in ca.unzip_member(raw_zip, "an").splitlines()[1:]:
        m = re.match(r"(.+?)\s+([A-Z0-9&-]+)\s*:\s*(.+)", line.strip())
        if m:
            news.append({"title": f"{m[1]} ({m[2]})", "summary": m[3][:200], "pubDate": day, "source": "NSE Filing", "kind": "NSE Filing",
                         "link": f"https://www.nseindia.com/get-quotes/equity?symbol={m[2].replace('&', '%26')}"})
    return meets, news


def keep_last(items: list[dict], prev: list[dict], source: str, missing: list[str], key: str = "source") -> list[dict]:
    """A source that sent nothing keeps its last real items (they carry their own dates) and is reported as missing."""
    if items:
        return items
    missing.append(source)
    return [x for x in prev if x.get(key) == source]


# ---------------------------------------------------------------------------------------------- data.gov.in series
# Government series for the impact brief. The key is read from the environment (a repository secret in the Action);
# without it this step is skipped and the previous file stays.
GOV_OUT = ROOT / "web" / "public" / "data" / "gov_series.json"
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


def main():
    if "--gov-only" in sys.argv:
        build_gov_series()
        return
    if "--backfill" in sys.argv:
        backfill_index_history(Path(sys.argv[sys.argv.index("--backfill") + 1]))
        ca.run(PANEL_PATH, HISTORY_DIR, ACTIONS_PATH, lookback_days=None)
        return
    build_gov_series()
    today = datetime.datetime.now(IST).date()
    prev_bundle = {}
    if OUT.is_file():
        try:
            prev_bundle = json.loads(OUT.read_text(encoding="utf-8"))
        except Exception:
            prev_bundle = {}
    refresh_market_panel(today)
    ledger = ca.run(PANEL_PATH, HISTORY_DIR, ACTIONS_PATH)
    options_date = build_options(today)
    # Try last 5 calendar days for NSE EOD files
    deliv_txt, deliv_date = "", ""
    part_oi_txt, part_date = "", ""
    for off in range(0, 6):
        d = today - datetime.timedelta(days=off)
        ds = d.strftime("%d%m%Y")
        if not deliv_txt:
            t = fetch_text(f"https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_{ds}.csv", 10)
            if "DELIV_PER" in t and bhav_date(t) == d.isoformat():
                deliv_txt, deliv_date = t, d.isoformat()
        if not part_oi_txt:
            t = fetch_text(f"https://nsearchives.nseindia.com/content/nsccl/fao_participant_oi_{ds}.csv", 8)
            if "Client Type" in t or "FII," in t:
                part_oi_txt, part_date = t, d.isoformat()
        if deliv_txt and part_oi_txt:
            break

    parsed_deliv = parse_delivery(deliv_txt) if deliv_txt else []
    prev_deliv_date = str(prev_bundle.get("deliveryDate") or "")
    if (not parsed_deliv or (prev_deliv_date and deliv_date < prev_deliv_date)) and prev_bundle.get("delivery"):
        parsed_deliv = prev_bundle["delivery"]
        deliv_date = prev_deliv_date
    for row in parsed_deliv:  # NSE's "previous close" in this file is the price before a split
        for a in ledger.get("applied", []):
            if a["symbol"] == row["symbol"] and a["exDate"] == deliv_date and deliv_txt:
                row["chg"] = round(((1 + row["chg"] / 100) / a["ratio"] - 1) * 100, 2)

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
    latest = read_json(PANEL_PATH, {}).get("asOf") or today.isoformat()
    meetings, announcements = parse_daily_notices(ca.daily_zip(latest), latest)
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

    amfi_txt = fetch_text("https://portal.amfiindia.com/spages/NAVAll.txt", 15)
    amfi = parse_amfi(amfi_txt)

    prev_fiidii = prev_bundle.get("fiidii", [])
    fiidii = fetch_fiidii(prev_fiidii)
    if not fiidii or (prev_fiidii and fiidii[0].get("date") == prev_fiidii[0].get("date") and nse_day(fiidii[0]["date"]) < latest):
        missing.append("FII/DII")
    holidays = fetch_holidays(prev_bundle.get("holidays", []))
    ipo = build_ipos(today, prev_bundle.get("ipo", {}), ledger)

    # World Bank macro (CORS-open too, also snapshotted for instant boot)
    wb_gdp = []
    wb_cpi = []
    for ind, bucket in [("NY.GDP.MKTP.KD.ZG", wb_gdp), ("FP.CPI.TOTL.ZG", wb_cpi)]:
        raw = fetch_text(f"https://api.worldbank.org/v2/country/IND/indicator/{ind}?format=json&per_page=10", 6)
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

    bundle = {
        "generatedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "deliveryDate": deliv_date,
        "delivery": parsed_deliv,
        "participantDate": part_date,
        "participantOi": parsed_part,
        "bulkDeals": parse_deals(bulk_txt, "Bulk") if "Symbol" in bulk_txt else prev_bundle.get("bulkDeals", []),
        "blockDeals": parse_deals(block_txt, "Block") if "Symbol" in block_txt else prev_bundle.get("blockDeals", []),
        "foBan": parse_foban(foban_txt) if "Ban" in foban_txt else prev_bundle.get("foBan", {}),
        "news": news[:150],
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
    OUT.parent.mkdir(parents=True, exist_ok=True)
    write_json(OUT, bundle)
    # Under 1 KB: the app reads this to learn whether anything newer exists before it downloads the full files.
    write_json(VERSION_PATH, {"panelAsOf": latest, "deliveryDate": deliv_date, "generatedAt": bundle["generatedAt"], "optionsAsOf": options_date,
                              "holidays": [h["date"] for h in holidays if h["date"] >= latest]})
    print(f"Sources that sent nothing: {', '.join(missing) or 'none'}")
    print(f"Wrote {OUT} ({OUT.stat().st_size // 1024} KB): "
          f"deliv={len(bundle['delivery'])}, bulk={len(bundle['bulkDeals'])}, "
          f"partOI={len(bundle['participantOi'])}, news={len(bundle['news'])}, "
          f"filings={len(bundle['filings'])}, official={len(bundle['official'])}, amfi={len(bundle['amfiTop'])}")


if __name__ == "__main__":
    main()
