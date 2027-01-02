"""
The stored price files and the steps that bring them up to date: `market_panel.json` (leading stocks and indices),
`history/{A..Z,0}.json` (every NSE stock), `corporate_actions.json` and `universe_latest.json`.

They are loaded together, changed in memory and written together at the end, so a run that stops half-way changes nothing.
"""
import datetime
import json
from pathlib import Path

import nse_files as nse
import stock_directory

DATA_DIR = Path(__file__).resolve().parents[2] / "web" / "public" / "data"
PANEL_PATH = DATA_DIR / "market_panel.json"
HISTORY_DIR = DATA_DIR / "history"
ACTIONS_PATH = DATA_DIR / "corporate_actions.json"
UNIVERSE_PATH = DATA_DIR / "universe_latest.json"
VERSION_PATH = DATA_DIR / "data_version.json"
LETTERS = [*"ABCDEFGHIJKLMNOPQRSTUVWXYZ", "0"]
WHOLE_DAY = 0.9  # from one session to the next NSE's file never lost more than 4% of its stocks; one shorter than this is still being written


def dump(data) -> str:
    return json.dumps(data, separators=(",", ":"), ensure_ascii=False)


def read_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def write_json(path: Path, data) -> None:
    path.write_text(dump(data), encoding="utf-8")


def load() -> tuple[dict, list[dict], dict, dict]:
    """(panel, history files in letter order, corporate-action ledger, stock directory)."""
    return (json.loads(PANEL_PATH.read_text(encoding="utf-8")), [json.loads((HISTORY_DIR / f"{k}.json").read_text(encoding="utf-8")) for k in LETTERS],
            read_json(ACTIONS_PATH, {}), read_json(UNIVERSE_PATH, {}))


def price_notes(ledger: dict) -> dict[str, dict]:
    """What a stock's card has to say about its prices: a jump that an action on record explains, or a history that starts again."""
    notes = {s["symbol"]: {k: s[k] for k in ("date", "was", "now", "why")} for s in ledger.get("steps", []) if not s["why"].startswith("No corporate action")}
    return {**{r["symbol"]: {"date": r["date"], "why": r["why"]} for r in ledger.get("restarted", [])}, **notes}


