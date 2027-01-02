"""
Session details: candles, price bands, dividends, board meetings and NSE's daily lists, and how politely NSE is asked for them.
All companies and figures here are made up, and no test uses the network.
Run it with: python3 -m unittest discover -s scripts/kp
"""
import contextlib
import datetime
import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

import daily_details as d
import nse_files as nse
import stored_prices as store

HEAD = "SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE, TTL_TRD_QNTY, TURNOVER_LACS, NO_OF_TRADES, DELIV_QTY, DELIV_PER"


def price_file(*rows: tuple) -> str:
    """Rows of (code, series, open, high, low, close, trades, delivery share)."""
    return "\n".join([HEAD, *(f"{s}, {k}, 01-Jan-2027, 100, {o}, {h}, {lo}, {c}, {c}, {c}, 1000, 1, {n}, 500, {share}" for s, k, o, h, lo, c, n, share in rows)])


def zipped(**files: str) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        for name, text in files.items():
            z.writestr(f"{name}.csv", text)
    return out.getvalue()


class Reading(unittest.TestCase):
    def test_a_candle_is_kept_as_differences_from_the_close_in_paise(self):
        rows = d.parse_candles(price_file(("AAA", "EQ", 99, 104.5, 98.05, 101.1, 42, 54.68), ("BBB", "BE", 10, 10, 10, 10, 1, "-"), ("BOND", "GS", 1, 1, 1, 1, 1, 1)))
        self.assertEqual(rows, {"AAA": [10110, -210, 340, -305, 42, 5468], "BBB": [1000, 0, 0, 0, 1, None]})

    def test_the_main_series_wins_and_a_price_outside_its_own_range_is_not_believed(self):
        rows = d.parse_candles(price_file(("AAA", "BE", 1, 1, 1, 1, 1, "-"), ("AAA", "EQ", 99, 104, 98, 101, 42, 50), ("SLIP", "EQ", 99, 100, 98, 101, 7, 50)))
        self.assertEqual((rows["AAA"][0], rows["SLIP"]), (10100, [10100, None, None, None, 7, 5000]))

    def test_dividends_as_nse_words_them(self):
        for text, want in {
            "INTDIV- RS10 SPLDV RS 66": [("interim", 10), ("special", 66)], "AGM/SPDV/DIV- RS 8 & 20": [("special", 8), ("final", 20)],
            "SP/INTDIV-RS10/26 PER SH": [("special", 10), ("interim", 26)], "INT DIV - RE.0.20 PER SH": [("interim", 0.2)], "DIV - 1.25 RS PER SH": [("final", 1.25)],
            "AGM/DIV/SPDV - RS 4": [("final", 4)], "AGM/DIV-RS-1.5/SPDV-RS 1": [("final", 1.5), ("special", 1)], "DVSPDV - RS 3/RS 4": [("final", 3), ("special", 4)],
            "BONUS 1:1": [], "FV SPLT FRM RS 10 TO RS 2": [], "ANNUAL GENERAL MEETING": [], "RIGHTS 2:5 @PRM RS 30/-": [],
        }.items():
            self.assertEqual(d.dividends(text), want, text)

    def test_board_meetings(self):
        text = ("COMPANY NAME    SYMBOL     : BM DATE    : BM PURPOSE\nMade Up Limited MADEUP : 19-JAN-2027 : Financial Results/Dividend This is to inform you that\n"
                "More text : of the same letter.\nOther Limited OTHER : 20-JAN-2027 : Other business matters To consider other business matters\n")
        self.assertEqual(d.parse_meetings(text), [("MADEUP", "2027-01-19", "Financial Results/Dividend"), ("OTHER", "2027-01-20", "Other business matters")])

    def test_surveillance_lists(self):
        entry = lambda sym, stage, said="": {"symbol": sym, "asmSurvIndicator": stage, "survDesc": said}
        asm = {"longterm": {"data": [entry("AAA", "Stage IV"), entry("BBB", "Stage I")]}, "shortterm": {"data": [entry("CCC", "Stage II")]}}
        self.assertEqual(d.parse_asm(json.dumps(asm).encode()), {"AAA": ("L4",), "BBB": ("L1",), "CCC": ("S2",)})
        rows = [entry("AAA", "", "Graded Surveillance Measure - Stage VI"), entry("BBB", "", "ESM Stage II and GSM Stage 0"), entry("CCC", "", "Shortlisted under Graded Surveillance Measure"),
                entry("DDD", "", "Insolvency and Bankruptcy Code (IBC) - Receipt of Disclosure or Recommenced scrip and GSM stage 0")]
        raw = json.dumps(rows).encode()
        self.assertEqual(d.staged(raw, "GSM|Graded Surveillance Measure"), {"AAA": (6,), "BBB": (0,), "CCC": (0,), "DDD": (0,)})
        self.assertEqual(d.staged(raw, "ESM|Enhanced Surveillance Measure"), {"BBB": (2,)})

    def test_bands_limits_margins_and_short_sales(self):
        self.assertEqual(d.parse_bands('Symbol,Series,Security Name,Band,Remarks\nAAA,EQ,A,No Band,"-"\nBBB,BE,B,5,"GSM STAGE - 0"\n'), {"AAA": (0,), "BBB": (5,)})
        self.assertEqual(d.parse_band_changes("Sr. No,Symbol,Series,Security Name,From,To\n1,AAA,EQ,A,No Band,20\n2,BBB,BE,B,10,5\n"), [["AAA", 0, 20], ["BBB", 10, 5]])
        limits = "Date, ISIN, Scrip Name, NSE Symbol, MWPL, Open Interest, Future Equivalent Open Interest, Limit for Next Day\n01-JAN-2027,X,A,AAA,1000,900,953.4,No Fresh Positions\n01-JAN-2027,X,B,BBB,2000,10,8.6,1891\n"
        self.assertEqual(d.parse_limits(limits), {"AAA": (1000, 953, 0), "BBB": (2000, 9, 1891)})
        self.assertEqual(d.parse_var("10,01012027,0.00,01,2\n20,AAA,EQ,X,18.93,0.00,18.93,3.50,0.00,22.43\n20,BOND,GS,X,1,1,1,1,1,1\n"), {"AAA": (18.93, 22.43)})
        self.assertEqual(d.parse_short('"Security Name","Symbol Name","Trade Date","Quantity"\n"A","AAA","31-Dec-2026","306"\n'), ("2026-12-31", {"AAA": (306,)}))
        rows, total = d.parse_margin("x,,,\n1,Scripwise Total Outstanding on the beginning of the day,100.5,\n2,Fresh Exposure taken during the day,20,\n3,Exposure liquidated during the day,10,\n"
                                     "4,Net scripwise outstanding at the end of the day,110.5,\n,,,\nSymbol,Name,Qty Fin by all the members(No.of Shares),Amt Fin by all the members(Rs. In Lakhs)\nAAA,A,500,12.5\n")
        self.assertEqual((rows, total), ({"AAA": (500, 12.5)}, {"start": 100.5, "added": 20, "closed": 10, "end": 110.5}))

    def test_the_opening_auction(self):
        row = {"metadata": {"symbol": "AAA", "iep": 101, "previousClose": 100, "finalQuantity": 5}, "detail": {"preOpenMarket": {"lastUpdateTime": "04-Jan-2027 09:08:01", "totalBuyQuantity": 9, "totalSellQuantity": 7}}}
        quiet = {"metadata": {"symbol": "BBB", "iep": 0, "previousClose": 100}, "detail": {"preOpenMarket": {}}}
        self.assertEqual(d.parse_preopen(json.dumps({"data": [row, quiet]}).encode()), {"at": "2027-01-04 09:08", "stocks": {"AAA": [101, 100, 5, 9, 7]}})


