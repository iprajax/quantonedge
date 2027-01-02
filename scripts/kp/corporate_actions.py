"""
Split, bonus and demerger adjustment for the stored price history.

NSE's daily price files are raw: on the day a 1:1 bonus takes effect the close halves. Every close before the ex-date is
multiplied by the action's ratio (and volume divided by it), so returns, volatility and drawdown compare like with like.

Ratios come only from NSE's own records: its corporate-action list, the actions in its end-of-day bundles (each has a few the
other lacks), and for share consolidations, which neither lists, the face value it publishes before and after. A demerger has
no published ratio, so the ratio is the exchange's opening price on the ex-date (found in a special pre-open auction) over the
previous close. Each action is checked against the recorded prices before use, and everything done is listed in
`corporate_actions.json`, so a second run changes nothing. Dividends and rights issues are not adjusted.

`corporate_actions.json` also names what could not be adjusted: `restarted` are companies that came back after a long
suspension with a different number of shares (their old prices were of another share, so the history starts again), and `steps`
are the one-day moves beyond STEP that stay in the data, each with its reason.
"""
import concurrent.futures
import datetime
import json
import math
import re

import nse_files as nse

ACTIONS_API = "https://www.nseindia.com/api/corporates-corporateActions"
STEP = (0.7, 1.4)
LONG_GAP = 20  # sessions without a trade, after which a changed price may belong to a changed share


def _side_by_side(fn, items) -> list:
    """Results in order, a few downloads at a time so NSE is not flooded."""
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        return list(pool.map(fn, items))


def share_changes(subject: str) -> set[tuple[str, float]]:
    """'Bonus 1:1' -> {("bonus", 0.5)}, 'FVSPLT FRM RS 10 TO RS 2' -> {("split", 0.2)}. Empty when the share count stays the same."""
    if re.search(r"ncrps|preference|debenture", subject, re.I):
        return set()
    out = {("bonus", int(held) / (int(new) + int(held))) for new, held in re.findall(r"bonus\s*(\d+)\s*:\s*(\d+)", subject, re.I)}
    m = re.search(r"(?:spl|sub-?\s?div|consol).*?r[se]\.?\s*([\d.]+).*?\bto\s+r[se]\.?\s*([\d.]+)", subject, re.I)
    if m and float(m[1]) > 0 and float(m[1]) != float(m[2]):
        out.add(("split", float(m[2]) / float(m[1])))
    return out


Record = tuple[str, str, str]  # code, ex-date, what happens


def _from_api(start: datetime.date, end: datetime.date) -> tuple[list[Record], list[str]]:
    """Records, and the lists NSE did not send. It gives every record today's code, whatever the code was then."""
    out, failed = [], []
    urls = [f"{ACTIONS_API}?index={index}&from_date={start:%d-%m-%Y}&to_date={end:%d-%m-%Y}" for index in ("equities", "sme", "mf")]
    for url, raw in zip(urls, _side_by_side(nse.fetch_bytes, urls)):
        try:
            rows = json.loads(raw)
        except ValueError:
            failed.append(url.split("index=")[1].split("&")[0])
            continue
        out += [(r.get("symbol", ""), nse.day_of(r.get("exDate", "")), r.get("subject", "")) for r in rows if r.get("series") in nse.SERIES]
    return out, failed


def _from_bundle(iso: str, changes: nse.CodeChanges) -> list[Record]:
    """What goes ex on that very day. A bundle also lists the days ahead, but those dates are sometimes moved."""
    return [(nse.current_code(r["SYMBOL"], iso, changes), iso, r["PURPOSE"]) for r in nse.rows_of(nse.unzip_member(nse.daily_zip(iso), "bc"))
            if r.get("SERIES") in nse.SERIES and r.get("PURPOSE") and nse.day_of(r.get("EX_DT", "")) == iso]


def load_records(start: str, end: str, bundle_days: list[str], changes: nse.CodeChanges, need_list: bool) -> tuple[dict[tuple[str, str], set[str]], set[str]]:
    """
    ({(code, ex-date): what NSE says happens}, sessions neither source covers). The list covers any range but can refuse a
    cloud machine, so the end-of-day bundles of `bundle_days` are read as well. With `need_list` a list NSE did not send stops
    the run.
    """
    found, failed = _from_api(datetime.date.fromisoformat(start), datetime.date.fromisoformat(end))
    if failed and need_list:
        raise SystemExit(f"NSE did not send its corporate actions for: {', '.join(failed)}. Nothing was changed; run it again.")
    if failed:
        print(f"Corporate actions: no answer for {', '.join(failed)}; using the daily files for the last {len(bundle_days)} sessions")
    for rows in _side_by_side(lambda iso: _from_bundle(iso, changes), bundle_days):
        found += rows
    out: dict[tuple[str, str], set[str]] = {}
    for sym, ex, text in found:
        if start <= ex <= end:
            out.setdefault((sym, ex), set()).add(text.strip())
    return out, {iso for iso in bundle_days if failed and not nse.daily_zip(iso)}