def save(panel: dict, shards: list[dict], ledger: dict, directory: dict) -> bool:
    """
    Write what changed. `panelBuiltAt` moves only then: it tells a returning visitor that prices were corrected for a date they
    already have.
    """
    panel["priceNotes"] = price_notes(ledger)
    files = {PANEL_PATH: panel, ACTIONS_PATH: ledger, UNIVERSE_PATH: directory, **{HISTORY_DIR / f"{sh['shard']}.json": sh for sh in shards}}
    changed = [path for path, data in files.items() if not path.is_file() or path.read_text(encoding="utf-8") != dump(data)]
    if not changed:
        return False
    panel["panelBuiltAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    for path in {PANEL_PATH, *changed}:
        write_json(path, files[path])
    return True


def stamp_version(panel: dict, **more) -> None:
    """Under 1 KB: the site reads this to learn whether anything newer exists before it downloads the full files."""
    write_json(VERSION_PATH, {**read_json(VERSION_PATH, {}), **more, "panelAsOf": panel["asOf"], "panelBuiltAt": panel["panelBuiltAt"]})


# ------------------------------------------------------------------------------------------------ code changes
def join_renamed(panel: dict, shards: list[dict], ledger: dict, changes: nse.CodeChanges) -> list[tuple[str, str]]:
    """Move each stock whose code has changed to its new code, in front of whatever is already stored there."""
    by_letter = {sh["shard"]: sh for sh in shards}
    moved = []
    for sh in shards:
        for old in list(sh["stocks"]):
            d = sh["stocks"][old]
            traded = next((i for i in range(len(d["v"]) - 1, -1, -1) if d["v"][i]), None)
            new = old if traded is None else nse.current_code(old, sh["dates"][d["o"] + traded], changes)
            if new == old:
                continue
            del sh["stocks"][old]
            there = by_letter[stock_directory.shard_key(new)]["stocks"]
            later = there.get(new)
            if later and later["o"] > d["o"]:
                at = later["o"] - d["o"]
                d = {"n": later["n"], "o": d["o"], "c": d["c"][:at] + later["c"], "v": d["v"][:at] + later["v"]}
            there[new] = d
            moved.append((old, new))
    now = dict(moved)
    for old, new in moved:
        s, later = panel["stocks"].pop(old, None), panel["stocks"].get(new)
        panel["names"].pop(old, None)
        if s and later:
            at = next(i for i, c in enumerate(later["close"]) if c)
            s = {"name": later["name"], **{k: s[k][:at] + later[k][at:] for k in ("close", "vol", "valCr")}}
        if s:
            panel["stocks"][new] = s
    for group in ("sectorMembers", "indexMembers"):
        panel[group] = {k: list(dict.fromkeys(now.get(s, s) for s in v)) for k, v in panel.get(group, {}).items()}
    for rows in ledger.values():
        for r in rows if isinstance(rows, list) else []:
            r["symbol"] = now.get(r["symbol"], r["symbol"])
    return moved


# ------------------------------------------------------------------------------------------------ new sessions
def follows_on(rows: dict[str, nse.Day], last_close: dict[str, float]) -> bool:
    """
    Whether these prices are for the very next session. NSE prints each stock's previous close: after a session we have, they
    all agree with ours; after one we missed, about one in twenty does.
    """
    both = [(r.prev, last_close[s]) for s, r in rows.items() if r.prev and last_close.get(s)]
    return sum(abs(a - b) < 0.011 for a, b in both) > len(both) / 2


def traded(shards: list[dict]) -> int:
    """How many stocks traded in the newest stored session."""
    return sum(d["v"][-1] > 0 for sh in shards for d in sh["stocks"].values())


def write_session(panel: dict, shards: list[dict], iso: str, rows: dict[str, nse.Day]) -> None:
    """
    One session for every stock, either the next one or the newest stored one again. A stock that did not trade keeps its
    close with no volume; one never seen starts here.
    """
    for dates in (panel["dates"], *(sh["dates"] for sh in shards)):
        if dates[-1] != iso:
            dates.append(iso)
    at = len(panel["dates"]) - 1
    panel["asOf"], panel["days"] = iso, at + 1
    for sym, s in panel["stocks"].items():
        r = rows.get(sym)
        s["close"][at:] = [r.close if r else s["close"][at - 1]]
        s["vol"][at:] = [r.qty if r else 0]
        s["valCr"][at:] = [r.valCr if r else 0.0]
    for sh in shards:
        sh["asOf"] = iso
        for sym, d in list(sh["stocks"].items()):
            r, k = rows.get(sym), at - d["o"]
            if not r and not k:
                del sh["stocks"][sym]
                continue
            d["c"][k:] = [r.close if r else d["c"][k - 1]]
            d["v"][k:] = [r.qty if r else 0]
        for sym in sorted(rows):
            if stock_directory.shard_key(sym) == sh["shard"] and sym not in sh["stocks"] and not stock_directory.is_rights_entitlement(sym):
                sh["stocks"][sym] = {"n": sym, "o": at, "c": [rows[sym].close], "v": [rows[sym].qty]}


def repair_newest(panel: dict, shards: list[dict], changes: nse.CodeChanges) -> bool:
    """Read the newest stored session again, and write it again if NSE has corrected or completed its file since."""
    iso = panel["asOf"]
    rows = {s: r for s, r in nse.under_current_codes(nse.parse_prices(nse.price_text(iso) or ""), iso, changes).items() if not stock_directory.is_rights_entitlement(s)}
    had = {s: (d["c"][-1], d["v"][-1]) for sh in shards for s, d in sh["stocks"].items() if d["v"][-1]}
    if len(rows) < WHOLE_DAY * len(had):
        return False
    now = {s: (r.close, r.qty) for s, r in rows.items() if r.qty}
    if now == had:
        return False
    write_session(panel, shards, iso, rows)
    print(f"  Session {iso} corrected from NSE's file: {len(set(now.items()) ^ set(had.items()))} values differed")
    return True


def add_sessions(panel: dict, shards: list[dict], until: datetime.date, changes: nse.CodeChanges) -> int:
    """
    Append every session after the stored ones, in order. NSE also opens on some weekends (Budget day, Diwali, disaster-recovery
    drills), so every day is asked for. Stops at the first one whose prices or indices are not complete: a day is stored whole
    or not at all, and the next run carries on from there.
    """
    added = 0
    day = datetime.date.fromisoformat(panel["asOf"])
    while (day := day + datetime.timedelta(days=1)) <= until:
        iso = day.isoformat()
        text = nse.price_text(iso)
        if text is None:
            print(f"  NSE did not answer for {iso}; prices stay at {panel['asOf']} until the next run")
            break
        rows = nse.under_current_codes(nse.parse_prices(text), iso, changes)
        if not rows:
            continue
        if len(rows) < WHOLE_DAY * traded(shards):
            print(f"  NSE's price file for {iso} has only {len(rows)} stocks so far; prices stay at {panel['asOf']} until the next run")
            break
        if not follows_on(rows, {s: d["c"][-1] for sh in shards for s, d in sh["stocks"].items()}):
            print(f"  The prices for {iso} do not follow on from {panel['asOf']}: a session in between has not arrived. Nothing added")
            break
        indices = nse.parse_indices(nse.index_text(iso))
        if "nifty 50" not in indices:
            print(f"  NSE's index file for {iso} has not arrived; prices stay at {panel['asOf']} until the next run")
            break
        write_session(panel, shards, iso, rows)
        apply_indices(panel, indices, iso)
        fill_index_history(panel, indices, iso)
        added += 1
        print(f"  + Added NSE session {iso}: {len(rows)} stocks, {len(indices)} indices")
    return added


# ------------------------------------------------------------------------------------------------ indices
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
        for k in ("pe", "pb", "dy"):
            if hit[k] is not None:
                idata[k] = round(hit[k], 2)
        moved += 1
    return moved


def fill_index_history(panel: dict, ind_map: dict[str, dict], iso: str) -> None:
    """`series` holds one close per panel date (null where NSE has none), so it always lines up with the stocks."""
    at = panel["dates"].index(iso)
    for idx_name, idata in panel.get("indices", {}).items():
        series = idata.get("series")
        if isinstance(series, list):
            series.extend([None] * (len(panel["dates"]) - len(series)))
            if idx_name.lower() in ind_map:
                series[at] = ind_map[idx_name.lower()]["close"]


def catch_up_indices(panel: dict, max_sessions: int = 10) -> int:
    """
    NSE publishes some indices (G-Sec, Bharat Bond, futures, USD) later than the rest, so a run soon after the close
    leaves them a session behind. Re-read the index file for every recent session an index has missed.
    """
    dates: list[str] = panel["dates"]
    behind = [str(i.get("date") or "") for i in panel.get("indices", {}).values() if str(i.get("date") or "") < panel["asOf"]]
    for i in panel.get("indices", {}).values():
        tail = (i.get("series") or [])[-max_sessions:]
        behind += [dates[len(i["series"]) - len(tail) + k - 1] for k, v in enumerate(tail) if v is None]
    if not any(behind):
        return 0
    oldest = min(d for d in behind if d)
    moved = 0
    for iso in [d for d in dates if d > oldest][-max_sessions:]:
        ind_map = nse.parse_indices(nse.index_text(iso))
        if ind_map:
            moved += apply_indices(panel, ind_map, iso)
            fill_index_history(panel, ind_map, iso)
    return moved


# ------------------------------------------------------------------------------------------------ directory
def finish(panel: dict, shards: list[dict], directory: dict) -> None:
    """Carry the directory's names and counts into the price files, and leave out of the panel what no longer trades."""
    names = {r[0]: r[1] for r in directory["rows"] if r[2] != "BSE"}
    for sh in shards:
        for sym, d in sh["stocks"].items():
            d["n"] = names.get(sym, d["n"])
    panel["stocks"] = {s: {**panel["stocks"][s], "name": names[s]} for s in sorted(panel["stocks"]) if s in names}
    panel["names"] = {s: names[s] for s in panel["stocks"]}
    for group in ("sectorMembers", "indexMembers"):
        panel[group] = {k: [s for s in v if s in names] for k, v in panel[group].items()}
    directory["coreCount"] = len(panel["stocks"])
    panel.update(universeCount=directory["total"], nseCount=directory["nseCount"], bseOnlyCount=directory["bseOnlyCount"], coreCount=len(panel["stocks"]))
