"""
The stock directory (`universe_latest.json`): every company and fund that trades on NSE or BSE, its name, its last close, and
the codes and names it used before. Written by the daily job and by the full rebuild with the same rules.
"""
import concurrent.futures
import re

import nse_files as nse

RECENT_SESSIONS = 20  # thinly traded stocks skip days, so a stock is listed if it traded in any of these
BSE_BHAVCOPY = "https://www.bseindia.com/download/BhavCopy/Equity/BhavCopy_BSE_CM_0_0_0_{}_F_0000.CSV"
AMFI_NAVS = "https://portal.amfiindia.com/spages/NAVAll.txt"
SECTOR_LISTS = {
    "Nifty Auto": "niftyauto", "Nifty Bank": "niftybank", "Nifty Commodities": "niftycommodities", "Nifty Consumer Durables": "niftyconsumerdurables",
    "Nifty Energy": "niftyenergy", "Nifty FMCG": "niftyfmcg", "Nifty Financial Services": "niftyfinance", "Nifty Healthcare Index": "niftyhealthcare",
    "Nifty IT": "niftyit", "Nifty Infrastructure": "niftyinfra", "Nifty Media": "niftymedia", "Nifty Metal": "niftymetal", "Nifty Oil & Gas": "niftyoilgas",
    "Nifty PSE": "niftypse", "Nifty PSU Bank": "niftypsubank", "Nifty Pharma": "niftypharma", "Nifty Private Bank": "nifty_privatebank", "Nifty Realty": "niftyrealty",
}
INDEX_LISTS = {"Nifty 50": "nifty50", "Nifty Next 50": "niftynext50", "Nifty Midcap 150": "niftymidcap150", "Nifty Smallcap 250": "niftysmallcap250",
               "Nifty Dividend Opportunities 50": "niftydivopp50"}
RIGHTS, BONDS = "R", {"F", "G"}  # BSE groups
# hi52 and lo52 are the highest and lowest close of the past year, 0 when less than a year of prices is held.
FIELDS = ["sym", "name", "ex", "bseCode", "close", "chg", "vol", "valCr", "delivPct", "sector", "shard", "fund", "hi52", "lo52"]


def shard_key(sym: str) -> str:
    ch = sym[:1].upper()
    return ch if "A" <= ch <= "Z" else "0"


def change(close: float, prev: float) -> float:
    """The move in %. One too small for two decimals keeps four, so that a stock which fell by a tick is not counted as unchanged."""
    move = (close / prev - 1) * 100
    return round(move, 2) or round(move, 4)


def year_range(dates: list[str], first: int, closes: list[float]) -> tuple[float, float]:
    """(highest, lowest) close since the last session on or before the same date a year earlier; (0, 0) when the history starts later."""
    a_year_ago = f"{int(dates[-1][:4]) - 1}{dates[-1][4:]}"
    start = sum(d <= a_year_ago for d in dates) - 1
    if start < first:
        return 0, 0
    year = closes[start - first:]
    return round(max(year), 2), round(min(year), 2)


def whole_name(name: str) -> str:
    """BSE and NSE's share list cut a name after 30 letters. When only its last word, Limited or Ltd, is cut, the rest of it is known."""
    m = re.search(r" (l|li|lim|limi|limit|limite|lt)$", name, re.I) if len(name) == 30 else None
    if not m:
        return name
    word = "Ltd" if m[1].lower() == "lt" else "Limited"
    return name[:m.start() + 1] + (word.upper() if name.isupper() else word)


def is_rights_entitlement(sym: str) -> bool:
    """NSE lists the right to subscribe to a rights issue for a few weeks as its own code, 'XYZ-RE' or 'XYZ-RE1'."""
    return bool(re.search(r"-RE\d?$", sym))


def load_names(navs: str) -> tuple[dict[str, str], dict[str, str], list[str]]:
    """(code -> name, code -> ISIN, lists that did not arrive): main board, SME companies, and funds under AMFI's name for them."""
    names: dict[str, str] = {}
    isins: dict[str, str] = {}
    missing = []
    for what, path, name_key, isin_key in (
        ("main board", "content/equities/EQUITY_L.csv", "NAME OF COMPANY", "ISIN NUMBER"),
        ("SME", "emerge/corporates/content/SME_EQUITY_L.csv", "NAME_OF_COMPANY", "ISIN_NUMBER"),
        ("funds", "content/equities/eq_etfseclist.csv", "", "ISINNUMBER"),
    ):
        rows = [r for r in nse.rows_of(nse.text_of(nse.fetch_bytes(f"{nse.ARCHIVE}/{path}", (10, 20, 40)))) if r.get("SYMBOL") and r.get(isin_key)]
        if not rows:
            missing.append(what)
        for r in rows:
            isins[r["SYMBOL"]] = r[isin_key].upper()
            if r.get(name_key):
                names[r["SYMBOL"]] = r[name_key]
    funds = {}
    for line in navs.splitlines():
        cols = [c.strip() for c in line.split(";")]
        if cols[0].isdigit() and len(cols) >= 6:
            funds.update({isin.upper(): cols[3] for isin in cols[1:3] if len(isin) == 12})
    if not funds:
        missing.append("fund names")
    for sym, isin in isins.items():
        if sym not in names and isin in funds:
            names[sym] = funds[isin]
    return names, isins, missing


