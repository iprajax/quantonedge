"""
What NSE publishes about each session besides the closing price, in files the website loads only when a card asks for them:

- `candles/<year>/<letter + 0-3>.json`: every stock's close, open, high, low, number of trades and delivery share, and the days
  it touched its upper or lower price band. Prices are as traded that day, in paise; open, high and low are differences from the
  close. The website adjusts them for splits by comparing with its own adjusted close, so a past year's file never changes
  (except when a stock's code does) and only the current year is written each day.
- `index_days/<name>.json`: an index's open, high, low, close, P/E, P/B and dividend yield for every session.
- `payouts.json`: dividends by ex-date, past and announced.
- `stock_facts.json`: today's price band, surveillance stage, P/E, number of shares, margin funding and F&O position limit.
- `market_days.json`: by session, how many stocks touched a price band, margin funding in all, and F&O use against the limit.
- `pe_months.json`: each stock's P/E on the last session of a month.
- `meetings.json`: board meetings ahead.
- `day_ranges.json`: for each stock that traded in the newest session, what the stock screens need of the last 61 sessions' opens,
  highs, lows, trades and delivery, so that a screen does not load every candle; and by session, how much of a stock's trading
  was taken for delivery across the market. Worked out from the candles above, so it is never stored as the only copy of a figure.

One function reads one session, so the daily job and a rebuild from saved files give the same result. A source that does not
arrive leaves what is stored, under its own date.
"""
import datetime
import json
import re
import time
from pathlib import Path

import nse_files as nse
import stock_directory
import stored_prices as store

DATA = store.DATA_DIR
CANDLES = DATA / "candles"
INDEX_DAYS = DATA / "index_days"
PAYOUTS, FACTS_PATH, MARKET_DAYS, PE_MONTHS, MEETINGS, LIMIT_DAYS, PREOPEN, DAY_RANGES = (
    DATA / f"{name}.json" for name in ("payouts", "stock_facts", "market_days", "pe_months", "meetings", "limit_days", "preopen", "day_ranges"))
COLUMNS = ("c", "o", "h", "l", "n", "d")
PARTS = 4


def shard_of(sym: str) -> str:
    """First letter and a digit from 0 to 3, the same rule as the files in `company/`."""
    return f"{stock_directory.shard_key(sym)}{sum(map(ord, sym)) % PARTS}"


def paise(raw: str | None) -> int | None:
    value = nse.number(raw)
    return None if value is None else round(value * 100)


def write_if_changed(path: Path, data) -> bool:
    text = store.dump(data)
    if path.is_file() and path.read_text(encoding="utf-8") == text:
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return True


# ------------------------------------------------------------------------------------------------ candles
def parse_candles(text: str) -> dict[str, list]:
    """{code: [close, open − close, high − close, low − close, trades, delivery share in hundredths of a percent]}, prices in paise."""
    out: dict[str, list] = {}
    for r in nse.rows_of(text):
        sym, close = r.get("SYMBOL", ""), paise(r.get("CLOSE_PRICE"))
        if r.get("SERIES") not in nse.SERIES or not sym or not close or close <= 0 or (sym in out and r["SERIES"] != "EQ"):
            continue
        day = [paise(r.get(k)) for k in ("OPEN_PRICE", "HIGH_PRICE", "LOW_PRICE")]
        whole = all(day) and day[2] <= min(day[0], close) and day[1] >= max(day[0], close)  # a price outside its own range is a slip in the file
        share = nse.number(r.get("DELIV_PER"))
        out[sym] = [close, *([p - close for p in day] if whole else [None] * 3), int(nse.number(r.get("NO_OF_TRADES")) or 0), None if share is None else round(share * 100)]
    return out


def parse_band_hits(text: str) -> dict[str, str]:
    """{code: 'H', 'L' or 'HL'}: the stocks that touched their upper price band, their lower one, or both. NSE gives those a line for each."""
    hits: dict[str, str] = {}
    for r in nse.rows_of(text):
        side = r.get("HIGH/LOW")
        if r.get("SYMBOL") and r.get("SERIES") in nse.SERIES and side in ("H", "L"):
            hits[r["SYMBOL"]] = "".join(sorted({*hits.get(r["SYMBOL"], ""), side}))
    return hits


