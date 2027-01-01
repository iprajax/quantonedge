"""
Split, bonus and demerger adjustment for the stored price history.

NSE's daily price files are raw: on the day a 1:1 bonus takes effect the close halves. Every close before the ex-date is
multiplied by the action's ratio (and volume divided by it), so returns, volatility and drawdown compare like with like.

Ratios come only from NSE's own corporate-action records. A demerger has no published ratio, so the ratio is the exchange's
opening price on the ex-date (found in a special pre-open auction) over the previous close. Each action is checked against
the recorded prices before use, and everything done is listed in `corporate_actions.json`, so a second run changes nothing.
Dividends and rights issues are not adjusted.
"""
import concurrent.futures
import csv
import datetime
import io
import json
import math
import re
import subprocess
import zipfile
from pathlib import Path

UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
ACTIONS_API = "https://www.nseindia.com/api/corporates-corporateActions"
ARCHIVE = "https://nsearchives.nseindia.com"
SERIES = {"EQ", "BE", "BZ", "SM", "ST"}


def fetch_bytes(url: str, waits: tuple[int, ...] = (8, 15, 25)) -> bytes:
    """One try per wait, each longer. NSE answers in under a second or hangs, so a short first try costs little."""
    for wait in waits:
        try:
            r = subprocess.run(["curl", "-fsSL", "--max-time", str(wait), "-A", UA, url], capture_output=True, timeout=wait + 5)
            if r.returncode == 0 and r.stdout:
                return r.stdout
        except subprocess.TimeoutExpired:
            pass
    return b""


def _side_by_side(fn, items) -> list:
    """Results in order, a few downloads at a time so NSE is not flooded."""
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        return list(pool.map(fn, items))


def unzip_member(raw: bytes, prefix: str) -> str:
    """Text of the first file in a zip whose name starts with `prefix`."""
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            name = next((n for n in z.namelist() if n.rsplit("/", 1)[-1].lower().startswith(prefix)), None)
            return z.read(name).decode("utf-8", "replace") if name else ""
    except zipfile.BadZipFile:
        return ""


def daily_zip(iso: str) -> bytes:
    """NSE's end-of-day bundle: corporate actions, board meetings and announcements for one session."""
    d = datetime.date.fromisoformat(iso)
    return fetch_bytes(f"{ARCHIVE}/archives/equities/bhavcopy/pr/PR{d.strftime('%d%m%y')}.zip")


def share_changes(subject: str) -> set[tuple[str, float]]:
    """'Bonus 1:1' -> {("bonus", 0.5)}, 'FVSPLT FRM RS 10 TO RS 2' -> {("split", 0.2)}. Empty when the share count stays the same."""
    if re.search(r"ncrps|preference|debenture", subject, re.I):
        return set()
    out = {("bonus", int(held) / (int(new) + int(held))) for new, held in re.findall(r"bonus\s*(\d+)\s*:\s*(\d+)", subject, re.I)}
    m = re.search(r"(?:spl|sub-?\s?div|consol).*?r[se]\.?\s*([\d.]+).*?\bto\s+r[se]\.?\s*([\d.]+)", subject, re.I)
    if m and float(m[1]) > 0 and float(m[1]) != float(m[2]):
        out.add(("split", float(m[2]) / float(m[1])))
    return out


def _rows_from_api(start: datetime.date, end: datetime.date) -> tuple[list[tuple[str, str, str, str]], list[str]]:
    """Records, and the lists NSE did not send."""
    out, failed = [], []
    urls = [f"{ACTIONS_API}?index={index}&from_date={start:%d-%m-%Y}&to_date={end:%d-%m-%Y}" for index in ("equities", "sme", "mf")]
    for url, raw in zip(urls, _side_by_side(fetch_bytes, urls)):
        try:
            rows = json.loads(raw)
        except ValueError:
            failed.append(url.split("index=")[1].split("&")[0])
            continue
        for r in rows:
            try:
                ex = datetime.datetime.strptime(r["exDate"], "%d-%b-%Y").date().isoformat()
            except (KeyError, ValueError):
                continue
            out.append((r["symbol"], ex, r.get("series", ""), r.get("subject", "")))
    return out, failed