def actions_in(records: dict[tuple[str, str], set[str]]) -> dict[tuple[str, str], dict]:
    """{(code, ex-date): {ratio, kind, text}} for the records that change the number of shares or split off a business."""
    out = {}
    for key, texts in records.items():
        # One action is listed once per series and worded differently by each source, so repeats are dropped. A split and a
        # bonus on the same day are two actions even when their ratios are equal.
        changes = {(kind, round(ratio, 8)) for t in texts for kind, ratio in share_changes(t)}
        if changes:
            named = {c: next(t for t in sorted(texts) if c in {(k, round(r, 8)) for k, r in share_changes(t)}) for c in sorted(changes)}
            out[key] = {"ratio": math.prod(r for _, r in changes), "kind": "split", "text": " + ".join(dict.fromkeys(named.values()))}
        elif any(re.search(r"demerg", t, re.I) for t in texts):
            out[key] = {"ratio": None, "kind": "demerger", "text": "Demerger"}
    return out


def prices_on(iso: str, changes: nse.CodeChanges) -> dict[str, nse.Day]:
    return nse.under_current_codes(nse.parse_prices(nse.price_text(iso) or ""), iso, changes)


def capital_on(iso: str, changes: nse.CodeChanges) -> dict[str, nse.Capital]:
    return nse.under_current_codes(nse.share_capital(iso), iso, changes)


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


def adjust(panel: dict, shards: list[dict], ledger: dict, actions: dict[tuple[str, str], dict], changes: nse.CodeChanges) -> list[dict]:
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
                found.append((sh["dates"], d["o"], d["c"], d["v"], False))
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
    opens = dict(zip(days, _side_by_side(lambda iso: prices_on(iso, changes), days)))

    fresh = []
    for (sym, ex), act in todo:
        spots = spots_for(sym, ex)
        (_, _, close, _, _), (j, prev) = spots[0]
        ratio = act["ratio"]
        if act["kind"] == "demerger":
            day = opens[demerged[(sym, ex)]].get(sym)
            ratio = day.open / prev if day and day.open else None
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


# ------------------------------------------------------------------------------------------------ what is left over
def _steps(shards: list[dict]) -> list[dict]:
    """Every move beyond STEP between two trades that follow each other."""
    out = []
    for sh in shards:
        for sym, d in sh["stocks"].items():
            last, off = None, d["o"]
            for i, (c, v) in enumerate(zip(d["c"], d["v"])):
                if not c or not v:
                    continue
                if last is not None and not STEP[0] <= c / d["c"][last] <= STEP[1]:
                    out.append({"symbol": sym, "date": sh["dates"][off + i], "before": sh["dates"][off + last], "was": d["c"][last], "now": c, "idle": i - last - 1})
                last = i
    return out


def _consolidation(step: dict, changes: nse.CodeChanges) -> dict | None:
    """
    A merger of shares (ten Re 1 shares into one Rs 10 share) is in no NSE list of actions. It shows in the face value NSE
    publishes each day, and the price has to agree. Where no face value is available: NSE's own previous close is then restated
    by a round number that the day's opening price confirms.
    """
    move = step["now"] / step["was"]
    was, now = (capital_on(step[k], changes).get(step["symbol"]) for k in ("before", "date"))
    if was and now and was.face and now.face:
        ratio = now.face / was.face
        text = (f"Consolidation: {ratio:g} shares of Rs {was.face:g} became 1 share of Rs {now.face:g}" if ratio > 1
                else f"Split: 1 share of Rs {was.face:g} became {1 / ratio:g} shares of Rs {now.face:g}")
    else:
        day = prices_on(step["date"], changes).get(step["symbol"])
        if not day or not day.prev or not day.open or abs(day.open / day.prev - 1) > 0.25:
            return None
        ratio = next((n for n in (2, 5, 10, 20, 50, 100) if abs(day.prev / day.close * move / n - 1) < 0.01), 1)
        text = f"Consolidation: {ratio} shares became 1"
    return {"ratio": ratio, "kind": "split", "text": text} if ratio != 1 and abs(math.log(move / ratio)) < 0.35 else None