def put_candles(year: dict[str, dict], iso: str, rows: dict[str, list], hits: dict[str, str]) -> None:
    """Write one session into its year's files: the next one, or the newest one again. `year` is {file name: content}."""
    for sym in rows:
        year.setdefault(shard_of(sym), {"stocks": {}})
    dates = next((f["dates"] for f in year.values() if f.get("dates")), [])
    if iso not in dates:
        dates = [*dates, iso]
    at = dates.index(iso)
    for key, f in year.items():
        f["year"], f["dates"] = int(iso[:4]), dates
        for sym, s in f["stocks"].items():
            k = at - s["at"]
            row = rows.get(sym) or [0, None, None, None, 0, None]
            for name, value in zip(COLUMNS, row):
                s[name][k:] = [value]
            for name in ("up", "dn"):
                if name in s:
                    s[name] = [i for i in s[name] if i != at]
    for sym, row in rows.items():
        stocks = year[shard_of(sym)]["stocks"]
        if sym not in stocks:
            stocks[sym] = {"at": at, **{name: [value] for name, value in zip(COLUMNS, row)}}
        for side in hits.get(sym, ""):
            stocks[sym].setdefault("up" if side == "H" else "dn", []).append(at)


def load_year(year: int) -> dict[str, dict]:
    return {p.stem: json.loads(p.read_text(encoding="utf-8")) for p in sorted((CANDLES / str(year)).glob("*.json"))}


def save_year(year: int, files: dict[str, dict]) -> int:
    return sum(write_if_changed(CANDLES / str(year) / f"{key}.json", {"year": f["year"], "dates": f["dates"], "stocks": {s: f["stocks"][s] for s in sorted(f["stocks"])}})
               for key, f in files.items())


def join_renamed(files: dict[str, dict], changes: nse.CodeChanges) -> int:
    """Move each stock of one year whose code has changed since to the file of its new code."""
    moved = 0
    for f in list(files.values()):
        for old in list(f["stocks"]):
            s = f["stocks"][old]
            last = next((i for i in range(len(s["c"]) - 1, -1, -1) if s["c"][i]), 0)
            new = nse.current_code(old, f["dates"][s["at"] + last], changes)
            if new == old:
                continue
            del f["stocks"][old]
            there = files.setdefault(shard_of(new), {"year": f["year"], "dates": f["dates"], "stocks": {}})["stocks"]
            later = there.get(new)
            if later and later["at"] > s["at"]:
                cut = later["at"] - s["at"]
                hits = {k: sorted({*s.get(k, []), *later.get(k, [])}) for k in ("up", "dn") if k in s or k in later}
                s = {"at": s["at"], **{k: s[k][:cut] + later[k] for k in COLUMNS}, **hits}
            there[new] = s
            moved += 1
    return moved


# ------------------------------------------------------------------------------------------------ what the screens need of the last candles
RANGE_FIELDS = ("open", "high", "low", "high20", "high55", "narrowest6", "spell3", "spell2", "spell1", "trades", "lot", "lot20", "delivery", "delivery20")
SPELL = 20  # sessions


def last_ranges(days: list[tuple]) -> list:
    """
    One stock's row from its last sessions with a trade, oldest first: [(open, high, low, trades, shares, delivery % or None), …].
    Columns: the last day's open, high and low; the highest high of the 20 and 55 days before it; the narrowest high − low of the
    6 days before it; highest high over lowest low in % of three spells of 20 days, oldest first, the newest ending on the last day;
    the last day's trades and shares per trade; shares per trade over the 20 days before it; delivery share on the last day, and
    of all shares traded in the 20 days before it. None where too few days are held.
    """
    before, (o, h, l, trades, shares, delivered) = days[:-1], days[-1]
    highest = lambda n: round(max(d[1] for d in before[-n:]), 2) if len(before) >= n else None
    spells = [days[len(days) - k * SPELL:][:SPELL] if len(days) >= k * SPELL else [] for k in (3, 2, 1)]
    month = before[-SPELL:] if len(before) >= SPELL else []
    known = [d for d in month if d[5] is not None]
    return [round(o, 2), round(h, 2), round(l, 2), highest(20), highest(55), round(min(d[1] - d[2] for d in before[-6:]), 2) if len(before) >= 6 else None,
            *(round((max(d[1] for d in s) / min(d[2] for d in s) - 1) * 100, 2) if s else None for s in spells),
            trades, round(shares / trades, 1), round(sum(d[4] for d in month) / sum(d[3] for d in month), 1) if month else None,
            delivered, round(sum(d[5] * d[4] for d in known) / sum(d[4] for d in known), 2) if known else None]


def delivery_day(rows: list[tuple[float, float]], least: float = 1e7) -> list:
    """[(₹ traded, delivery %), …] of one session -> [stocks with ₹1 crore or more traded, their 10th, 25th, 50th, 75th and 90th percentile, share of all the money traded]."""
    big = sorted(share for value, share in rows if value >= least)
    at = lambda q: round(big[round(q * (len(big) - 1))], 2)
    return [len(big), *(at(q) for q in (0.1, 0.25, 0.5, 0.75, 0.9)), round(sum(v * s for v, s in rows) / sum(v for v, _ in rows), 2)] if big else [0, *[None] * 6]


