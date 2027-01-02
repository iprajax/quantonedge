"""
What the daily job does when NSE's files are late, half-written or missing. All names and prices here are made up.
Run it with: python3 -m unittest discover -s scripts/kp
"""
import contextlib
import copy
import datetime
import importlib.util
import io
import json
import unittest
from pathlib import Path
from unittest import mock

import corporate_actions as ca
import nse_files as nse
import stock_directory
import stored_prices as store

spec = importlib.util.spec_from_file_location("build_web_data", Path(__file__).with_name("build-web-data.py"))
job = importlib.util.module_from_spec(spec)
spec.loader.exec_module(job)

OLD, NEW = "2026-03-02", "2026-03-03"
CODES = [f"S{i:02d}" for i in range(40)]
CHANGES = {"GONE": ("2020-01-01", "GONE2")}


def price_file(iso: str, closes: dict[str, float], prev: dict[str, float]) -> str:
    day = datetime.date.fromisoformat(iso).strftime("%d-%b-%Y")
    rows = [f"{s}, EQ, {day}, {prev.get(s, c)}, {c}, {c}, {c}, {c}, {c}, {c}, 1000, 1.00, 10, 500, 50.0" for s, c in closes.items()]
    return "\n".join(["SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE, TTL_TRD_QNTY, TURNOVER_LACS, NO_OF_TRADES, DELIV_QTY, DELIV_PER", *rows])


INDEX_FILE = "Index Name,Index Date,Closing Index Value,Change(%),P/E,P/B,Div Yield\nNifty 50,03-03-2026,202,1.00,20,3,1\nNifty Auto,03-03-2026,99,-1.00,20,3,1"


def stored_files() -> tuple[dict, list[dict], dict, dict]:
    dates = ["2026-02-27", OLD]
    panel = {
        "asOf": OLD, "days": 2, "dates": list(dates), "names": {"S00": "S00"},
        "stocks": {"S00": {"name": "S00", "close": [99.0, 100.0], "vol": [10, 10], "valCr": [0.1, 0.1]}},
        "indices": {n: {"date": OLD, "close": c, "chg": 2.15, "series": [c - 1, c]} for n, c in (("Nifty 50", 200.0), ("Nifty Auto", 100.0))},
        "sectorMembers": {}, "indexMembers": {},
    }
    shards = [{"shard": k, "asOf": OLD, "dates": list(dates), "stocks": {s: {"n": s, "o": 0, "c": [99.0, 100.0], "v": [10, 10]} for s in CODES} if k == "S" else {}} for k in store.LETTERS]
    return panel, shards, {"applied": [], "skipped": [], "restarted": [], "steps": []}, {"asOf": OLD, "rows": []}