class Storing(unittest.TestCase):
    def test_sessions_follow_each_other_and_the_newest_can_be_written_again(self):
        year: dict = {}
        d.put_candles(year, "2027-01-01", {"AAA": [100, 1, 2, -1, 5, 40], "AAB": [50, 0, 0, 0, 1, None]}, {"AAA": "H"})
        self.assertEqual((year[d.shard_of("AAA")]["stocks"]["AAA"]["up"], "dn" in year[d.shard_of("AAA")]["stocks"]["AAA"]), ([0], False))
        d.put_candles(year, "2027-01-04", {"AAB": [51, 0, 0, 0, 2, None], "NEW": [9, 0, 0, 0, 1, 10]}, {"AAB": "L"})
        d.put_candles(year, "2027-01-04", {"AAB": [52, 0, 0, 0, 3, None], "NEW": [9, 0, 0, 0, 1, 10]}, {})
        stock = lambda s: year[d.shard_of(s)]["stocks"][s]
        self.assertEqual(stock("AAA"), {"at": 0, "c": [100, 0], "o": [1, None], "h": [2, None], "l": [-1, None], "n": [5, 0], "d": [40, None], "up": [0]})
        self.assertEqual((stock("AAB")["c"], stock("AAB")["n"], stock("AAB").get("dn")), ([50, 52], [1, 3], []))
        self.assertEqual((stock("NEW")["at"], stock("NEW")["c"]), (1, [9]))
        self.assertTrue(all(f["dates"] == ["2027-01-01", "2027-01-04"] for f in year.values()))

    def test_a_changed_code_keeps_its_candles(self):
        files: dict = {}
        d.put_candles(files, "2027-01-01", {"OLD": [100, 1, 2, -1, 5, 40]}, {"OLD": "L"})
        d.put_candles(files, "2027-01-04", {"NEW": [101, 1, 2, -1, 6, 41]}, {"NEW": "H"})
        self.assertEqual(d.join_renamed(files, {"OLD": ("2027-01-04", "NEW")}), 1)
        self.assertEqual(files[d.shard_of("NEW")]["stocks"]["NEW"], {"at": 0, "c": [100, 101], "o": [1, 1], "h": [2, 2], "l": [-1, -1], "n": [5, 6], "d": [40, 41], "up": [1], "dn": [0]})
        self.assertNotIn("OLD", files[d.shard_of("OLD")]["stocks"])

    def test_dividends_are_restated_for_later_splits_and_announced_ones_kept_apart(self):
        data: dict = {}
        ledger = {"applied": [{"symbol": "AAA", "exDate": "2027-02-01", "ratio": 0.2, "kind": "split"}, {"symbol": "AAA", "exDate": "2027-02-02", "ratio": 0.8, "kind": "demerger"}]}
        d.put_payouts(data, "2027-01-04", [("AAA", "2027-01-04", "interim", 5.0), ("BBB", "2027-01-20", "final", 2.0)], {})
        d.put_payouts(data, "2027-02-02", [("AAA", "2027-02-02", "final", 1.0)], ledger)
        self.assertEqual(data["paid"], {"AAA": [["2027-01-04", "interim", 5.0, 1.0], ["2027-02-02", "final", 1.0, 1.0]]})
        self.assertEqual(data["ahead"], [])

    def test_a_late_index_value_goes_to_its_own_day(self):
        files: dict = {}
        for iso, close in (("2027-01-01", 10.0), ("2027-01-05", 12.0), ("2027-01-04", 11.0), ("2027-01-05", 12.5)):
            d.put_index_day(files, {"nifty 50": "Nifty 50"}, iso, {"nifty 50": [close, 9.0, 13.0, 8.0, 20.1, 3.0, 1.2], "other": [1] * 7})
        self.assertEqual((list(files), files["nifty_50"]["dates"], files["nifty_50"]["c"]), (["nifty_50"], ["2027-01-01", "2027-01-04", "2027-01-05"], [10.0, 11.0, 12.5]))

    def test_each_source_keeps_its_own_date_and_columns(self):
        facts: dict = {}
        d.put_facts(facts, "pe", "2027-01-01", {"AAA": (10.0, 11.0), "GONE": (5.0, 5.0)})
        d.put_facts(facts, "band", "2027-01-04", {"AAA": (0,), "BBB": (5,)})
        d.put_facts(facts, "pe", "2027-01-04", {"AAA": (12.0, 12.0)})
        row = lambda s: dict(zip(facts["fields"], facts["stocks"][s]))
        self.assertEqual((row("AAA")["pe"], row("AAA")["band"], row("BBB")["pe"], "GONE" in facts["stocks"]), (12.0, 0, None, False))
        self.assertEqual(facts["dates"], {"pe": "2027-01-04", "band": "2027-01-04"})

    def test_pe_keeps_the_last_session_of_each_month(self):
        data: dict = {}
        for iso, pe in (("2027-01-01", 10.0), ("2027-01-29", 11.0), ("2027-01-04", 99.0), ("2027-02-01", 12.0)):
            d.put_pe_month(data, iso, {"AAA": (pe,)})
        self.assertEqual(data, {"dates": ["2027-01-29", "2027-02-01"], "stocks": {"AAA": [11.0, 12.0]}})

    def test_a_meeting_moved_to_another_day(self):
        data: dict = {}
        d.put_meetings(data, "2027-01-01", "2027-01-02", [("AAA", "2027-01-19", "Financial Results"), ("PAST", "2027-01-01", "Dividend")], {})
        d.put_meetings(data, "2027-01-04", "2027-01-04", [("AAA", "2027-01-21", "Financial Results"), ("AAA", "2027-01-22", "Fund Raising")], {})
        self.assertEqual(data["ahead"], [["2027-01-21", "AAA", "Financial Results"], ["2027-01-22", "AAA", "Fund Raising"]])