def day_ranges(panel: dict, shards: list[dict]) -> dict:
    """{"dates": […], "fields": […], "stocks": {code: row}, "delivery": {name: [one value a session]}}, from the candle files as saved. Prices are adjusted for splits."""
    dates = panel["dates"][-(3 * SPELL + 1):]
    first, at = len(panel["dates"]) - len(dates), {d: i for i, d in enumerate(dates)}
    prices = {sym: (s["o"], s["c"], s["v"]) for sh in shards for sym, s in sh["stocks"].items()}
    days: dict[str, list[tuple]] = {}
    newest, by_day = set(), [[] for _ in dates]
    for year in sorted({d[:4] for d in dates}):
        for f in load_year(int(year)).values():
            for sym, s in f["stocks"].items():
                begins, closes, volumes = prices.get(sym, (0, [], []))
                for iso, c, o, h, l, n, d in zip(f["dates"][s["at"]:], *(s[k] for k in COLUMNS)):
                    i = at.get(iso)
                    k = -1 if i is None else first + i - begins
                    if not c or o is None or not n or not 0 <= k < len(closes) or not closes[k]:
                        continue
                    by = closes[k] / c
                    share = None if d is None else d / 100
                    days.setdefault(sym, []).append(((c + o) * by, (c + h) * by, (c + l) * by, n, volumes[k], share))
                    if share is not None:
                        by_day[i].append((closes[k] * volumes[k], share))
                    if i == len(dates) - 1:
                        newest.add(sym)
    spread = [delivery_day(rows) for rows in by_day]
    return {"dates": dates, "fields": list(RANGE_FIELDS), "stocks": {s: last_ranges(days[s]) for s in sorted(newest)},
            "delivery": {name: [row[i] for row in spread] for i, name in enumerate(("stocks", "p10", "p25", "p50", "p75", "p90", "money"))}}


# ------------------------------------------------------------------------------------------------ indices
def index_file(name: str) -> str:
    """'Nifty 50' -> 'nifty_50'."""
    return re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")


def parse_index_days(text: str) -> dict[str, list]:
    """{index in lower case: [close, open, high, low, P/E, P/B, dividend yield]}; None where NSE gives '-'."""
    out = {}
    for r in nse.rows_of(text):
        close = nse.number(r.get("CLOSING INDEX VALUE"))
        if not r.get("INDEX NAME") or not close:
            continue
        day = [nse.number(r.get(k)) for k in ("OPEN INDEX VALUE", "HIGH INDEX VALUE", "LOW INDEX VALUE")]
        whole = all(day) and day[2] <= min(day[0], close) + 0.011 and day[1] >= max(day[0], close) - 0.011
        out[r["INDEX NAME"].lower()] = [close, *(day if whole else [None] * 3), *(nse.number(r.get(k)) or None for k in ("P/E", "P/B", "DIV YIELD"))]
    return out


INDEX_COLUMNS = ("c", "o", "h", "l", "pe", "pb", "dy")


def put_index_day(files: dict[str, dict], names: dict[str, str], iso: str, rows: dict[str, list]) -> None:
    """`names` is {index in lower case: its name on the website}. A session an index has no value for is left out of its file."""
    for low, row in rows.items():
        if low not in names:
            continue
        f = files.setdefault(index_file(names[low]), {"index": names[low], "dates": [], **{k: [] for k in INDEX_COLUMNS}})
        at = f["dates"].index(iso) if iso in f["dates"] else len(f["dates"])
        if at == len(f["dates"]) and f["dates"] and f["dates"][-1] > iso:  # a late value belongs before the newest one
            at = next(i for i, d in enumerate(f["dates"]) if d > iso)
            f["dates"].insert(at, iso)
            for k, v in zip(INDEX_COLUMNS, row):
                f[k].insert(at, v)
            continue
        f["dates"][at:at + 1] = [iso]
        for k, v in zip(INDEX_COLUMNS, row):
            f[k][at:at + 1] = [v]


# ------------------------------------------------------------------------------------------------ dividends
KINDS = (("special", r"SPECIAL\s*DIV|SPL?\s*DI?V|SPL?(?=/)"), ("interim", r"INT(?:ERIM)?\s*DI?V|INT(?=/)|\bNTDIV|\bINDIV"), ("final", r"G?DIV(?:IDEND)?|DI?V|DI(?=-)"))
KIND_WORDS = re.compile("|".join(f"(?P<{kind}>{words})" for kind, words in KINDS), re.I)