def _members(slug: str) -> dict[str, str]:
    """{code: industry} of an index. Empty when the list did not arrive."""
    rows = nse.rows_of(nse.text_of(nse.fetch_bytes(f"{nse.ARCHIVE}/content/indices/ind_{slug}list.csv", (10, 20, 40))))
    return {r["SYMBOL"]: r.get("INDUSTRY", "") for r in rows if r.get("SYMBOL")}


def load_nifty500() -> dict[str, str]:
    return _members("nifty500")


def refresh_members(panel: dict, industries: dict[str, str]) -> None:
    """Who is in each sector and index, from NSE's own lists. A list that did not arrive stays as it was."""
    wanted = {**SECTOR_LISTS, **INDEX_LISTS}
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        got = dict(zip(wanted, pool.map(_members, wanted.values())))
    sectors, indices = panel["sectorMembers"], panel.setdefault("indexMembers", {})
    for name, members in got.items():
        if members:
            (sectors if name in SECTOR_LISTS else indices)[name] = list(members)
    if industries:
        for name in set(industries.values()):
            sectors[name] = [s for s in industries if industries[s] == name]


def load_bse(dates: list[str]) -> tuple[str, list[dict], int]:
    """
    (newest session BSE sent, its listings, sessions that did not arrive). A stock that last traded in one of the earlier
    sessions is included with that close and no change or volume; a bond is not.
    """
    def fetch(iso: str) -> bytes | None:
        status, raw = nse.get(BSE_BHAVCOPY.format(iso.replace("-", "")), (10, 20))
        return raw if status == 200 and iso.encode() in raw[:2000] else None

    newest = dates[::-1]
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        files = list(pool.map(lambda iso: nse.kept(f"bse_{iso}.csv", lambda: fetch(iso)), newest))
    latest = ""
    out: list[dict] = []
    seen: set[str] = set()
    for iso, raw in zip(newest, files):
        rows = []
        for r in nse.rows_of(nse.text_of(raw or b"")):
            sym, isin, close, prev = r.get("TCKRSYMB", "").upper(), r.get("ISIN", "").upper(), nse.number(r.get("CLSPRIC")), nse.number(r.get("PRVSCLSGPRIC"))
            group = r.get("SCTYSRS")
            if r.get("FININSTRMTP") != "STK" or group == RIGHTS or (latest and group in BONDS) or not sym or not close or sym in seen or isin in seen:
                continue
            rows.append({"sym": sym, "bseCode": r.get("FININSTRMID", ""), "isin": isin, "name": whole_name(r.get("FININSTRMNM") or sym), "close": round(close, 2),
                         "chg": 0.0 if latest or not prev else change(close, prev),
                         "vol": 0 if latest else int(nse.number(r.get("TTLTRADGVOL")) or 0),
                         "valCr": 0.0 if latest else round((nse.number(r.get("TTLTRFVAL")) or 0) / 1e7, 2)})
        if rows:
            latest = latest or iso
            out += rows
            seen.update(k for row in rows for k in (row["sym"], row["isin"]) if k)
    return latest, out, sum(not raw for raw in files)


def _plain(name: str) -> str:
    """A name without the words that do not tell companies apart."""
    words = re.sub(r"[^a-z0-9 ]+", " ", name.lower().replace("&", " and ").replace(".", "")).split()
    return " ".join(w for w in words if w not in {"limited", "ltd", "the", "company", "co", "corporation", "india"})


def former_names(changes: nse.CodeChanges, current: dict[str, str]) -> list[list[str]]:
    """[[code, earlier company name], ...] for companies NSE renamed. A name that fits more than one company is left out."""
    rows = nse.rows_of(nse.text_of(nse.fetch_bytes(f"{nse.ARCHIVE}/content/equities/namechange.csv", (10, 20, 40))))
    taken = {_plain(n) for n in current.values()}
    out: dict[str, set[tuple[str, str]]] = {}
    for r in rows:
        sym = nse.current_code(r.get("SYMBOL", ""), nse.day_of(r.get("EFFECTIVE DATE", "")), changes)
        old = r.get("OLD NAME OF THE COMPANY", "")
        if sym in current and _plain(old) and _plain(old) not in taken:
            out.setdefault(_plain(old), set()).add((sym, old))
    return sorted(list(min(found)) for found in out.values() if len({sym for sym, _ in found}) == 1)