def _rows_from_zip(iso: str) -> list[tuple[str, str, str, str]]:
    text = unzip_member(daily_zip(iso), "bc")
    return [(r["SYMBOL"].strip(), r["EX_DT"].strip(), r["SERIES"].strip(), r["PURPOSE"].strip())
            for r in csv.DictReader(io.StringIO(text)) if r.get("SYMBOL") and r.get("EX_DT") and r.get("PURPOSE")]


def load_actions(start: str, end: str, archive_days: list[str] = ()) -> dict[tuple[str, str], dict]:
    """
    {(symbol, ex-date): {ratio, kind, text}} from NSE's records. The API covers any range but can refuse a cloud machine, so
    the daily archive files for `archive_days` are read as well; both say the same thing for the same day. Without archive days
    nothing else would notice a gap, so a list NSE did not send stops the run.
    """
    rows, failed = _rows_from_api(datetime.date.fromisoformat(start), datetime.date.fromisoformat(end))
    if failed and not archive_days:
        raise SystemExit(f"NSE did not send its corporate actions for: {', '.join(failed)}. Nothing was changed; run it again.")
    if failed:
        print(f"Corporate actions: no answer for {', '.join(failed)}; using the daily files for the last {len(archive_days)} sessions")
    for found in _side_by_side(_rows_from_zip, archive_days):
        rows += found
    subjects: dict[tuple[str, str], set[str]] = {}
    for sym, ex, series, subject in rows:
        if series in SERIES and start <= ex <= end:
            subjects.setdefault((sym, ex), set()).add(subject)
    out = {}
    for key, texts in subjects.items():
        # One action is listed once per series and worded differently by each source, so repeats are dropped. A split and a
        # bonus on the same day are two actions even when their ratios are equal.
        changes = {(kind, round(ratio, 8)) for t in texts for kind, ratio in share_changes(t)}
        if changes:
            named = {c: next(t for t in sorted(texts) if c in {(k, round(r, 8)) for k, r in share_changes(t)}) for c in sorted(changes)}
            out[key] = {"ratio": math.prod(r for _, r in changes), "kind": "split", "text": " + ".join(dict.fromkeys(named.values()))}
        elif any(re.search(r"demerg", t, re.I) for t in texts):
            out[key] = {"ratio": None, "kind": "demerger", "text": "Demerger"}
    return out


def opening_prices(iso: str) -> dict[str, float]:
    """{symbol: opening price} for one session."""
    text = fetch_bytes(f"{ARCHIVE}/products/content/sec_bhavdata_full_{iso[8:]}{iso[5:7]}{iso[:4]}.csv").decode("utf-8", "replace")
    out = {}
    for r in csv.DictReader(io.StringIO(text)):
        n = {(k or "").strip(): (v or "").strip() for k, v in r.items()}
        if n.get("SERIES") in SERIES:
            try:
                out[n["SYMBOL"]] = float(n["OPEN_PRICE"])
            except (KeyError, ValueError):
                continue
    return out


def _round_price(x: float) -> float:
    return round(x, 2 if x >= 50 else 4)


def _first_trade(dates: list[str], off: int, close: list, vol: list, ex: str) -> tuple[int, float] | None:
    """(position of the first traded session on or after the ex-date, close before it). Carried-forward days have no volume."""
    j = next((i for i in range(len(close)) if dates[off + i] >= ex and close[i] and vol[i]), None)
    if j is None:
        return None
    prev = next((close[i] for i in range(j - 1, -1, -1) if close[i]), None)
    return (j, prev) if prev else None


def _scale(close: list, vol: list, turnover_known: bool, upto: int, ratio: float, kind: str) -> None:
    for i in range(upto):
        if close[i]:
            close[i] = _round_price(close[i] * ratio)
            if kind == "split" or not turnover_known:
                vol[i] = round((vol[i] or 0) / ratio)