def dividends(purpose: str) -> list[tuple[str, float]]:
    """
    'INTDIV- RS10 SPLDV RS 66' -> [("interim", 10), ("special", 66)]. NSE calls a final dividend just 'DIV'. One amount after two
    kinds is their sum and is kept as 'final'. Empty when the wording names no amount.
    """
    parts = [p for p in re.split(r"/(?=BONUS|FV|SPLT|RIGHT|RGHT|BUY)|(?<=\d)/(?=AGM|EGM)", purpose, flags=re.I) if re.search(r"D[I]?V|DI-", p, re.I) and not re.match(r"BONUS|FV|RIGHT|RGHT|BUY", p, re.I)]
    text = re.sub(r"\bR[SE]?\.(?=\s*\d)", "RS ", " ".join(parts), flags=re.I)
    kinds = [m.lastgroup for m in KIND_WORDS.finditer(text)]
    amounts = [float(a) for a in re.findall(r"\d+(?:\.\d+)?|\.\d+", text)]
    if not kinds or not amounts or len(amounts) > len(kinds):
        return []
    if len(amounts) < len(kinds):
        return [("final", amounts[0])] if len(amounts) == 1 else []
    return [(kind, amount) for kind, amount in zip(kinds, amounts) if amount > 0]


def parse_payouts(bundle: bytes, iso: str, changes: nse.CodeChanges) -> list[tuple[str, str, str, float]]:
    """(code, ex-date, kind, rupees a share) for what goes ex on that day or later."""
    out = []
    for r in nse.rows_of(nse.unzip_member(bundle, "bc")):
        ex = nse.day_of(r.get("EX_DT", ""))
        if r.get("SERIES") in nse.SERIES and ex >= iso:
            out += [(nse.current_code(r["SYMBOL"], iso, changes), ex, kind, amount) for kind, amount in dividends(r.get("PURPOSE", ""))]
    return list(dict.fromkeys(out))


def put_payouts(data: dict, iso: str, found: list[tuple[str, str, str, float]], ledger: dict) -> None:
    """
    `data["paid"]` is {code: [[ex-date, kind, amount as paid, amount per share of today], …]}, oldest first. Announced ones are
    kept apart in `data["ahead"]`, because companies move those dates: each run replaces them.
    """
    paid = data.setdefault("paid", {})
    for sym, ex, kind, amount in found:
        if ex == iso:
            rows = paid.setdefault(sym, [])
            if [ex, kind, amount] not in [r[:3] for r in rows]:
                rows.append([ex, kind, amount, amount])
    data["ahead"] = sorted([ex, sym, kind, amount] for sym, ex, kind, amount in found if ex > iso)
    data["asOf"] = iso
    splits: dict[str, list] = {}
    for a in ledger.get("applied", []):
        if a["kind"] == "split":
            splits.setdefault(a["symbol"], []).append((a["exDate"], a["ratio"]))
    for sym, rows in paid.items():
        rows.sort(key=lambda r: (r[0], r[1]))
        for r in rows:
            ratio = 1.0
            for on, by in splits.get(sym, []):
                ratio *= by if on > r[0] else 1
            r[3] = round(r[2] * ratio, 4)


# ------------------------------------------------------------------------------------------------ board meetings
TOPICS = r"(?:Financial Results|Dividend|Fund Raising|Bonus|Stock Split|Buyback|Voluntary Delisting|Scheme of Arrangement|Other business matters)"


def parse_meetings(text: str) -> list[tuple[str, str, str]]:
    """(code, date, purpose) from 'Asian Paints Limited ASIANPAINT : 19-JAN-2027 : Financial Results/Dividend This is to inform…'."""
    out = []
    for line in text.splitlines()[1:]:
        m = re.search(r"(\S+) +: +(\d{1,2}-[A-Z]{3}-\d{4}) +: +", line[:250], re.I)
        said = m and re.match(rf"{TOPICS}(?:/{TOPICS})*", line[m.end():])
        if said and (on := nse.day_of(m[2])):
            out.append((m[1], on, said[0]))
    return list(dict.fromkeys(out))


def put_meetings(data: dict, iso: str, today: str, found: list[tuple[str, str, str]], changes: nse.CodeChanges) -> None:
    """`data["ahead"]` is [[date, code, purpose], …] from today on. A company that names a new date for the same purpose replaces its old one."""
    ahead = {(sym, purpose): on for on, sym, purpose in data.get("ahead", [])}
    ahead |= {(nse.current_code(sym, iso, changes), purpose): on for sym, on, purpose in found}
    data["ahead"] = sorted([on, sym, purpose] for (sym, purpose), on in ahead.items() if on >= today)
    data["asOf"] = iso


# ------------------------------------------------------------------------------------------------ one row a stock
FACTS = ("band", "pe", "peAdjusted", "shares", "face", "marginShares", "marginLakh", "limitShares", "openShares", "nextDay", "asm", "gsm", "esm", "varMargin", "allMargin", "soldShort")
# Which source each column comes from, so each keeps its own date.
SOURCES = {"band": ("band",), "pe": ("pe", "peAdjusted"), "shares": ("shares", "face"), "margin": ("marginShares", "marginLakh"), "limit": ("limitShares", "openShares", "nextDay"),
           "asm": ("asm",), "gsm": ("gsm",), "esm": ("esm",), "var": ("varMargin", "allMargin"), "short": ("soldShort",)}