class DailyRun(unittest.TestCase):
    """`update` on a small site of two stocks; `self.files` is what NSE has, by the end of its address."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name)
        self.files, self.asked, self.waits, self.refuse_after = {}, [], [], None
        self.urls = []
        nse.price_text.cache_clear()
        nse.daily_zip.cache_clear()
        nse.share_capital.cache_clear()
        self.addCleanup(nse.price_text.cache_clear)
        self.addCleanup(nse.daily_zip.cache_clear)
        self.addCleanup(nse.share_capital.cache_clear)
        paths = {name: root / f"{name.lower()}.json" for name in ("PAYOUTS", "FACTS_PATH", "MARKET_DAYS", "PE_MONTHS", "MEETINGS", "LIMIT_DAYS", "PREOPEN", "DAY_RANGES")}
        for target, name, value in (*((d, k, v) for k, v in paths.items()), (d, "CANDLES", root / "candles"), (d, "INDEX_DAYS", root / "index_days"), (nse, "get", self.get), (d.time, "sleep", self.waits.append)):
            patch = mock.patch.object(target, name, value)
            patch.start()
            self.addCleanup(patch.stop)
        self.paths, self.root = paths, root
        self.panel = {"asOf": "2027-01-01", "dates": ["2027-01-01"], "indices": {"Nifty 50": {}}}
        self.shards = [{"stocks": {"AAA": {"o": 0, "c": [], "v": []}, "BBB": {"o": 0, "c": [1.0], "v": [0]}}}]
        self.session("2027-01-01", 100)

    def session(self, iso: str, close: float):
        day = datetime.date.fromisoformat(iso)
        self.shards[0]["stocks"]["AAA"]["c"].append(close)
        self.shards[0]["stocks"]["AAA"]["v"].append(1000)
        text = price_file(("AAA", "EQ", close, close, close, close, 3, 50), ("NOTHELD", "EQ", 1, 1, 1, 1, 1, 50)).replace("01-Jan-2027", f"{day:%d-%b-%Y}")
        self.files[f"sec_bhavdata_full_{day:%d%m%Y}.csv"] = text.encode()
        self.files[f"PR{day:%d%m%y}.zip"] = zipped(**{
            f"bc{day:%d%m%Y}": f"SERIES,SYMBOL,SECURITY,RECORD_DT,BC_STRT_DT,BC_END_DT,EX_DT,ND_STRT_DT,ND_END_DT,PURPOSE\nEQ,AAA,A,{iso},,,{iso},,,INT DIV - RS 2 PER SH\n",
            f"bh{day:%d%m%Y}": "SYMBOL,SERIES,SECURITY,HIGH/LOW\nAAA,EQ,A,H\n", f"bm{day:%d%m%Y}": "HEAD\nA AAA : 19-JAN-2027 : Financial Results To consider\n",
            f"mcap{day:%d%m%Y}": "Trade Date,Symbol,Series,Security Name,Category,Last Trade Date,Face Value(Rs.),Issue Size,Close Price/Paid up value(Rs.),Market Cap(Rs.)\nX,AAA,EQ,A,Listed,X,10.00,5000,1,1\n"})
        self.files[f"ind_close_all_{day:%d%m%Y}.csv"] = ("Index Name,Index Date,Open Index Value,High Index Value,Low Index Value,Closing Index Value,Points Change,Change(%),Volume,Turnover (Rs. Cr.),P/E,P/B,Div Yield\n"
                                                        f"Nifty 50,{day:%d-%m-%Y},9,12,8,{close / 10},1,1,1,1,20,3,1\n").encode()

    def get(self, url: str, waits: tuple = ()) -> tuple[int, bytes]:
        listed = not any(k in url for k in ("sec_bhavdata", "/PR", "ind_close"))
        if listed:
            self.urls.append(url)
            self.asked.append(url.rsplit("/", 1)[-1])
            if self.refuse_after is not None and len(self.asked) > self.refuse_after:
                return 403, b""
        return next(((200, raw) for end, raw in self.files.items() if url.endswith(end)), (404, b""))

    def run_job(self, today: str) -> list[str]:
        missing, self.asked, self.waits[:] = [], [], []
        with contextlib.redirect_stdout(io.StringIO()):
            d.update(missing, self.panel, self.shards, {}, {}, datetime.date.fromisoformat(today))
        return missing

    def read(self, name: str) -> dict:
        return json.loads(self.paths[name].read_text())

    def test_a_first_run_then_one_more_session(self):
        self.files["PE_010127.csv"] = b"SYMBOL,SYMBOL P/E,ADJUSTED P/E\nAAA,10.5,10.5\n"
        self.assertEqual(self.run_job("2027-01-02"), [])
        self.panel.update(asOf="2027-01-04", dates=["2027-01-01", "2027-01-04"])
        self.session("2027-01-04", 110)
        self.assertEqual(self.run_job("2027-01-04"), [])
        candles = json.loads((self.root / "candles" / "2027" / f"{d.shard_of('AAA')}.json").read_text())
        self.assertEqual((candles["dates"], candles["stocks"]["AAA"]["c"], candles["stocks"]["AAA"]["up"]), (["2027-01-01", "2027-01-04"], [10000, 11000], [0, 1]))
        self.assertEqual(self.read("PAYOUTS")["paid"], {"AAA": [["2027-01-01", "interim", 2.0, 2.0], ["2027-01-04", "interim", 2.0, 2.0]]})
        self.assertEqual(self.read("MEETINGS")["ahead"], [["2027-01-19", "AAA", "Financial Results"]])
        facts = self.read("FACTS_PATH")
        self.assertEqual((facts["dates"], facts["stocks"]["AAA"][facts["fields"].index("pe")]), ({"shares": "2027-01-04", "pe": "2027-01-01"}, 10.5))
        self.assertEqual(json.loads((self.root / "index_days" / "nifty_50.json").read_text())["c"], [10.0, 11.0])
        self.assertEqual(self.read("MARKET_DAYS")["upper"], [1, 1])
        self.assertEqual(list(self.read("DAY_RANGES")["stocks"]), ["AAA"])

    def test_one_request_at_a_time_and_none_after_a_refusal(self):
        self.run_job("2027-01-02")
        self.assertEqual(set(self.waits), {1.0})
        self.assertTrue(all(d.nse.ARCHIVE + "/archives/equities/shortSelling/" in u for u in self.urls if "shortselling" in u) and any("shortselling" in u for u in self.urls))
        self.assertEqual(len(self.waits), len(self.asked))
        self.refuse_after = 2
        missing = self.run_job("2027-01-02")
        self.assertEqual(len(self.asked), 3)
        self.assertIn("NSE pre-open", missing)

    def test_what_did_not_arrive_keeps_what_was_there(self):
        self.files["sec_list.csv"] = b'Symbol,Series,Security Name,Band,Remarks\nAAA,EQ,A,20,"-"\n'
        self.run_job("2027-01-02")
        del self.files["sec_list.csv"]
        self.run_job("2027-01-05")
        facts = self.read("FACTS_PATH")
        self.assertEqual((facts["dates"]["band"], facts["stocks"]["AAA"][0]), ("2027-01-02", 20))


class BandTouches(unittest.TestCase):
    def test_a_stock_at_both_limits_counts_for_each(self):
        text = "SYMBOL,SERIES,SECURITY,HIGH/LOW\nAAA,EQ,A,L\nAAA,EQ,A,H\nBBB,BE,B,L\n698GR2054,GS,BOND,H\n"
        hits = d.parse_band_hits(text)
        self.assertEqual(hits, {"AAA": "HL", "BBB": "L"})
        year = {}
        d.put_candles(year, "2027-01-01", {"AAA": [100, 1, 2, -1, 5, 40]}, hits)
        stock = year[d.shard_of("AAA")]["stocks"]["AAA"]
        self.assertEqual((stock["up"], stock["dn"]), ([0], [0]))


if __name__ == "__main__":
    unittest.main()
