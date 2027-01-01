#!/usr/bin/env python3
"""
Full-Universe 2-Tier Zero-Backend NSE & BSE 3-Year Data Builder for QuantOnEdge.

Builds from official, public, no-login exchange archives:
  1. web/public/data/market_panel.json
       - Core Nifty 500 (~500 liquid NSE stocks) x 743+ trading sessions + all 169 NSE indices
       - Instant client-side screeners (/minervini, /vcp, /sharpe1y, /sectorboard, /pulse)
  2. web/public/data/universe_latest.json
       - ALL ~5,500+ NSE + BSE active equities (NSE EQUITY_L + sec_bhavdata_full + BSE BhavCopy deduplicated by ISIN)
       - Compact columnar rows: [sym, name, ex, bseCode, close, chg, vol, valCr, delivPct, sector, shard]
       - Instant search, @ autocomplete, StockOntology resolution, quotes & delivery across EVERY stock
  3. web/public/data/history/{A..Z,0}.json (27 lazy static shards)
       - Full 3-year (743+ session) close & volume history for ALL ~3,450 NSE traded equities
       - Compact format (~250 KB gzipped per shard), lazy-loaded on demand & cached in browser
"""
import concurrent.futures
import csv
import datetime
import io
import json
import re
import subprocess
import sys
import time
from pathlib import Path

import corporate_actions

ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = ROOT / "web" / "public" / "data"
PANEL_PATH = DATA_DIR / "market_panel.json"
UNIVERSE_PATH = DATA_DIR / "universe_latest.json"
HISTORY_DIR = DATA_DIR / "history"
ACTIONS_PATH = DATA_DIR / "corporate_actions.json"
CACHE_DIR = Path("/tmp/qoe_nse_bhav_cache")
RECENT_SESSIONS = 20  # thinly traded stocks skip days, so a stock is listed if it traded in any of these

UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"


def fetch_url(url: str, timeout: int = 12) -> str:
    for _ in range(3):
        try:
            r = subprocess.run(
                ["curl", "-fsSL", "--max-time", str(timeout), "-A", UA, url],
                capture_output=True, text=True, timeout=timeout + 3,
            )
        except subprocess.TimeoutExpired:
            continue
        if r.returncode == 0:
            return r.stdout
    return ""


def _to_float(s: str) -> float | None:
    if not s:
        return None
    t = s.strip().replace(",", "")
    if not t or t == "-":
        return None
    try:
        return float(t)
    except Exception:
        return None


def shard_key(sym: str) -> str:
    ch = sym[:1].upper()
    return ch if "A" <= ch <= "Z" else "0"


def fetch_day_bhav(iso_date: str) -> tuple[str, dict[str, tuple[float, int, float, float]]]:
    """
    Fetch official NSE sec_bhavdata_full_DDMMYYYY.csv (cached locally in /tmp for instant re-runs).
    Returns (iso_date, { SYMBOL: (close, qty, valCr, delivPct) }).
    """
    d = datetime.date.fromisoformat(iso_date)
    ds = d.strftime("%d%m%Y")
    cache_file = CACHE_DIR / f"bhav_{iso_date}.csv"
    txt = ""
    if cache_file.is_file() and cache_file.stat().st_size > 1000:
        txt = cache_file.read_text(encoding="utf-8", errors="replace")
    else:
        url = f"https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_{ds}.csv"
        for attempt in range(2):
            txt = fetch_url(url, timeout=10)
            if "CLOSE_PRICE" in txt:
                CACHE_DIR.mkdir(parents=True, exist_ok=True)
                cache_file.write_text(txt, encoding="utf-8")
                break
            time.sleep(0.25 * (attempt + 1))

    out: dict[str, tuple[float, int, float, float]] = {}
    if "CLOSE_PRICE" not in txt:
        return (iso_date, out)

    for r in csv.DictReader(io.StringIO(txt)):
        norm = {k.strip().upper(): (v or "").strip() for k, v in r.items() if k}
        series = norm.get("SERIES", "")
        if series not in ("EQ", "BE", "BZ", "SM", "ST"):
            continue
        sym = norm.get("SYMBOL", "")
        close = _to_float(norm.get("CLOSE_PRICE", ""))
        if not sym or close is None or close <= 0:
            continue
        if sym in out and series != "EQ":
            continue
        qty = int(_to_float(norm.get("TTL_TRD_QNTY", "")) or 0)
        turn_lacs = _to_float(norm.get("TURNOVER_LACS", "")) or 0.0
        deliv = _to_float(norm.get("DELIV_PER", "")) or 0.0
        out[sym] = (round(close, 2), qty, round(turn_lacs / 100.0, 2), round(deliv, 1))
    return (iso_date, out)