def parse_bands(text: str) -> dict[str, tuple]:
    """{code: (price band in percent, 0 when it has none,)}."""
    out: dict[str, tuple] = {}
    for r in nse.rows_of(text):
        if r.get("SERIES") in nse.SERIES and r.get("BAND") and (r["SYMBOL"] not in out or r["SERIES"] == "EQ"):
            out[r["SYMBOL"]] = (0 if r["BAND"].lower() == "no band" else nse.number(r["BAND"]),)
    return out


def parse_band_changes(text: str) -> list[list]:
    """[[code, old band, new band], …] in percent, 0 for none."""
    band = lambda raw: 0 if "no" in raw.lower() else nse.number(raw)
    return [[r["SYMBOL"], band(r.get("FROM", "")), band(r.get("TO", ""))] for r in nse.rows_of(text) if r.get("SYMBOL") and r.get("SERIES") in nse.SERIES]


def parse_pe(text: str) -> dict[str, tuple]:
    """{code: (P/E, P/E adjusted for share changes since the results)}. Blank for a loss."""
    return {r["SYMBOL"]: pair for r in nse.rows_of(text.lstrip()) if r.get("SYMBOL") and any(pair := (nse.number(r.get("SYMBOL P/E")) or None, nse.number(r.get("ADJUSTED P/E")) or None))}


def put_pe_month(data: dict, iso: str, rows: dict[str, tuple]) -> None:
    """`data` is {"dates": [the last session read of each month], "stocks": {code: [P/E on each, None when it had none]}}."""
    dates, stocks = data.setdefault("dates", []), data.setdefault("stocks", {})
    if dates and dates[-1][:7] == iso[:7]:
        if iso < dates[-1]:
            return
        dates.pop()
        for s in stocks.values():
            s.pop()
    dates.append(iso)
    for sym in {*stocks, *(s for s, r in rows.items() if r[0])}:
        stocks.setdefault(sym, [None] * (len(dates) - 1)).append((rows.get(sym) or (None,))[0])
    data["stocks"] = {s: stocks[s] for s in sorted(stocks) if any(stocks[s])}


def parse_margin(text: str) -> tuple[dict[str, tuple], dict[str, float]]:
    """({code: (shares bought with borrowed money, ₹ lakh lent)}, {start, added, closed, end} in ₹ lakh for the whole market)."""
    total = dict(zip(("start", "added", "closed", "end"), (float(v) for v in re.findall(r"^[1-4],[^,]+,\s*([\d.]+)", text, re.M))))
    head = text.find("Symbol,Name")
    rows = {}
    for r in nse.rows_of(text[head:]) if head >= 0 else []:
        shares, lent = (nse.number(next((v for k, v in r.items() if k.startswith(name)), "")) for name in ("QTY FIN", "AMT FIN"))
        if r.get("SYMBOL") and shares is not None and lent is not None:
            rows[r["SYMBOL"]] = (int(shares), lent)
    return rows, total if len(total) == 4 else {}


def parse_limits(text: str) -> dict[str, tuple]:
    """{code: (most shares all open contracts may cover, shares they cover now, room left for the next day; 0 when it is banned)}."""
    return {r["NSE SYMBOL"]: (int(nse.number(r["MWPL"])), round(nse.number(r["FUTURE EQUIVALENT OPEN INTEREST"]) or 0), int(nse.number(r["LIMIT FOR NEXT DAY"]) or 0))
            for r in nse.rows_of(text) if r.get("NSE SYMBOL") and nse.number(r.get("MWPL"))}


def put_facts(data: dict, source: str, on: str, rows: dict[str, tuple]) -> None:
    """Replace one source's columns for every stock. Called only with a file that arrived."""
    columns = [FACTS.index(c) for c in SOURCES[source]]
    data["fields"] = list(FACTS)
    stocks = data.setdefault("stocks", {})
    for sym in {*stocks, *rows}:
        row = stocks.setdefault(sym, [None] * len(FACTS))
        for c, value in zip(columns, rows.get(sym) or [None] * len(columns)):
            row[c] = value
    data["stocks"] = {s: stocks[s] for s in sorted(stocks) if any(v is not None for v in stocks[s])}
    data.setdefault("dates", {})[source] = on


# ------------------------------------------------------------------------------------------------ sessions
def read_session(iso: str) -> dict:
    """Everything the two files of one session hold, before codes are brought up to date."""
    bundle = nse.daily_zip(iso)
    return {"candles": parse_candles(nse.price_text(iso) or ""), "hits": parse_band_hits(nse.unzip_member(bundle, "bh")), "indices": parse_index_days(nse.index_text(iso))}


