"""
NSE's public daily files: prices, index closes, the end-of-day bundle and the list of code changes.

Shared by the daily job and the full rebuild, so both read a file the same way. Set `KEEP` to a folder to keep what is
downloaded; the rebuild reads about 2,300 files and can then be run again without fetching them twice.
"""
import csv
import datetime
import functools
import io
import subprocess
import zipfile
from pathlib import Path
from typing import NamedTuple

UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
ARCHIVE = "https://nsearchives.nseindia.com"
IST = datetime.timezone(datetime.timedelta(hours=5, minutes=30))
SERIES = {"EQ", "BE", "BZ", "SM", "ST"}
KEEP: Path | None = None


def get(url: str, waits: tuple[int, ...] = (8, 15, 25)) -> tuple[int, bytes]:
    """(HTTP status, body); status 0 when nothing answered. One try per wait: NSE answers in under a second or hangs."""
    status = 0
    for wait in waits:
        try:
            r = subprocess.run(["curl", "-sL", "--max-time", str(wait), "-A", UA, "-w", "%{stderr}%{http_code}", url], capture_output=True, timeout=wait + 5)
        except subprocess.TimeoutExpired:
            continue
        status = int(r.stderr[-3:] or 0) if r.returncode == 0 else 0
        if status == 200 and r.stdout:
            return status, r.stdout
        if status == 404:
            break
    return status, b""


def fetch_bytes(url: str, waits: tuple[int, ...] = (8, 15, 25)) -> bytes:
    return get(url, waits)[1]


def text_of(raw: bytes) -> str:
    return raw.decode("utf-8", "replace")


def number(raw: str | None) -> float | None:
    try:
        return float((raw or "").replace(",", "").strip())
    except ValueError:
        return None


def rows_of(text: str) -> list[dict[str, str]]:
    """CSV rows with the stray spaces NSE leaves in names and values removed."""
    return [{(k or "").strip().upper(): (v or "").strip() for k, v in r.items() if isinstance(v, str)} for r in csv.DictReader(io.StringIO(text))]


def day_of(raw: str) -> str:
    """'01-Jan-2027', '30-DEC-2026', '12/06/2025' or '2025-10-15' -> ISO; '' when it is none of these."""
    for form in ("%d-%b-%Y", "%Y-%m-%d", "%d/%m/%Y"):
        try:
            return datetime.datetime.strptime((raw or "").strip().title(), form).date().isoformat()
        except ValueError:
            continue
    return ""


def kept(name: str, fetch) -> bytes | None:
    """The saved copy of a file, or what `fetch` brings. An empty file means NSE has none for that day; None, no answer."""
    if KEEP and (KEEP / name).is_file():
        return (KEEP / name).read_bytes()
    raw = fetch()
    if KEEP and raw is not None:
        KEEP.mkdir(parents=True, exist_ok=True)
        (KEEP / name).write_bytes(raw)
    return raw


# ------------------------------------------------------------------------------------------------ daily price file
class Day(NamedTuple):
    close: float
    qty: int
    valCr: float
    deliv: float
    prev: float | None
    open: float | None


def session_date(text: str) -> str:
    """Trading date written inside sec_bhavdata_full. On a holiday NSE serves the previous session's file under the holiday's name."""
    row = next(csv.DictReader(io.StringIO(text)), None) or {}
    return day_of(next((v or "" for k, v in row.items() if k and k.strip().upper() == "DATE1"), ""))


@functools.lru_cache(maxsize=8)
def price_text(iso: str) -> str | None:
    """That session's price file; '' when the market was closed (or the file is not out yet); None when NSE did not answer."""
    def fetch() -> bytes | None:
        status, raw = get(f"{ARCHIVE}/products/content/sec_bhavdata_full_{iso[8:]}{iso[5:7]}{iso[:4]}.csv", (10, 20, 40))
        if status == 200:
            return raw if session_date(text_of(raw)) == iso else b""
        return b"" if status == 404 else None

    raw = kept(f"prices_{iso}.csv", fetch)
    return None if raw is None else text_of(raw)


def parse_prices(text: str, series: set[str] = SERIES) -> dict[str, Day]:
    """{code: that day's trade}, from the full price file. The main series (EQ) wins over the others."""
    out: dict[str, Day] = {}
    for r in rows_of(text):
        sym, close = r.get("SYMBOL", ""), number(r.get("CLOSE_PRICE"))
        if r.get("SERIES") not in series or not sym or not close or close <= 0 or (sym in out and r["SERIES"] != "EQ"):
            continue
        out[sym] = Day(round(close, 2), int(number(r.get("TTL_TRD_QNTY")) or 0), round((number(r.get("TURNOVER_LACS")) or 0) / 100, 2),
                       round(number(r.get("DELIV_PER")) or 0, 1), number(r.get("PREV_CLOSE")), number(r.get("OPEN_PRICE")))
    return out