def load_nse_equity_master() -> tuple[dict[str, str], dict[str, str]]:
    """Returns (sym -> full company name, sym -> ISIN) from official NSE EQUITY_L.csv."""
    txt = fetch_url("https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv", 12)
    names: dict[str, str] = {}
    isins: dict[str, str] = {}
    if not txt or "SYMBOL" not in txt:
        return names, isins
    for r in csv.DictReader(io.StringIO(txt)):
        norm = {k.strip().upper(): (v or "").strip() for k, v in r.items() if k}
        sym = norm.get("SYMBOL", "").upper()
        name = norm.get("NAME OF COMPANY", "")
        isin = norm.get("ISIN NUMBER", "")
        if sym and name:
            names[sym] = name
        if sym and isin:
            isins[sym] = isin
    return names, isins


def load_nifty500() -> tuple[list[str], dict[str, str], dict[str, str]]:
    """Returns (symbols, sym -> industry/sector, sym -> company name) from official Nifty 500 CSV."""
    txt = fetch_url("https://nsearchives.nseindia.com/content/indices/ind_nifty500list.csv", 12)
    syms: list[str] = []
    sectors: dict[str, str] = {}
    names: dict[str, str] = {}
    if not txt or "Symbol" not in txt:
        return syms, sectors, names
    for r in csv.DictReader(io.StringIO(txt)):
        sym = (r.get("Symbol") or "").strip().upper()
        ind = (r.get("Industry") or "").strip()
        cname = (r.get("Company Name") or "").strip()
        if sym:
            syms.append(sym)
            if ind:
                sectors[sym] = ind
            if cname:
                names[sym] = cname
    return syms, sectors, names


def load_bse_recent(dates: list[str]) -> tuple[str, list[dict]]:
    """
    Official BSE Equity BhavCopy rows for the newest session in `dates`, plus every stock that last traded in one of
    the sessions before it. Those keep their last close, with no change or volume. Bonds (groups F and G) are not carried.
    """
    def fetch(iso: str) -> str:
        url = f"https://www.bseindia.com/download/BhavCopy/Equity/BhavCopy_BSE_CM_0_0_0_{iso.replace('-', '')}_F_0000.CSV"
        return fetch_url(url, 12)

    newest = dates[::-1]
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        texts = list(pool.map(fetch, newest))
    latest = ""
    out: list[dict] = []
    seen: set[str] = set()
    for iso, txt in zip(newest, texts):
        if "TckrSymb" not in txt or "ClsPric" not in txt:
            continue
        rows: list[dict] = []
        for r in csv.DictReader(io.StringIO(txt)):
            tp = (r.get("FinInstrmTp") or "").strip().upper()
            if tp and tp != "STK":
                continue
            sym = (r.get("TckrSymb") or "").strip().upper()
            bse_code = (r.get("FinInstrmId") or "").strip()
            isin = (r.get("ISIN") or "").strip().upper()
            name = (r.get("FinInstrmNm") or "").strip()
            close = _to_float(r.get("ClsPric") or "")
            prev = _to_float(r.get("PrvsClsgPric") or "")
            vol = int(_to_float(r.get("TtlTradgVol") or "") or 0)
            val = _to_float(r.get("TtlTrfVal") or "") or 0.0
            if not sym or close is None or close <= 0:
                continue
            if latest and (sym in seen or isin in seen or (r.get("SctySrs") or "").strip() in ("F", "G")):
                continue
            chg = round(((close / prev) - 1.0) * 100.0, 2) if prev and prev > 0 else 0.0
            rows.append({
                "sym": sym,
                "bseCode": bse_code,
                "isin": isin,
                "name": name or sym,
                "close": round(close, 2),
                "chg": 0.0 if latest else chg,
                "vol": 0 if latest else vol,
                "valCr": 0.0 if latest else round(val / 1e7, 2),
            })
        if len(rows) >= 500 or latest:
            latest = latest or iso
            out.extend(rows)
            seen.update(k for row in rows for k in (row["sym"], row["isin"]) if k)
    return (latest, out)