def put_market_day(data: dict, iso: str, **values) -> None:
    """`data` is {"dates": […], name: [one value a session, None when it is not known]}."""
    dates = data.setdefault("dates", [])
    if iso not in dates:
        at = next((i for i, d in enumerate(dates) if d > iso), len(dates))
        dates.insert(at, iso)
        for name, column in data.items():
            if name != "dates":
                column.insert(at, None)
    for name, value in values.items():
        data.setdefault(name, [None] * len(dates))[dates.index(iso)] = value


def put_session(iso: str, read: dict, changes: nse.CodeChanges, held: set[str], year: dict, index_files: dict, names: dict[str, str], market: dict) -> bool:
    """Write one session into the files in memory. `held` are the stocks with a price history here. False when its price file is missing."""
    rows = {s: r for s, r in nse.under_current_codes(read["candles"], iso, changes).items() if s in held}
    if not rows:
        return False
    hits = nse.under_current_codes(read["hits"], iso, changes)
    put_candles(year, iso, rows, hits)
    put_index_day(index_files, names, iso, read["indices"])
    touched = [hits[s] for s in rows if s in hits]
    put_market_day(market, iso, stocks=len(rows), trades=sum(r[4] for r in rows.values()), upper=sum("H" in t for t in touched), lower=sum("L" in t for t in touched),
                   both=touched.count("HL"))
    return True


# ------------------------------------------------------------------------------------------------ lists NSE keeps on its website
API = "https://www.nseindia.com/api"
ROMAN = {"I": 1, "II": 2, "III": 3, "IV": 4, "V": 5, "VI": 6}


def parse_asm(raw: bytes) -> dict[str, tuple]:
    """{code: ("L2",)}: long-term (L) or short-term (S) additional surveillance, and its stage."""
    lists = json.loads(raw)
    return {r["symbol"]: (f"{letter}{ROMAN[r['asmSurvIndicator'].split()[-1]]}",) for key, letter in (("shortterm", "S"), ("longterm", "L")) for r in lists[key]["data"]
            if r["asmSurvIndicator"].split()[-1] in ROMAN}


def staged(raw: bytes, words: str) -> dict[str, tuple]:
    """{code: (stage,)}, read from NSE's own description, such as 'ESM Stage II and GSM Stage 0'."""
    rows = json.loads(raw)
    out = {}
    for r in rows if isinstance(rows, list) else rows["data"]:
        m = re.search(rf"(?:{words})[^,]*?Stage\s*-?\s*([0IV]+)\b", r["survDesc"], re.I)
        if m or re.search(rf"Shortlisted under (?:{words})", r["survDesc"], re.I):
            out[r["symbol"]] = (ROMAN.get(m[1].upper(), 0) if m else 0,)
    return out


def parse_var(text: str) -> dict[str, tuple]:
    """{code: (margin for price swings, all margins together)} in percent of the trade's value, from NSE Clearing's last file of the day."""
    rows = (line.split(",") for line in text.splitlines() if line.startswith("20,"))
    return {r[1]: (nse.number(r[6]), nse.number(r[9])) for r in rows if len(r) > 9 and r[2] in nse.SERIES}


def parse_short(text: str) -> tuple[str, dict[str, tuple]]:
    """(the session it is about, {code: (shares sold short,)}). The file is out on the next trading day."""
    rows = nse.rows_of(text)
    return (nse.day_of(rows[0].get("TRADE DATE", "")) if rows else ""), {r["SYMBOL NAME"]: (int(nse.number(r["QUANTITY"]) or 0),) for r in rows if r.get("SYMBOL NAME")}


def parse_preopen(raw: bytes) -> dict:
    """{"at": when, "stocks": {code: [opening price found, previous close, shares matched, shares wanted, shares offered]}} from the 9:00 to 9:08 auction."""
    stocks, at = {}, ""
    for r in json.loads(raw)["data"]:
        m, book = r["metadata"], r["detail"]["preOpenMarket"]
        if m.get("iep") and m.get("previousClose"):
            stocks[m["symbol"]] = [m["iep"], m["previousClose"], m.get("finalQuantity") or 0, book.get("totalBuyQuantity") or 0, book.get("totalSellQuantity") or 0]
            at = max(at, _moment(book.get("lastUpdateTime", "")))
    return {"at": at, "stocks": {s: stocks[s] for s in sorted(stocks)}}


def _moment(raw: str) -> str:
    """'11-Dec-2026 09:09:30' -> '2026-12-11 09:09'."""
    day, _, clock = raw.partition(" ")
    return f"{nse.day_of(day)} {clock[:5]}".strip()