def build(shards: list[dict], day: dict[str, nse.Day], names: dict[str, str], isins: dict[str, str], sectors: dict[str, str], changes: nse.CodeChanges,
          bse: tuple[str, list[dict], int], before: dict, restarted: list[dict]) -> dict:
    """
    The directory as of the newest session in `shards`. `day` is that session's price file. What did not arrive is taken from
    `before`, the directory as it was: BSE's stocks then stay under their own `bseDate`. `restarted` are the companies that came
    back with another number of shares: NSE's previous close for them was the price of another share.
    """
    as_of = shards[0]["asOf"]
    old = {nse.current_code(r[0], before["asOf"], changes): r for r in before.get("rows", []) if r[2] != "BSE"}
    bse_date, bse_rows, bse_gaps = bse
    if bse_date < before.get("bseDate", ""):
        bse_date, bse_rows, bse_gaps = before["bseDate"], [], 1
    by_isin, by_sym = {b["isin"]: b for b in bse_rows if b["isin"]}, {b["sym"]: b for b in bse_rows}
    filed = nse.under_current_codes(nse.share_capital(as_of), as_of, changes)
    dates = shards[0]["dates"]
    came_back = {(r["symbol"], r["date"]) for r in restarted}
    rows: list[list] = []
    for sym, d in ((s, d) for sh in shards for s, d in sh["stocks"].items()):
        if not any(d["v"][-RECENT_SESSIONS:]):
            continue
        was = old.get(sym)
        # Some codes mean one company on NSE and another on BSE, so the code alone counts only when the ISIN is not known.
        twin = by_isin.get(isins[sym]) if sym in isins else by_sym.get(sym)
        bse_code = twin["bseCode"] if twin else was[3] if was and bse_gaps else ""
        name = names.get(sym) or whole_name(was[1] if was and was[1] != sym else twin["name"] if twin else filed[sym].name if sym in filed else d["n"])
        t = day.get(sym)
        first = len(d["c"]) == 1  # its first day here: NSE's file has the price it is compared with
        prev = d["c"][-2] if not first else t.prev if t and t.prev and (sym, as_of) not in came_back else d["c"][-1]
        sector = sectors.get(sym, "") if sectors else was[9] if was else ""
        rows.append([sym, name, "NSE+BSE" if bse_code else "NSE", bse_code, round(d["c"][-1], 2), change(d["c"][-1], prev), t.qty if t else 0,
                     t.valCr if t else 0.0, t.deliv if t else 0.0, sector, shard_key(sym), int(isins.get(sym, "").startswith("INF")), *year_range(dates, d["o"], d["c"])])
    nse_count = len(rows)
    taken, listed = {r[0] for r in rows}, {isins[r[0]] for r in rows if r[0] in isins} | {r[3] for r in rows if r[3]}
    bse_only = [[b["sym"], b["name"], "BSE", b["bseCode"], b["close"], b["chg"], b["vol"], b["valCr"], 0.0, "", shard_key(b["sym"]), int(b["isin"].startswith("INF")), 0, 0]
                for b in bse_rows if b["isin"] not in listed and b["bseCode"] not in listed and re.match(r"^[A-Z0-9][A-Z0-9&-]{0,19}$", b["sym"])]
    if bse_gaps:
        # A stock that last traded in a session that did not arrive keeps its row. One with volume was in the newest file last
        # time: if it is in none now, it is a bond, or its file is the missing one and it is back with the next run.
        seen = listed | {b["bseCode"] for b in bse_rows}
        bse_only += [[r[0], whole_name(r[1]), *r[2:]] for r in before.get("rows", []) if r[2] == "BSE" and r[3] not in seen and (not bse_rows or not r[6])]
    rows += {r[0]: r for r in bse_only if r[0] not in taken}.values()
    rows.sort(key=lambda r: (-r[7], r[0]))
    current = {r[0]: r[1] for r in rows}
    return {
        "asOf": as_of, "bseDate": bse_date, "nseCount": nse_count, "bseOnlyCount": len(rows) - nse_count, "total": len(rows), "fields": FIELDS, "rows": rows,
        # For search: codes NSE replaced since the price history starts, and earlier names of companies. None of them is the
        # code or the name of anything listed today.
        "renamed": {o: now for o, (on, _) in sorted(changes.items()) if on >= shards[0]["dates"][0] and o not in current and (now := nse.current_code(o, "", changes)) in current},
        "formerNames": former_names(changes, {r[0]: r[1] for r in rows if not r[11]}) or before.get("formerNames", []),
    }