# ------------------------------------------------------------------------------------------------ daily index file
def index_text(iso: str) -> str:
    def fetch() -> bytes | None:
        return fetch_bytes(f"{ARCHIVE}/content/indices/ind_close_all_{iso[8:]}{iso[5:7]}{iso[:4]}.csv") or None

    return text_of(kept(f"indices_{iso}.csv", fetch) or b"")


def parse_indices(text: str) -> dict[str, dict]:
    """{index name in lower case: close, change, P/E, P/B, dividend yield}."""
    out: dict[str, dict] = {}
    for r in rows_of(text):
        close = number(r.get("CLOSING INDEX VALUE"))
        if r.get("INDEX NAME") and close is not None:
            out[r["INDEX NAME"].lower()] = {"close": round(close, 2), "chg": round(number(r.get("CHANGE(%)")) or 0.0, 2),
                                            "pe": number(r.get("P/E")), "pb": number(r.get("P/B")), "dy": number(r.get("DIV YIELD"))}
    return out


# ------------------------------------------------------------------------------------------------ end-of-day bundle
def unzip_member(raw: bytes, prefix: str) -> str:
    """Text of the first file in a zip whose name starts with `prefix`."""
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            name = next((n for n in z.namelist() if n.rsplit("/", 1)[-1].lower().startswith(prefix)), None)
            return text_of(z.read(name)) if name else ""
    except zipfile.BadZipFile:
        return ""


@functools.lru_cache(maxsize=12)
def daily_zip(iso: str) -> bytes:
    """Corporate actions, board meetings, announcements and share capital for one session."""
    def fetch() -> bytes | None:
        raw = fetch_bytes(f"{ARCHIVE}/archives/equities/bhavcopy/pr/PR{iso[8:]}{iso[5:7]}{iso[2:4]}.zip", (10, 25, 45))
        return raw if zipfile.is_zipfile(io.BytesIO(raw)) else None

    return kept(f"bundle_{iso}.zip", fetch) or b""


class Capital(NamedTuple):
    face: float | None
    shares: float | None
    name: str


@functools.lru_cache(maxsize=64)
def share_capital(iso: str) -> dict[str, Capital]:
    """{code: face value, number of shares, company} as NSE listed them that day. Its bundles carry this from February 2024."""
    return {r["SYMBOL"]: Capital(number(r.get("FACE VALUE(RS.)")), number(r.get("ISSUE SIZE")), r.get("SECURITY NAME", ""))
            for r in rows_of(unzip_member(daily_zip(iso), "mcap")) if r.get("SYMBOL") and r.get("SERIES") in SERIES}


# ------------------------------------------------------------------------------------------------ code changes
CodeChanges = dict[str, tuple[str, str]]


def code_changes(until: str) -> CodeChanges:
    """{old code: (date, new code)} for every change NSE made up to `until`. Empty when the list did not arrive."""
    raw = kept(f"codes_{until}.csv", lambda: fetch_bytes(f"{ARCHIVE}/content/equities/symbolchange.csv", (10, 20, 40)) or None) or b""
    found = {r["OLD SYMBOL"]: (day_of(r.get("EFFECTIVE DATE", "")), r["NEW SYMBOL"]) for r in rows_of(text_of(raw)) if r.get("OLD SYMBOL") and r.get("NEW SYMBOL")}
    return {old: (on, new) for old, (on, new) in found.items() if on and on <= until and new != old} if len(found) > 500 else {}


def current_code(sym: str, iso: str, changes: CodeChanges) -> str:
    """Today's code for what was listed as `sym` on `iso`. NSE sometimes gives an old code to another company, so dates matter."""
    while sym in changes and changes[sym][0] >= iso:
        iso, sym = changes[sym][0] + "~", changes[sym][1]  # sorts after that day, so the next change must be a later one
    return sym


def under_current_codes(rows: dict, iso: str, changes: CodeChanges) -> dict:
    """One day's rows, each under today's code. A code that traded beside its replacement that day belongs to someone else."""
    out = {}
    for sym, row in rows.items():
        now = current_code(sym, iso, changes)
        out[sym if now in rows else now] = row
    return out