class Queue:
    """One request at a time, a second apart. After NSE's first refusal nothing more is asked in this run."""

    def __init__(self, pause: float = 1.0):
        self.pause, self.refused, self.failed = pause, False, []
        self.log: list[str] = []

    def get(self, name: str, url: str) -> bytes:
        """The file, or nothing. A source that gave no answer is added to `failed`; one that is not published yet is not."""
        if not self.refused:
            status, raw = nse.get(url, (10, 25))
            time.sleep(self.pause)
            if status == 200 and raw:
                return raw
            if status == 404:
                return b""
            self.refused = status in (403, 429)
            self.log.append(f"{name}: {status or 'dropped'} {url.rsplit('/', 1)[-1]}")
        if name not in self.failed:
            self.failed.append(name)
        return b""


def update_lists(panel: dict, today: datetime.date, changes: nse.CodeChanges, facts: dict, limits: dict, market: dict, ask: Queue) -> dict | None:
    """Fetch today's lists into the files in memory. Returns the pre-open auction when a newer one arrived."""
    days = [datetime.date.fromisoformat(d) for d in panel["dates"][-2:][::-1]]  # the newest session, then the one before, whose file may be the last one out
    asked = [today, *days] if today not in days else days
    current = lambda rows, iso: nse.under_current_codes(rows, iso, changes)

    def dated(name: str, form: str) -> tuple[str, bytes]:
        """(session, file) of the newest session whose file is out and not stored yet."""
        for day in days:
            iso = day.isoformat()
            if facts.get("dates", {}).get(name, "") >= iso:
                break
            raw = ask.get(name, f"{nse.ARCHIVE}/{day.strftime(form)}")
            if raw:
                return iso, raw
        return "", b""

    iso, raw = dated("pe", "content/equities/peDetail/PE_%d%m%y.csv")
    if raw and (rows := parse_pe(nse.text_of(raw))):
        put_facts(facts, "pe", iso, current(rows, iso))
    iso, raw = dated("margin", "content/equities/mrg_trading_%d%m%y.zip")
    if raw:
        rows, total = parse_margin(nse.unzip_member(raw, "mrg_trading"))
        if rows:
            put_facts(facts, "margin", iso, current(rows, iso))
            put_market_day(market, iso, marginEnd=total.get("end"), marginAdded=total.get("added"), marginClosed=total.get("closed"))
    iso, raw = dated("limit", "archives/nsccl/mwpl/combineoi_%d%m%Y.zip")
    if raw and (rows := parse_limits(nse.unzip_member(raw, "combineoi"))):
        put_facts(facts, "limit", iso, current(rows, iso))
        put_limit_day(limits, iso, current(rows, iso))
    iso, raw = dated("var", "archives/nsccl/var/C_VAR1_%d%m%Y_6.DAT")
    if raw and (rows := parse_var(nse.text_of(raw))):
        # The file also names thousands of codes that no longer trade.
        put_facts(facts, "var", iso, {s: r for s, r in current(rows, iso).items() if s in facts.get("stocks", {})})

    raw = ask.get("band", f"{nse.ARCHIVE}/content/equities/sec_list.csv")
    if raw and (rows := parse_bands(nse.text_of(raw))):
        put_facts(facts, "band", today.isoformat(), rows)
    for day in asked:
        if day.isoformat() in facts.get("bandDays", []):
            break
        raw = ask.get("band changes", f"{nse.ARCHIVE}/content/equities/eq_band_changes_{day:%d%m%Y}.csv")
        if raw:
            put_band_changes(facts, day.isoformat(), parse_band_changes(nse.text_of(raw)))
            break
    for day in asked:
        if facts.get("shortRead", "") >= day.isoformat():
            break
        raw = ask.get("short", f"{nse.ARCHIVE}/archives/equities/shortSelling/shortselling_{day:%d%m%Y}.csv")
        iso, rows = parse_short(nse.text_of(raw)) if raw else ("", {})
        if iso:
            put_facts(facts, "short", iso, current(rows, iso))
            put_market_day(market, iso, soldShort=sum(q for q, in rows.values()))
            facts["shortRead"] = day.isoformat()
            break
    for name, path, read in (("asm", "reportASM", parse_asm), ("gsm", "reportGSM", lambda b: staged(b, "GSM|Graded Surveillance Measure")), ("esm", "reportESM", lambda b: staged(b, "ESM|Enhanced Surveillance Measure"))):
        try:
            rows = read(ask.get(name, f"{API}/{path}") or b"null")
        except (ValueError, TypeError, KeyError):
            rows = None
        if rows:
            put_facts(facts, name, today.isoformat(), rows)
    try:
        return parse_preopen(ask.get("pre-open", f"{API}/market-data-pre-open?key=ALL") or b"null")
    except (ValueError, TypeError, KeyError):
        return None


def put_band_changes(facts: dict, iso: str, rows: list[list], most: int = 40) -> None:
    """`facts["bandChanges"]` is {date: [[code, old band, new band], …]} for the last `most` days read."""
    kept = {**facts.get("bandChanges", {}), iso: rows}
    facts["bandChanges"] = {d: kept[d] for d in sorted(kept)[-most:]}
    facts["bandDays"] = list(facts["bandChanges"])


