#!/usr/bin/env python3
"""
Rebuild the detail files (candles, index days, dividends, board meetings ahead, market days, month-end P/E, the last sessions' ranges) for every session in the price history.

    QOE_NSE_FILES=<folder with NSE's daily files> python3 scripts/kp/build-details-3y.py

It reads only what that folder holds and asks NSE for nothing that is there; `build-universe-3y.py` fills the same folder.
Each session is read by the functions the daily job uses.
"""
import concurrent.futures
import os
import sys
import time
from pathlib import Path

import daily_details as details
import nse_files as nse
import stored_prices as store


def read(iso: str) -> tuple[str, dict, list, dict, list]:
    nse.KEEP = Path(os.environ["QOE_NSE_FILES"])
    bundle = nse.daily_zip(iso)
    return iso, details.read_session(iso), [(r["SYMBOL"], nse.day_of(r.get("EX_DT", "")), r.get("PURPOSE", "")) for r in nse.rows_of(nse.unzip_member(bundle, "bc"))
                                            if r.get("SERIES") in nse.SERIES], details.parse_pe(nse.unzip_member(bundle, "pe")), details.parse_meetings(nse.unzip_member(bundle, "bm"))


def main():
    began = time.time()
    nse.KEEP = Path(os.environ["QOE_NSE_FILES"])
    panel, shards, ledger, _ = store.load()
    changes = nse.code_changes(panel["asOf"])
    if not changes:
        sys.exit("NSE's list of changed codes is not in the folder. Nothing was written.")
    held = {s for sh in shards for s in sh["stocks"]}
    names = {n.lower(): n for n in panel["indices"]}
    dates = panel["dates"]
    absent = [d for d in dates if not (nse.KEEP / f"prices_{d}.csv").is_file() or not (nse.KEEP / f"bundle_{d}.zip").is_file()]
    if absent:
        sys.exit(f"The folder has no files for {len(absent)} sessions, the first {absent[0]}. Nothing was written.")
    index_files, market, payouts, pe, pe_last, meetings = {}, {}, {}, {}, {}, {}
    year, year_of, written = {}, None, 0
    with concurrent.futures.ProcessPoolExecutor(max_workers=8) as pool:
        for iso, session, actions, ratios, boards in pool.map(read, dates, chunksize=8):
            if year_of != iso[:4]:
                written += details.save_year(int(year_of), year) if year_of else 0
                year, year_of = {}, iso[:4]
            if not details.put_session(iso, session, changes, held, year, index_files, names, market):
                sys.exit(f"The price file for {iso} could not be read.")
            found = [(nse.current_code(s, iso, changes), ex, kind, amount) for s, ex, purpose in actions if ex >= iso for kind, amount in details.dividends(purpose)]
            details.put_payouts(payouts, iso, [f for f in dict.fromkeys(found) if f[0] in held], ledger)
            details.put_meetings(meetings, iso, panel["asOf"], boards, changes)
            if ratios:
                pe_last[iso[:7]] = (iso, nse.under_current_codes(ratios, iso, changes))
    written += details.save_year(int(year_of), year)
    # What only the daily job collects is in none of the folder's files, so it is carried over.
    stored = store.read_json(details.PE_MONTHS, {})
    for at, iso in enumerate(stored.get("dates", [])):
        pe_last.setdefault(iso[:7], (iso, {s: (v[at],) for s, v in stored["stocks"].items() if v[at]}))
    for month, (iso, ratios) in sorted(pe_last.items()):
        details.put_pe_month(pe, iso, {s: r for s, r in ratios.items() if s in held})
    stored = store.read_json(details.MARKET_DAYS, {})
    for name in [n for n in stored if n not in market]:
        for iso, value in zip(stored["dates"], stored[name]):
            if value is not None:
                details.put_market_day(market, iso, **{name: value})
    for name, f in index_files.items():
        written += details.write_if_changed(details.INDEX_DAYS / f"{name}.json", f)
    for path, data in ((details.PAYOUTS, payouts), (details.MARKET_DAYS, market), (details.PE_MONTHS, pe), (details.DAY_RANGES, details.day_ranges(panel, shards))):
        written += details.write_if_changed(path, data)
    if not details.MEETINGS.is_file():
        written += details.write_if_changed(details.MEETINGS, meetings)
    print(f"{len(dates)} sessions, {len(held)} stocks, {len(index_files)} indices: {written} files written in {time.time() - began:.0f} s")


if __name__ == "__main__":
    main()