def main():
    t_start = time.time()
    existing_panel = json.loads(PANEL_PATH.read_text(encoding="utf-8"))
    dates: list[str] = list(existing_panel["dates"])
    old_names = {r[0]: r[1] for r in json.loads(UNIVERSE_PATH.read_text(encoding="utf-8"))["rows"]}
    print(f"Loaded existing panel: {len(dates)} trading sessions ({dates[0]} -> {dates[-1]}), {len(existing_panel['stocks'])} stocks, {len(existing_panel['indices'])} indices.")

    print("1/4 Fetching official NSE EQUITY_L, Nifty 500 & BSE Equity BhavCopy...")
    eq_names, eq_isins = load_nse_equity_master()
    n500_syms, n500_sectors, n500_names = load_nifty500()
    bse_date, bse_rows = load_bse_recent(dates[-RECENT_SESSIONS:])
    print(f"    EQUITY_L={len(eq_names)} | Nifty500={len(n500_syms)} | BSE ({bse_date})={len(bse_rows)}")

    if not (eq_names and n500_syms and bse_rows):
        sys.exit("A source list could not be downloaded. Nothing was written; run again.")

    # Fetch all 743 trading sessions of NSE sec_bhavdata_full in parallel!
    print(f"2/4 Downloading official NSE daily bhavcopies across {len(dates)} trading sessions (16 workers)...")
    day_data: dict[str, dict[str, tuple[float, int, float, float]]] = {}
    ok_days = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=16) as pool:
        futs = [pool.submit(fetch_day_bhav, dt) for dt in dates]
        done = 0
        for fut in concurrent.futures.as_completed(futs):
            iso, bmap = fut.result()
            done += 1
            if len(bmap) >= 100:
                day_data[iso] = bmap
                ok_days += 1
            if done % 100 == 0 or done == len(dates):
                print(f"    Progress: {done}/{len(dates)} sessions ({ok_days} verified, {time.time() - t_start:.1f}s)")

    if ok_days < len(dates):
        sys.exit(f"{len(dates) - ok_days} session(s) could not be downloaded. Nothing was written; run again (finished downloads are kept).")

    # Preserve canonical trading date timeline where we have verified bhavcopy OR existing panel data
    ordered_dates = [dt for dt in dates if dt in day_data]
    n_days = len(ordered_dates)
    print(f"    Verified full-market NSE sessions: {n_days}/{len(dates)} ({ordered_dates[0]} -> {ordered_dates[-1]})")

    latest_iso = ordered_dates[-1]
    latest_bhav = day_data[latest_iso]
    prev_bhav = day_data[ordered_dates[-2]] if n_days >= 2 else {}

    # Build full NSE symbol universe from the recent sessions + EQUITY_L + Nifty 500 + existing 97
    all_nse_syms = sorted(set().union(*(day_data[dt] for dt in ordered_dates[-RECENT_SESSIONS:])) | set(existing_panel["stocks"].keys()) | set(n500_syms))
    print(f"3/4 Building 3-year time series for ALL {len(all_nse_syms)} NSE stocks...")

    # Allocate dense arrays per symbol (sparse nulls before IPO/listing date)
    sym_close: dict[str, list[float | None]] = {s: [None] * n_days for s in all_nse_syms}
    sym_vol: dict[str, list[int]] = {s: [0] * n_days for s in all_nse_syms}
    sym_val: dict[str, list[float]] = {s: [0.0] * n_days for s in all_nse_syms}

    for di, dt in enumerate(ordered_dates):
        bmap = day_data[dt]
        for s, tup in bmap.items():
            if s in sym_close:
                sym_close[s][di] = tup[0]
                sym_vol[s][di] = tup[1]
                sym_val[s][di] = tup[2]

    # Forward-fill tiny single-day missing quotes ONLY after first trading day (never before IPO!)
    valid_nse_syms: list[str] = []
    for s in all_nse_syms:
        cl = sym_close[s]
        first = next((i for i, v in enumerate(cl) if v is not None), -1)
        if first < 0:
            continue
        last_v = cl[first]
        for i in range(first + 1, n_days):
            if cl[i] is None:
                cl[i] = last_v
            else:
                last_v = cl[i]
        valid_nse_syms.append(s)

    # Determine Nifty 500 core set (all Nifty 500 + existing 97 core stocks that have >=20 trading days)
    core_candidates = set(existing_panel["stocks"].keys()) | set(n500_syms)
    # Also ensure top 500 by latest turnover are included if Nifty500 list was shorter
    by_turn = sorted(latest_bhav.items(), key=lambda kv: kv[1][2], reverse=True)
    for s, _ in by_turn[:500]:
        core_candidates.add(s)
    core_syms = sorted([s for s in core_candidates if s in sym_close and sym_close[s][-1] is not None])
    # Cap core panel at ~520 top stocks so boot stays crisp (<1.8 MB gzip) while every other stock lives in A-Z shards!
    if len(core_syms) > 520:
        priority = set(existing_panel["stocks"].keys()) | set(n500_syms)
        must = [s for s in core_syms if s in priority]
        extra = [s for s in core_syms if s not in priority]
        extra.sort(key=lambda s: latest_bhav.get(s, (0, 0, 0, 0))[2], reverse=True)
        core_syms = sorted(must + extra[: max(0, 520 - len(must))])

    # Index BSE rows by ISIN & symbol so we attach BSE scrip codes to NSE stocks AND include all BSE-only stocks!
    bse_by_isin: dict[str, dict] = {}
    bse_by_sym: dict[str, dict] = {}
    for br in bse_rows:
        if br["isin"]:
            bse_by_isin[br["isin"]] = br
        bse_by_sym[br["sym"]] = br

    nse_isins = {isin for isin in eq_isins.values() if isin}
    nse_sym_set = set(valid_nse_syms)

    # Build unified universe_latest.json rows covering ALL NSE + ALL BSE-only active equities!
    universe_rows: list[list] = []
    seen_universe: set[str] = set()
    all_names: dict[str, str] = {}

    # 1. All NSE traded equities (enriched with BSE scrip code when dual-listed)
    for s in valid_nse_syms:
        name = eq_names.get(s) or n500_names.get(s) or existing_panel.get("names", {}).get(s) or old_names.get(s) or s
        all_names[s] = name
        isin = eq_isins.get(s, "")
        b_hit = bse_by_isin.get(isin) or bse_by_sym.get(s)
        ex = "NSE+BSE" if b_hit else "NSE"
        bse_code = b_hit["bseCode"] if b_hit else ""
        lat = latest_bhav.get(s)
        prv = prev_bhav.get(s)
        close = lat[0] if lat else (sym_close[s][-1] or 0.0)
        prev_c = prv[0] if prv else (sym_close[s][-2] if n_days >= 2 and sym_close[s][-2] else close)
        chg = round(((close / prev_c) - 1.0) * 100.0, 2) if prev_c and prev_c > 0 else 0.0
        vol = lat[1] if lat else 0
        val_cr = lat[2] if lat else 0.0
        deliv = lat[3] if lat else 0.0
        sector = n500_sectors.get(s, "")
        sk = shard_key(s)
        universe_rows.append([s, name, ex, bse_code, close, chg, vol, val_cr, deliv, sector, sk])
        seen_universe.add(s)

    # 2. All BSE-only listed equities (not already covered by NSE ISIN or symbol)
    bse_only_count = 0
    for br in bse_rows:
        if br["isin"] and br["isin"] in nse_isins:
            continue
        if br["sym"] in seen_universe:
            continue
        sym = br["sym"]
        # Skip debt/weird non-alphanumeric symbols
        if not re.match(r"^[A-Z0-9][A-Z0-9&-]{0,19}$", sym):
            continue
        universe_rows.append([
            sym, br["name"], "BSE", br["bseCode"], br["close"], br["chg"],
            br["vol"], br["valCr"], 0.0, "", shard_key(sym),
        ])
        seen_universe.add(sym)
        bse_only_count += 1

    # Sort universe by turnover descending so top liquid stocks always come first in search/scans
    universe_rows.sort(key=lambda r: float(r[7] or 0), reverse=True)

    # Build sectorMembers from official Nifty 500 industries + preserve existing sectorMembers
    sector_members: dict[str, list[str]] = {k: list(v) for k, v in existing_panel.get("sectorMembers", {}).items()}
    for s, sec in n500_sectors.items():
        if s in core_syms:
            bucket = sector_members.setdefault(sec, [])
            if s not in bucket:
                bucket.append(s)

    # 4. Write Tier 1A: market_panel.json (Nifty 500 core x 743 days + 169 indices)
    print(f"4/4 Writing Tier-1 core panel ({len(core_syms)} stocks), universe_latest ({len(universe_rows)} NSE+BSE stocks), and 27 A-Z 3Y shards...")
    core_stocks = {}
    core_names = {}
    for s in core_syms:
        core_stocks[s] = {
            "name": all_names.get(s, s),
            "close": sym_close[s],
            "vol": sym_vol[s],
            "valCr": sym_val[s],
        }
        core_names[s] = all_names.get(s, s)

    new_panel = {
        "asOf": latest_iso,
        "days": n_days,
        "dates": ordered_dates,
        "universeCount": len(universe_rows),
        "nseCount": len(valid_nse_syms),
        "bseOnlyCount": bse_only_count,
        "coreCount": len(core_syms),
        "shardCount": 27,
        "stocks": core_stocks,
        "names": core_names,
        "indices": existing_panel["indices"],
        "sectorMembers": sector_members,
    }
    PANEL_PATH.write_text(json.dumps(new_panel, separators=(",", ":")), encoding="utf-8")

    # Write Tier 1B: universe_latest.json (ALL NSE + BSE equities!)
    universe_payload = {
        "asOf": latest_iso,
        "bseDate": bse_date,
        "nseCount": len(valid_nse_syms),
        "bseOnlyCount": bse_only_count,
        "total": len(universe_rows),
        "coreCount": len(core_syms),
        "fields": ["sym", "name", "ex", "bseCode", "close", "chg", "vol", "valCr", "delivPct", "sector", "shard"],
        "rows": universe_rows,
    }
    UNIVERSE_PATH.write_text(json.dumps(universe_payload, separators=(",", ":")), encoding="utf-8")

    # Write Tier 2: 27 lazy A-Z + 0 shards (ALL 3,450+ NSE stocks x 743 days, compact [c, v] + sparse offset!)
    HISTORY_DIR.mkdir(parents=True, exist_ok=True)
    shards: dict[str, dict[str, dict]] = {k: {} for k in list("ABCDEFGHIJKLMNOPQRSTUVWXYZ") + ["0"]}
    for s in valid_nse_syms:
        cl = sym_close[s]
        vl = sym_vol[s]
        first = next((i for i, v in enumerate(cl) if v is not None), 0)
        # Store from first valid day (`o` = offset into shard `dates`) to cut IPO padding to 0 bytes!
        shards[shard_key(s)][s] = {
            "n": all_names.get(s, s),
            "o": first,
            "c": cl[first:],
            "v": vl[first:],
        }

    total_shard_bytes = 0
    for sk, smap in shards.items():
        fp = HISTORY_DIR / f"{sk}.json"
        payload = {"shard": sk, "asOf": latest_iso, "dates": ordered_dates, "stocks": smap}
        raw = json.dumps(payload, separators=(",", ":"))
        fp.write_text(raw, encoding="utf-8")
        total_shard_bytes += len(raw.encode("utf-8"))

    # The closes above are raw, so every split, bonus and demerger has to be applied again from the start.
    ACTIONS_PATH.unlink(missing_ok=True)
    ledger = corporate_actions.run(PANEL_PATH, HISTORY_DIR, ACTIONS_PATH, lookback_days=None)
    today_ratio = {a["symbol"]: a["ratio"] for a in ledger["applied"] if a["exDate"] == latest_iso}
    for row in universe_rows:
        if row[0] in today_ratio and row[2] != "BSE":
            row[5] = round(((1 + row[5] / 100) / today_ratio[row[0]] - 1) * 100, 2)
    UNIVERSE_PATH.write_text(json.dumps(universe_payload, separators=(",", ":")), encoding="utf-8")

    panel_mb = PANEL_PATH.stat().st_size / (1024 * 1024)
    univ_kb = UNIVERSE_PATH.stat().st_size / 1024
    shards_mb = total_shard_bytes / (1024 * 1024)
    print(f"DONE in {time.time() - t_start:.1f}s!")
    print(f"  market_panel.json   : {panel_mb:.2f} MB ({len(core_syms)} core stocks x {n_days} sessions + {len(existing_panel['indices'])} indices)")
    print(f"  universe_latest.json: {univ_kb:.0f} KB ({len(universe_rows)} total tickers: {len(valid_nse_syms)} NSE + {bse_only_count} BSE-only)")
    print(f"  history/*.json (27) : {shards_mb:.2f} MB total ({shards_mb/27:.2f} MB avg/shard, {len(valid_nse_syms)} stocks x up to {n_days} days)")


if __name__ == "__main__":
    main()
