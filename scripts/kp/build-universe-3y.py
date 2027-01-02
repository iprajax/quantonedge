#!/usr/bin/env python3
"""
Full rebuild of QuantOnEdge's price files from the exchanges' own daily archives. Public files, no login.

  web/public/data/market_panel.json       about 520 leading NSE stocks and all NSE indices, every session since the first one stored
  web/public/data/history/{A..Z,0}.json   the same history for every NSE stock, one file per first letter
  web/public/data/universe_latest.json    the directory: every NSE and BSE listing with its name and last close
  web/public/data/corporate_actions.json  every split, bonus, consolidation and demerger applied to those prices

Run it after a change to how prices are joined or adjusted; the daily job (build-web-data.py) adds new sessions by itself.
Every series starts again from NSE's unadjusted closes. Earlier prices of a renamed company are joined under its present code.
Anything that does not arrive stops the run before a file is written. Downloads are kept in QOE_NSE_FILES, so a second run is quick.
"""
import concurrent.futures
import datetime
import os
import sys
import time
from pathlib import Path

import corporate_actions
import nse_files as nse
import stock_directory
import stored_prices as store

KEPT_SESSIONS = 250  # a thinly traded or suspended stock can come back after months; one idle for longer than this is left out
CORE_SIZE = 520  # every visitor downloads the leading stocks; the others are loaded by letter when asked for


def sessions(start: str, today: datetime.date, changes: nse.CodeChanges):
    """(date, {today's code: trade}) for every day NSE was open, in order. Stops if one did not arrive or is missing in between."""
    first = datetime.date.fromisoformat(start)
    days = [(first + datetime.timedelta(days=i)).isoformat() for i in range((today - first).days + 1)]
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        silent = [iso for iso, ok in zip(days, pool.map(lambda iso: nse.price_text(iso) is not None, days)) if not ok]
    if silent:
        sys.exit(f"NSE did not answer for {len(silent)} day(s), for example {silent[0]}. Nothing was written; run again.")
    last_close: dict[str, float] = {}
    before = 0
    for iso in days:
        rows = nse.under_current_codes(nse.parse_prices(nse.price_text(iso)), iso, changes)
        if not rows:
            continue
        if len(rows) < store.WHOLE_DAY * before:
            sys.exit(f"NSE's price file for {iso} has only {len(rows)} stocks. Nothing was written; run again.")
        before = len(rows)
        if last_close and not store.follows_on(rows, last_close):
            sys.exit(f"The prices for {iso} do not follow on from the session before: one in between is missing. Nothing was written.")
        last_close.update({s: r.close for s, r in rows.items()})
        yield iso, rows


def main():
    began = time.time()
    nse.KEEP = Path(os.environ.get("QOE_NSE_FILES", "/tmp/qoe_nse_files"))
    today = datetime.datetime.now(nse.IST).date()
    panel, _, _, before = store.load()

    changes = nse.code_changes(today.isoformat())
    names, isins, missing = stock_directory.load_names(nse.text_of(nse.fetch_bytes(stock_directory.AMFI_NAVS, (30, 60, 90))))
    industries = stock_directory.load_nifty500()
    missing += [what for what, got in (("code changes", changes), ("Nifty 500", industries)) if not got]
    if missing:
        sys.exit(f"Lists that did not arrive: {', '.join(missing)}. Nothing was written; run again.")

    dates: list[str] = []
    trades: dict[str, dict[int, tuple[float, int, float]]] = {}
    day: dict[str, nse.Day] = {}
    for iso, day in sessions(panel["dates"][0], today, changes):
        for sym, r in day.items():
            trades.setdefault(sym, {})[len(dates)] = (r.close, r.qty, r.valCr)
        dates.append(iso)
    bse = stock_directory.load_bse(dates[-stock_directory.RECENT_SESSIONS:])
    if not bse[1] or bse[2]:
        sys.exit("BSE did not send all its daily files. Nothing was written; run again.")
    print(f"{len(dates)} sessions, {dates[0]} to {dates[-1]}; BSE to {bse[0]}")

    def series(sym: str) -> tuple[int, list[float], list[int], list[float]]:
        """First session, then close, volume and turnover from there on. A day without a trade keeps the close, with no volume."""
        t = trades[sym]
        first = min(t)
        close, vol, val = [], [], []
        for i in range(first, len(dates)):
            c, v, cr = t.get(i) or (close[-1], 0, 0.0)
            close.append(c)
            vol.append(v)
            val.append(cr)
        return first, close, vol, val

    shards = [{"shard": k, "asOf": dates[-1], "dates": dates, "stocks": {}} for k in store.LETTERS]
    kept = sorted(s for s, t in trades.items() if max(t) >= len(dates) - KEPT_SESSIONS and not stock_directory.is_rights_entitlement(s))
    for sym in kept:
        first, close, vol, _ = series(sym)
        shards[store.LETTERS.index(stock_directory.shard_key(sym))]["stocks"][sym] = {"n": names.get(sym, sym), "o": first, "c": close, "v": vol}

    recent = {s for s in kept if max(trades[s]) >= len(dates) - stock_directory.RECENT_SESSIONS}
    core = {nse.current_code(s, panel["asOf"], changes) for s in panel["stocks"]} | set(industries)
    core &= recent
    core |= set(sorted(recent - core, key=lambda s: -day[s].valCr if s in day else 0)[: max(0, CORE_SIZE - len(core))])
    stocks = {}
    for sym in core:
        first, close, vol, val = series(sym)
        stocks[sym] = {"name": sym, "close": [None] * first + close, "vol": [0] * first + vol, "valCr": [0.0] * first + val}

    had = {d: i for i, d in enumerate(panel["dates"])}
    for idx in panel["indices"].values():
        if isinstance(idx.get("series"), list):
            idx["series"] = [idx["series"][had[d]] if d in had else None for d in dates]
    panel.update(asOf=dates[-1], days=len(dates), dates=dates, stocks=stocks)
    silent = []
    for iso in dates:
        indices = nse.parse_indices(nse.index_text(iso))
        store.apply_indices(panel, indices, iso)
        store.fill_index_history(panel, indices, iso)
        silent += [] if "nifty 50" in indices else [iso]
    if silent:
        sys.exit(f"No index file for {', '.join(silent)}. Nothing was written; run again.")

    ledger: dict = {}
    if waiting := corporate_actions.update(panel, shards, ledger, changes, lookback_days=None):
        sys.exit(f"NSE's records of share changes for {', '.join(sorted(waiting))} have not arrived. Nothing was written; run again.")
    directory = stock_directory.build(shards, day, names, isins, industries, changes, bse, before, ledger["restarted"])
    stock_directory.refresh_members(panel, industries)
    store.finish(panel, shards, directory)
    store.save(panel, shards, ledger, directory)
    store.stamp_version(panel)
    gaps = {n: i["series"].count(None) for n, i in panel["indices"].items() if None in (i.get("series") or [])}
    print(f"Done in {time.time() - began:.0f} s: {len(kept)} NSE stocks x {len(dates)} sessions, {len(stocks)} leading, directory of {directory['total']} "
          f"({directory['nseCount']} NSE, {directory['bseOnlyCount']} BSE only), {len(directory['renamed'])} old codes, {len(directory['formerNames'])} former names; "
          f"index days without a value: {gaps or 'none'}")


if __name__ == "__main__":
    main()