def adjust(panel: dict, shards: list[dict], ledger: dict, actions: dict[tuple[str, str], dict]) -> list[dict]:
    """Apply every action not already in the ledger to the panel and the A-Z history files. Returns what was applied."""
    done = {(a["symbol"], a["exDate"]) for a in ledger.setdefault("applied", [])}
    ledger["skipped"] = [s for s in ledger.get("skipped", []) if (s["symbol"], s["exDate"]) not in actions]

    def holders(sym: str) -> list[tuple]:
        found = []
        s = panel["stocks"].get(sym)
        if s:
            found.append((panel["dates"], 0, s["close"], s["vol"], True))
        for sh in shards:
            d = sh["stocks"].get(sym)
            if d:
                found.append((sh["dates"], int(d.get("o") or 0), d["c"], d["v"], False))
        return found

    def spots_for(sym: str, ex: str) -> list[tuple]:
        """Every stored copy of the stock that has traded since the ex-date (others are looked at again next time)."""
        return [(h, at) for h in holders(sym) if (at := _first_trade(h[0], h[1], h[2], h[3], ex))]

    todo = [(key, act) for key, act in sorted(actions.items(), key=lambda kv: kv[0][1]) if key not in done and spots_for(*key)]
    demerged = {}
    for (sym, ex), act in todo:
        if act["kind"] == "demerger":
            (dates, off, *_), (j, _) = spots_for(sym, ex)[0]
            demerged[(sym, ex)] = dates[off + j]
    days = sorted(set(demerged.values()))
    opens = dict(zip(days, _side_by_side(opening_prices, days)))

    fresh = []
    for (sym, ex), act in todo:
        spots = spots_for(sym, ex)
        (_, _, close, _, _), (j, prev) = spots[0]
        ratio = act["ratio"]
        if act["kind"] == "demerger":
            opened = opens[demerged[(sym, ex)]].get(sym)
            ratio = opened / prev if opened else None
            if not ratio or ratio >= 1:
                ledger["skipped"].append({"symbol": sym, "exDate": ex, "text": act["text"], "why": "no lower opening price on the ex-date"})
                continue
        move = close[j] / prev
        left = abs(math.log(move / ratio))
        if left > 0.35 and left > abs(math.log(move)):
            ledger["skipped"].append({"symbol": sym, "exDate": ex, "text": act["text"], "why": f"price moved x{move:.3f}, action implies x{ratio:.3f}"})
            continue
        for (_, _, c, v, known), (at, _) in spots:
            _scale(c, v, known, at, ratio, act["kind"])
        entry = {"symbol": sym, "exDate": ex, "ratio": round(ratio, 6), "kind": act["kind"], "text": act["text"]}
        ledger["applied"].append(entry)
        fresh.append(entry)
    return fresh


def run(panel_path: Path, history_dir: Path, ledger_path: Path, lookback_days: int | None = 45) -> dict:
    """Adjust the stored files for actions in the last `lookback_days` (None: the whole history). Returns the ledger."""
    panel = json.loads(panel_path.read_text(encoding="utf-8"))
    ledger = json.loads(ledger_path.read_text(encoding="utf-8")) if ledger_path.is_file() else {}
    end, start = panel["asOf"], panel["dates"][0]
    if lookback_days is not None:
        start = max(start, (datetime.date.fromisoformat(end) - datetime.timedelta(days=lookback_days)).isoformat())
    actions = load_actions(start, end, [] if lookback_days is None else [d for d in panel["dates"] if d >= start][-6:])
    shards = {fp: json.loads(fp.read_text(encoding="utf-8")) for fp in sorted(history_dir.glob("*.json"))}
    fresh = adjust(panel, list(shards.values()), ledger, actions)
    ledger["asOf"] = end

    def save(path: Path, data: dict) -> None:
        path.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")

    save(ledger_path, ledger)
    if fresh:
        save(panel_path, panel)
        touched = {a["symbol"] for a in fresh}
        for fp, sh in shards.items():
            if touched & sh["stocks"].keys():
                save(fp, sh)
    print(f"Corporate actions {start}..{end}: {len(actions)} on record, {len(fresh)} newly applied, {len(ledger['applied'])} applied in all, "
          f"{len(ledger['skipped'])} skipped")
    return ledger