class DailyJob(unittest.TestCase):
    """One run of refresh_prices after another on the same stored files; `sent` is what NSE answers."""

    def setUp(self):
        self.files = stored_files()
        self.sent = {"prices": price_file(NEW, {s: 101.0 for s in CODES}, {s: 100.0 for s in CODES}), "indices": INDEX_FILE, "actions": b"[]", "capital": {s: nse.Capital(10.0, 1e6, s) for s in CODES}}

        def save(*files):
            self.files = copy.deepcopy(files)
            return True

        old = price_file(OLD, {s: 100.0 for s in CODES}, {s: 99.0 for s in CODES}).replace(" 1000,", " 10,")
        fakes = [
            (store, "load", lambda: copy.deepcopy(self.files)),
            (store, "save", save),
            (nse, "code_changes", lambda until: CHANGES),
            (nse, "price_text", lambda iso: self.sent["prices"] if iso == NEW else old if iso == OLD else ""),
            (nse, "index_text", lambda iso: self.sent["indices"] if iso == NEW else ""),
            (nse, "fetch_bytes", lambda url, waits=(): self.sent["actions"] if url.startswith(ca.ACTIONS_API) else b""),
            (nse, "daily_zip", lambda iso: b"zip" if self.sent["capital"] or iso != NEW else b""),
            (nse, "share_capital", lambda iso: self.sent["capital"] if iso == NEW else {s: nse.Capital(10.0, 1e6, s) for s in CODES}),
            (stock_directory, "load_bse", lambda dates: ("", [], 1)),
        ]
        for owner, name, fake in fakes:
            patch = mock.patch.object(owner, name, fake)
            patch.start()
            self.addCleanup(patch.stop)

    def run_job(self) -> dict:
        with contextlib.redirect_stdout(io.StringIO()) as said:
            panel, shards, ledger, directory, _ = job.refresh_prices(datetime.date.fromisoformat(NEW), "")
        self.said = said.getvalue()
        self.rows = {r[0]: dict(zip(stock_directory.FIELDS, r)) for r in directory["rows"]}
        self.stocks = {s: d for sh in shards for s, d in sh["stocks"].items()}
        return panel

    def test_a_day_is_stored_when_everything_has_arrived(self):
        panel = self.run_job()
        self.assertEqual(panel["asOf"], NEW)
        self.assertEqual((panel["indices"]["Nifty Auto"]["date"], panel["indices"]["Nifty Auto"]["chg"]), (NEW, -1.0))
        self.assertEqual(self.stocks["S01"]["c"], [99.0, 100.0, 101.0])
        self.assertEqual(self.rows["S01"]["chg"], 1.0)

    def test_a_day_waits_for_its_index_file(self):
        self.sent["indices"] = ""
        self.assertEqual(self.run_job()["asOf"], OLD)
        self.assertIn("index file", self.said)
        self.sent["indices"] = INDEX_FILE
        self.assertEqual(self.run_job()["asOf"], NEW)

    def test_half_a_price_file_is_not_stored(self):
        whole = self.sent["prices"]
        self.sent["prices"] = "\n".join(whole.splitlines()[:21])
        self.assertEqual(self.run_job()["asOf"], OLD)
        self.assertEqual(len(self.stocks["S30"]["c"]), 2)
        self.sent["prices"] = whole
        self.assertEqual(self.run_job()["asOf"], NEW)

    def test_a_later_file_corrects_the_newest_stored_day(self):
        whole = self.sent["prices"]
        with mock.patch.object(store, "WHOLE_DAY", 0.0):  # as earlier versions of the job did
            self.sent["prices"] = "\n".join(whole.splitlines()[:21])
            self.run_job()
        self.assertEqual((self.stocks["S30"]["c"][-1], self.stocks["S30"]["v"][-1]), (100.0, 0))
        self.sent["prices"] = whole
        panel = self.run_job()
        self.assertEqual((self.stocks["S30"]["c"], self.stocks["S30"]["v"]), ([99.0, 100.0, 101.0], [10, 10, 1000]))
        self.assertEqual((panel["dates"][-2:], panel["days"]), ([OLD, NEW], 3))
        self.assertNotIn("corrected", (self.run_job(), self.said)[1])

    def test_a_day_with_an_unexplained_jump_waits_for_the_records(self):
        self.sent["prices"] = price_file(NEW, {**{s: 101.0 for s in CODES}, "S05": 10.0}, {s: 100.0 for s in CODES})
        self.sent["actions"], self.sent["capital"] = b"<html>403</html>", {}
        self.assertEqual(self.run_job()["asOf"], OLD)
        self.assertEqual(self.stocks["S05"]["c"], [99.0, 100.0])
        # NSE's share list arrives: the face value fell from Rs 10 to Rs 1, so the earlier prices are divided by ten.
        self.sent["capital"] = {s: nse.Capital(1.0 if s == "S05" else 10.0, 1e6, s) for s in CODES}
        self.assertEqual(self.run_job()["asOf"], NEW)
        self.assertEqual(self.stocks["S05"]["c"], [9.9, 10.0, 10.0])
        self.assertEqual(self.rows["S05"]["chg"], 0.0)

    def test_a_day_without_any_record_of_actions_waits_even_when_no_price_jumps(self):
        # A bonus of one share for five moves the price by 17%, which is not a jump that stands out.
        self.sent["actions"], self.sent["capital"] = b"<html>403</html>", {}
        self.assertEqual(self.run_job()["asOf"], OLD)
        self.sent["actions"] = json.dumps([{"symbol": "S05", "series": "EQ", "exDate": "03-Mar-2026", "subject": "Bonus 1:5"}]).encode()
        self.sent["prices"] = price_file(NEW, {**{s: 101.0 for s in CODES}, "S05": 83.5}, {s: 100.0 for s in CODES})
        self.assertEqual(self.run_job()["asOf"], NEW)
        self.assertEqual(self.rows["S05"]["chg"], 0.2)

    def test_the_first_day_of_a_stock_is_compared_with_the_price_nse_gives(self):
        self.sent["prices"] = price_file(NEW, {**{s: 101.0 for s in CODES}, "SNEW": 37.43}, {**{s: 100.0 for s in CODES}, "SNEW": 35.41})
        self.run_job()
        self.assertEqual(self.stocks["SNEW"]["c"], [37.43])
        self.assertEqual(self.rows["SNEW"]["chg"], 5.7)

    def test_a_company_back_with_other_shares_is_not_compared_with_its_old_price(self):
        panel, shards, ledger, directory = self.files
        ledger["restarted"] = [{"symbol": "SNEW", "date": NEW, "lastBefore": "2020-01-01", "why": "Back"}]
        self.sent["prices"] = price_file(NEW, {**{s: 101.0 for s in CODES}, "SNEW": 37.43}, {**{s: 100.0 for s in CODES}, "SNEW": 3.5})
        self.run_job()
        self.assertEqual(self.rows["SNEW"]["chg"], 0.0)


class Names(unittest.TestCase):
    def test_a_name_cut_after_30_letters_gets_its_last_word_back(self):
        for cut, whole in {
            "Susan Electricals India Limite": "Susan Electricals India Limited",
            "Technocrats Plasma Systems Lim": "Technocrats Plasma Systems Limited",
            "SATTRIX INFORMATION SECURITY L": "SATTRIX INFORMATION SECURITY LIMITED",
            "HINDUSTAN ORGANIC CHEMICALS LT": "HINDUSTAN ORGANIC CHEMICALS LTD",
            "RAJA BAHADUR INTERNATIONAL LTD": "RAJA BAHADUR INTERNATIONAL LTD",
            "Plan L": "Plan L",
        }.items():
            self.assertEqual(stock_directory.whole_name(cut), whole)


class RbiReleases(unittest.TestCase):
    def test_are_read_from_the_list_on_its_website(self):
        items = [{"title": "RBI keeps &amp; explains", "slug": "press-releases/a-1", "date_iso": "2026-03-02T17:30:00"}] * 2 + [{"title": "", "slug": "press-releases/b-2"}]
        got = job.parse_official(json.dumps({"items": items}), "RBI", 40)
        self.assertEqual(got, [{"title": "RBI keeps & explains", "link": "https://www.rbi.org.in/press-releases/a-1", "source": "RBI", "pubDate": "2026-03-02T12:00:00Z", "summary": ""}])
        self.assertEqual(job.parse_official("<html>moved</html>", "RBI", 40), [])


if __name__ == "__main__":
    unittest.main()