def put_limit_day(data: dict, iso: str, rows: dict[str, tuple], most: int = 250) -> None:
    """`data` is {"dates": […], "stocks": {code: [open F&O contracts in hundredths of a percent of the limit, None when not in F&O]}}."""
    dates, stocks = data.setdefault("dates", []), data.setdefault("stocks", {})
    if iso in dates:
        return
    at = next((i for i, d in enumerate(dates) if d > iso), len(dates))
    for sym in {*stocks, *rows}:
        limit, used, _ = rows.get(sym) or (0, 0, 0)
        stocks.setdefault(sym, [None] * len(dates)).insert(at, round(used / limit * 10000) if limit else None)
    dates.insert(at, iso)
    data["dates"] = dates[-most:]
    data["stocks"] = {s: stocks[s][-most:] for s in sorted(stocks) if any(v is not None for v in stocks[s][-most:])}


# ------------------------------------------------------------------------------------------------ the daily run
def update(missing: list[str], panel: dict, shards: list[dict], ledger: dict, changes: nse.CodeChanges, today: datetime.date, pause: float = 1.0) -> None:
    """Bring every file here up to the newest stored session. Sources that did not answer are added to `missing`."""
    held = {s for sh in shards for s in sh["stocks"]}
    names = {n.lower(): n for n in panel["indices"]}
    market, payouts, facts, limits, pe, meetings = (store.read_json(p, {}) for p in (MARKET_DAYS, PAYOUTS, FACTS_PATH, LIMIT_DAYS, PE_MONTHS, MEETINGS))
    newest = panel["asOf"]
    priced = [d for d, n in zip(market.get("dates", []), market.get("stocks", [])) if n]
    # The newest stored session is read again: NSE rewrites its file late in the evening, when delivery is settled.
    todo = [d for d in panel["dates"] if d >= (priced[-1] if priced else panel["dates"][0])]
    years = {int(d[:4]) for d in todo}
    files = {y: load_year(y) for y in years}
    recent = (today - datetime.timedelta(days=45)).isoformat()
    if any(on >= recent for on, _ in changes.values()):
        for y in {int(p.name) for p in CANDLES.glob("20*")} | years:
            files.setdefault(y, load_year(y))
            join_renamed(files[y], changes)
        for data in (payouts.get("paid", {}), pe.get("stocks", {})):
            for old in [s for s in data if s in changes and (now := nse.current_code(s, recent, changes)) != s and now not in data]:
                data[nse.current_code(old, recent, changes)] = data.pop(old)
    index_files = {p.stem: json.loads(p.read_text(encoding="utf-8")) for p in INDEX_DAYS.glob("*.json")}
    for iso in todo:
        if not put_session(iso, read_session(iso), changes, held, files[int(iso[:4])], index_files, names, market):
            missing.append("Daily price details")
            break
        bundle = nse.daily_zip(iso)
        if bundle:
            put_payouts(payouts, iso, [p for p in parse_payouts(bundle, iso, changes) if p[0] in held], ledger)
            put_meetings(meetings, iso, today.isoformat(), parse_meetings(nse.unzip_member(bundle, "bm")), changes)
    capital = nse.under_current_codes(nse.share_capital(newest), newest, changes)
    if capital:
        put_facts(facts, "shares", newest, {s: (c.shares, c.face) for s, c in capital.items() if s in held})
    ask = Queue(pause)
    preopen = update_lists(panel, today, changes, facts, limits, market, ask)
    missing += [f"NSE {name}" for name in ask.failed]
    if (ratios := facts.get("dates", {}).get("pe")) and ratios >= (pe.get("dates") or [""])[-1]:
        at = FACTS.index("pe")
        put_pe_month(pe, ratios, {s: (r[at],) for s, r in facts["stocks"].items() if s in held})
    for y, year in files.items():
        save_year(y, year)
    for name, f in index_files.items():
        write_if_changed(INDEX_DAYS / f"{name}.json", f)
    if preopen and preopen["stocks"] and preopen["at"] > store.read_json(PREOPEN, {}).get("at", ""):
        write_if_changed(PREOPEN, preopen)
    for path, data in ((MARKET_DAYS, market), (PAYOUTS, payouts), (FACTS_PATH, facts), (LIMIT_DAYS, limits), (PE_MONTHS, pe), (MEETINGS, meetings), (DAY_RANGES, day_ranges(panel, shards))):
        write_if_changed(path, data)
    print(f"Session details: {len(todo)} session(s) read, lists dated {facts.get('dates', {})}, no answer from: {', '.join(ask.failed) or 'none'}{f" ({'; '.join(ask.log)})" if ask.log else ''}")