def _why(step: dict, records: dict[tuple[str, str], set[str]]) -> str:
    texts = {t for (sym, ex), ts in records.items() if sym == step["symbol"] and step["before"] < ex <= step["date"] for t in ts if not re.search(r"meeting|\b[ae]gm\b", t, re.I)}
    if texts:
        return f"Not adjusted: {max(sorted(texts), key=len)}"  # both sources list it; NSE's website spells it out
    return f"First trade after {step['idle']} sessions without one" if step["idle"] >= LONG_GAP else "No corporate action in NSE's records"


def _restart(panel: dict, shards: list[dict], sym: str, iso: str) -> None:
    """Drop what was recorded before `iso`."""
    s = panel["stocks"].get(sym)
    if s:
        at = panel["dates"].index(iso)
        s["close"][:at], s["vol"][:at], s["valCr"][:at] = [None] * at, [0] * at, [0.0] * at
    for sh in shards:
        d = sh["stocks"].get(sym)
        if d:
            at = sh["dates"].index(iso)
            cut = at - d["o"]
            d["o"], d["c"], d["v"] = at, d["c"][cut:], d["v"][cut:]


def settle(panel: dict, shards: list[dict], ledger: dict, records: dict[tuple[str, str], set[str]], changes: nse.CodeChanges) -> tuple[list[dict], set[str]]:
    """
    Find a cause for each remaining jump. Returns what was applied, and the sessions with a jump that cannot be checked yet
    because NSE's files for that day have not arrived.
    """
    restarted = ledger.setdefault("restarted", [])
    known = {(s["symbol"], s["date"]): s["why"] for s in ledger.get("steps", [])}
    steps, found, waiting = [], {}, set()
    for step in sorted(_steps(shards), key=lambda s: (s["date"], s["symbol"])):
        sym, on = step["symbol"], step["date"]
        if (sym, on) in known:
            steps.append({"symbol": sym, "date": on, "was": step["was"], "now": step["now"], "why": known[(sym, on)]})
            continue
        merged = _consolidation(step, changes)
        if merged:
            found[(sym, on)] = merged
            continue
        if on >= "2024-02-01" and not capital_on(on, changes):
            print(f"  {sym} moved x{step['now'] / step['was']:.2f} on {on}; NSE's share counts for that day have not arrived, so it cannot be checked yet")
            waiting.add(on)
            continue
        was, now = (capital_on(step[k], changes).get(sym) for k in ("before", "date"))
        if step["idle"] >= LONG_GAP and not (was and now and was.shares == now.shares):
            _restart(panel, shards, sym, on)
            shares = f", with {now.shares:,.0f} shares instead of {was.shares:,.0f}" if was and now and was.shares and now.shares else ""
            restarted.append({"symbol": sym, "date": on, "lastBefore": step["before"], "why": f"Back after {step['idle']} sessions without a trade{shares}"})
            continue
        steps.append({"symbol": sym, "date": on, "was": step["was"], "now": step["now"], "why": _why(step, records)})
    gone = {r["symbol"]: r["date"] for r in restarted}
    ledger["steps"] = [s for s in steps if s["date"] > gone.get(s["symbol"], "")]
    return adjust(panel, shards, ledger, found, changes) if found else [], waiting


def update(panel: dict, shards: list[dict], ledger: dict, changes: nse.CodeChanges, lookback_days: int | None = 45) -> set[str]:
    """
    Adjust the stored prices for actions in the last `lookback_days` (None: the whole history). Returns the sessions whose
    prices cannot be trusted yet: a split there would look like a fall, and NSE's records that would show it have not arrived.
    """
    end, start = panel["asOf"], panel["dates"][0]
    if lookback_days is not None:
        start = max(start, (datetime.date.fromisoformat(end) - datetime.timedelta(days=lookback_days)).isoformat())
    days = [d for d in panel["dates"] if d >= start]
    records, waiting = load_records(start, end, days if lookback_days is None else days[-6:], changes, need_list=lookback_days is None)
    actions = actions_in(records)
    fresh = adjust(panel, shards, ledger, actions, changes)
    settled, unsettled = settle(panel, shards, ledger, records, changes)
    fresh += settled
    ledger["asOf"] = end
    print(f"Corporate actions {start}..{end}: {len(actions)} on record, {len(fresh)} newly applied, {len(ledger['applied'])} applied in all, "
          f"{len(ledger['skipped'])} skipped, {len(ledger['restarted'])} histories restarted, {len(ledger['steps'])} large moves left and explained")
    return waiting | unsettled
