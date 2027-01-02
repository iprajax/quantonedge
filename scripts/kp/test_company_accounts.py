"""
Company results: what is read from a filing, which filing wins, what is not believed, and how NSE is asked.
All companies and figures here are made up, and no test uses the network.
Run it with: python3 -m unittest discover -s scripts/kp
"""
import contextlib
import datetime
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import company_accounts as ca
import nse_files as nse

TODAY = datetime.date(2026, 11, 20)
CRORE = 10_000_000
LISTED = nse.Capital(10.0, 1e7, "Made Up Ltd")  # a crore shares of 10 rupees: 10 crore of capital

COMPANY = {
    "RevenueFromOperations": 100, "OtherIncome": 5, "CostOfMaterialsConsumed": 30, "PurchasesOfStockInTrade": 10,
    "ChangesInInventoriesOfFinishedGoodsWorkInProgressAndStockInTrade": -2, "EmployeeBenefitExpense": 12, "FinanceCosts": 3,
    "DepreciationDepletionAndAmortisationExpense": 7, "OtherExpenses": 25, "ExceptionalItemsBeforeTax": -4, "ProfitBeforeTax": 16, "TaxExpense": 4,
    "ShareOfProfitLossOfAssociatesAndJointVenturesAccountedForUsingEquityMethod": 1, "ProfitLossForPeriod": 13,
    "ProfitOrLossAttributableToOwnersOfParent": 12, "ProfitOrLossAttributableToNonControllingInterests": 1, "PaidUpValueOfEquityShareCapital": 10,
}
BANK = {
    "InterestEarned": 900, "OtherIncome": 100, "InterestExpended": 500, "EmployeesCost": 120, "OtherOperatingExpenses": 80,
    "OperatingProfitBeforeProvisionAndContingencies": 300, "ProvisionsOtherThanTaxAndContingencies": 60, "ExceptionalItems": 0,
    "ProfitLossFromOrdinaryActivitiesBeforeTax": 240, "TaxExpense": 60, "ProfitLossForThePeriod": 180,
    "ProfitLossAfterTaxesMinorityInterestAndShareOfProfitLossOfAssociates": 175, "PaidUpValueOfEquityShareCapital": 10,
    "GrossNonPerformingAssets": 200, "NonPerformingAssets": 50,
}


def xbrl(money: dict, plain: dict | None = None, sheet: dict | None = None, year: dict | None = None, end: str = "2026-09-30", start: str = "2026-07-01", basis: str = "Consolidated") -> bytes:
    """A filing with amounts given in crore rupees; None leaves a figure out."""
    texts = {"DateOfStartOfReportingPeriod": start, "DateOfEndOfReportingPeriod": end, "NatureOfReportStandaloneConsolidated": basis}
    plain = {"FaceValueOfEquityShareCapital": 10, "BasicEarningsLossPerShareFromContinuingAndDiscontinuedOperations": 12, **(plain or {})}
    found = [("OneD", k, v) for k, v in {**texts, **plain}.items()]
    found += [(context, k, None if v is None else round(v * CRORE)) for context, values in (("OneD", money), ("OneI", sheet or {}), ("FourD", year or {})) for k, v in values.items()]
    body = "".join(f'<in-capmkt:{k} contextRef="{context}">{v}</in-capmkt:{k}>' for context, k, v in found if v is not None)
    return f'<?xml version="1.0"?><xbrli:xbrl xmlns:xbrli="x" xmlns:in-capmkt="y">{body}</xbrli:xbrl>'.encode()


def line(sym: str, number: int, end: str = "30-SEP-2026", basis: str = "Consolidated", day: str = "05-Nov-2026", **more) -> dict:
    """One line of NSE's list."""
    return {"symbol": sym, "qe_Date": end, "consolidated": basis, "broadcast_Date": f"{day} 18:30:00", "revised_Date": None, "creation_Date": f"{day} 18:31:00",
            "seq_Id": str(number), "audited": "Un-Audited", "xbrl": f"https://nsearchives.nseindia.com/corporate/xbrl/{number}.xml", **more}


def read(raw: bytes, known: nse.Capital | None = LISTED, **changed) -> dict:
    return ca.read_filing(ca.listed_filing(line("MADEUP", 1))._replace(**changed), raw, known)


class OneFiling(unittest.TestCase):
    def test_a_company(self):
        sheet = {"Assets": 400, "Equity": 210, "NonControllingInterest": 10, "BorrowingsCurrent": 20, "BorrowingsNoncurrent": 70, "CashAndCashEquivalents": 8,
                 "BankBalanceOtherThanCashAndCashEquivalents": 2, "TradeReceivablesCurrent": 55, "Inventories": 40, "EquityShareCapital": 10}
        row = read(xbrl(COMPANY, sheet=sheet, year={"RevenueFromOperations": 190, "OtherIncome": 9}))
        want = {"end": 202609, "months": 3, "basis": 1, "kind": 1, "filed": 20261105, "audited": 0, "id": 1, "left": "", "revenue": 100, "otherIncome": 5, "materials": 38,
                "employees": 12, "finance": 3, "depreciation": 7, "otherExpenses": 25, "exceptional": -4, "pbt": 16, "tax": 4, "afterTax": 1, "profit": 13, "ownersProfit": 12,
                "eps": 12, "paidUp": 10, "face": 10, "yearIncome": 199, "assets": 400, "equity": 210, "minority": 10, "borrowings": 90, "cash": 10, "receivables": 55, "inventories": 40}
        self.assertEqual({k: v for k, v in row.items() if v is not None}, want)
        self.assertEqual(ca.packed(row), list(want.values()))  # the blanks of a bank's figures at the end are not written

    def test_a_bank(self):
        sheet = {"Assets": 9000, "Capital": 10, "ReservesAndSurplus": 790, "Deposits": 7000, "Advances": 5000, "Borrowings": 600, "CashAndBalancesWithReserveBankOfIndia": 300,
                 "BalancesWithBanksAndMoneyAtCallAndShortNotice": 100}
        row = read(xbrl(BANK, {"BasicEarningsPerShareAfterExtraordinaryItems": 175, "PercentageOfGrossNpa": 0.04, "PercentageOfNpa": 0.0103}, sheet))
        want = {"kind": 3, "left": "", "revenue": 900, "otherIncome": 100, "finance": 500, "provisions": 60, "operatingProfit": 300, "pbt": 240, "tax": 60, "profit": 180, "ownersProfit": 175,
                "eps": 175, "equity": 800, "cash": 400, "deposits": 7000, "advances": 5000, "grossNpa": 4, "netNpa": 1.03, "depreciation": None, "materials": None}
        self.assertEqual({k: row[k] for k in want}, want)

    def test_a_bank_that_leaves_its_bad_loans_at_zero_has_none_shown(self):
        row = read(xbrl({**BANK, "GrossNonPerformingAssets": 0, "NonPerformingAssets": 0}, {"BasicEarningsPerShareAfterExtraordinaryItems": 175, "PercentageOfGrossNpa": 0, "PercentageOfNpa": 0}))
        self.assertEqual((row["grossNpa"], row["netNpa"]), (None, None))

    def test_missing_figures_stay_blank_and_a_filed_zero_stays_zero(self):
        row = read(xbrl({**COMPANY, "OtherIncome": None, "TaxExpense": None, "FinanceCosts": 0, "ProfitOrLossAttributableToOwnersOfParent": 0}, {"FaceValueOfEquityShareCapital": 0}))
        self.assertEqual([row[k] for k in ("otherIncome", "tax", "finance", "ownersProfit", "face", "assets", "left")], [None, None, 0, None, None, None, ""])

    def test_any_figure_can_be_missing(self):
        for form, eps in ((COMPANY, "BasicEarningsLossPerShareFromContinuingAndDiscontinuedOperations"), (BANK, "BasicEarningsPerShareAfterExtraordinaryItems")):
            plain = {eps: 12, "FaceValueOfEquityShareCapital": 10}
            for tag in [*form, *plain]:
                with self.subTest(tag):
                    row = read(xbrl({k: v for k, v in form.items() if k != tag}, {**plain, tag: None} if tag in plain else plain, sheet={"Assets": 50}))
                    self.assertTrue(isinstance(row, dict) or tag in ca.FORMS)
                    ca.compare_quarters({202609: row} if isinstance(row, dict) else {})

    def test_the_format_from_before_march_2025(self):
        old = {"symbol": "MADEUP", "toDate": "31-Dec-2024", "consolidated": "Non-Consolidated", "filingDate": "06-Feb-2025 16:52", "seqNumber": "77", "audited": "Un-Audited",
               "xbrl": "https://nsearchives.nseindia.com/corporate/xbrl/BANKING_77.xml"}
        f = ca.listed_filing(old)
        self.assertEqual((f.end, f.basis, f.filed, f.id), (202412, 0, 20250206, 77))
        raw = xbrl(BANK, {"BasicEarningsPerShareAfterExtraordinaryItems": 175}, end="2024-12-31", start="2024-10-01", basis="Standalone")
        self.assertEqual(ca.read_filing(f, raw, LISTED)["profit"], 180)

    def test_a_file_that_is_not_the_one_listed(self):
        self.assertIsInstance(read(b"<html><p>Not here"), str)
        self.assertIsInstance(read(xbrl(COMPANY, end="2026-06-30", start="2026-04-01")), str)
        self.assertIsInstance(read(xbrl(COMPANY, basis="Standalone")), str)
        self.assertIsInstance(read(xbrl({"SomethingElse": 1})), str)
        self.assertIsNone(ca.listed_filing(line("MADEUP", 1, xbrl="https://example.com/1.xml")))


class NotBelieved(unittest.TestCase):
    def left(self, money: dict | None = None, plain: dict | None = None, known: nse.Capital | None = LISTED, **more) -> dict:
        return read(xbrl({**COMPANY, **(money or {})}, plain, **more), known)

    def test_paid_up_capital_typed_as_the_number_of_shares(self):
        row = self.left({"PaidUpValueOfEquityShareCapital": 1})
        self.assertEqual((row["left"], row["paidUp"], row["eps"], row["profit"]), ("p", None, 12, 13))

    def test_a_smaller_capital_before_new_shares_were_issued(self):
        row = self.left({"PaidUpValueOfEquityShareCapital": 5}, {"BasicEarningsLossPerShareFromContinuingAndDiscontinuedOperations": 24})
        self.assertEqual((row["left"], row["paidUp"]), ("", 5))

    def test_eps_that_does_not_fit_the_profit(self):
        row = self.left(plain={"BasicEarningsLossPerShareFromContinuingAndDiscontinuedOperations": 48})
        self.assertEqual((row["left"], row["eps"], row["profit"], row["paidUp"]), ("e", None, 13, 10))

    def test_face_value(self):
        self.assertEqual(self.left(plain={"FaceValueOfEquityShareCapital": 1000000})["left"], "f")
        wrong = xbrl(COMPANY, {"FaceValueOfEquityShareCapital": 5})
        f = ca.listed_filing(line("MADEUP", 1))
        self.assertIsNone(ca.read_filing(f, wrong, LISTED)["face"])
        self.assertIsNone(ca.read_filing(f, wrong, LISTED, "2026-08-03")["face"])  # consolidated before the quarter ended
        self.assertEqual(ca.read_filing(f, wrong, LISTED, "2026-10-12")["face"], 5)  # and after it: 5 was right then

    def test_owners_profit_that_does_not_add_up(self):
        row = self.left({"ProfitOrLossAttributableToOwnersOfParent": 9})
        self.assertEqual((row["left"], row["ownersProfit"], row["profit"]), ("o", None, 13))

    def test_a_balance_sheet_line_below_zero(self):
        row = self.left(sheet={"Assets": 50, "Equity": 30, "CashAndCashEquivalents": -2, "Inventories": 5, "EquityShareCapital": 10})
        self.assertEqual((row["left"], row["cash"], row["inventories"], row["assets"]), ("b", None, 5, 50))

    def test_a_whole_filing_in_another_unit(self):
        row = self.left({k: v / 100 for k, v in COMPANY.items()}, sheet={"Assets": 4, "Equity": 2.1, "EquityShareCapital": 0.1})
        self.assertIn("u", row["left"])
        self.assertEqual({row[k] for k in ca.MONEY}, {None})

    def quarter(self, end: int, **changed) -> dict:
        row = read(xbrl(COMPANY))
        return {**row, "end": end, **changed}

    def test_the_june_quarter_that_september_contradicts(self):
        june, september = self.quarter(202606, revenue=1.0, otherIncome=0.0), self.quarter(202609, yearIncome=212.0)
        ca.compare_quarters({202606: june, 202609: september})
        self.assertEqual((june["left"], june["revenue"], june["eps"], september["left"]), ("u", None, 12, ""))

    def test_a_september_year_to_date_that_holds_only_the_quarter(self):
        june, september = self.quarter(202606), self.quarter(202609, yearIncome=106.0)
        ca.compare_quarters({202606: june, 202609: september})
        self.assertEqual((june["left"], june["revenue"]), ("", 100))

    def test_a_loss_a_thousand_times_too_large(self):
        rows = {202603: self.quarter(202603), 202606: self.quarter(202606, pbt=-90000.0, left="e", eps=None), 202609: self.quarter(202609)}
        ca.compare_quarters({e: rows[e] for e in (202606, 202609)})
        self.assertEqual(rows[202606]["pbt"], -90000)  # one other quarter does not say which of the two is wrong
        ca.compare_quarters(rows)
        self.assertEqual([rows[e]["pbt"] for e in rows], [16, None, 16])

    def test_six_months(self):
        half = self.quarter(202609, months=6, assets=400.0)
        ca.compare_quarters({202603: self.quarter(202603, months=6), 202609: half})
        self.assertEqual((half["left"], half["revenue"]), ("", 100))  # files only half-years
        ca.compare_quarters({202606: self.quarter(202606), 202609: half})
        self.assertEqual((half["left"], half["revenue"], half["eps"], half["assets"], half["paidUp"]), ("m", None, None, 400, 10))


class DailyUpdate(unittest.TestCase):
    """One run of `update` after another; `self.list` and `self.files` are what NSE has, `self.refuse` the address it refuses from."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder, self.list, self.files, self.refuse, self.asked, self.waits = Path(folder.name) / "company", [], {}, {}, [], []
        self.listed = {"MADEUP": LISTED}
        for target, name, value in ((ca, "COMPANY_DIR", self.folder), (ca, "STATE_PATH", self.folder / "index.json"), (nse, "get", self.get), (ca.time, "sleep", self.sleep), (ca, "PAGE", 3)):
            patch = mock.patch.object(target, name, value)
            patch.start()
            self.addCleanup(patch.stop)

    def sleep(self, seconds: float):
        self.waits.append((len(self.asked), seconds))

    def get(self, url: str, waits: tuple) -> tuple[int, bytes]:
        self.assertEqual(len(waits), 1)  # nse.get tries once for each wait
        self.asked.append(url)
        if url in self.refuse:
            return self.refuse[url]
        if "integrated-filing-results" in url:
            page, size = (int(part.split("=")[1]) for part in url.split("&")[-2:])
            return 200, json.dumps({"data": self.list[(page - 1) * size:page * size], "totalCount": len(self.list)}).encode()
        return (200, self.files[url]) if url in self.files else (404, b"")

    def file(self, sym: str, number: int, raw: bytes | None = None, **more):
        """NSE gets a new filing: it goes to the top of the list."""
        self.list.insert(0, line(sym, number, **more))
        self.files[self.list[0]["xbrl"]] = raw or xbrl(COMPANY, basis="Consolidated" if more.get("basis", "Consolidated") == "Consolidated" else "Standalone")

    def run_job(self, most: int = 300, changes: dict | None = None, today: datetime.date = TODAY, older: bool = True) -> list[str]:
        self.asked, self.waits, missing = [], [], []
        with contextlib.redirect_stdout(io.StringIO()):
            ca.update(missing, today, changes or {}, self.listed, {}, most, older)
        return missing

    def stored(self) -> dict[tuple[str, int], int]:
        """{(code, quarter): number of the filing stored}"""
        return {(sym, end): r["id"] for sym, rows in ca.load().items() for end, r in rows.items()}

    def fetched(self) -> list[int]:
        return [int(Path(u).stem) for u in self.asked if u.endswith(".xml")]

    def test_a_revision_replaces_the_original(self):
        self.file("MADEUP", 1)
        self.run_job()
        self.file("MADEUP", 5, xbrl({**COMPANY, "RevenueFromOperations": 101}), day="09-Nov-2026", type_Sub="Revision")
        self.run_job()
        self.assertEqual((self.stored(), self.fetched()), ({("MADEUP", 202609): 5}, [5]))
        self.assertEqual(ca.load()["MADEUP"][202609]["revenue"], 101)
        self.run_job()
        self.assertEqual(self.fetched(), [])  # the original is still on the list, and stays replaced

    def test_the_daily_job_leaves_the_older_quarters_alone(self):
        for number in range(1, 8):  # three pages of the list, all but the two newest from long ago
            self.listed[f"CO{number}"] = LISTED
            self.file(f"CO{number}", number, day="05-Aug-2026" if number < 6 else "19-Nov-2026")
        self.run_job(older=False)
        self.assertEqual((sorted(self.fetched()), len(self.asked)), ([6, 7], 3))  # one page of the list and two filings
        self.list[3].update(creation_Date="20-Nov-2026 10:00:00")  # results of August that NSE enters only now
        self.list.insert(0, self.list.pop(3))
        self.run_job(older=False)
        self.assertEqual(len(self.fetched()), 1)
        self.run_job(older=False)
        self.assertEqual(self.fetched(), [])

    def test_consolidated_results_win_over_later_standalone_ones(self):
        self.file("MADEUP", 1, basis="Standalone")
        self.run_job()
        self.file("MADEUP", 2)
        self.run_job()
        self.assertEqual((self.stored(), self.fetched()), ({("MADEUP", 202609): 2}, [2]))
        self.file("MADEUP", 3, basis="Standalone")
        ca.PAGE = 1  # a page of the list that does not show the consolidated ones
        self.run_job()
        self.assertEqual((self.stored(), self.fetched()), ({("MADEUP", 202609): 2}, []))

    def test_a_company_that_changed_its_code(self):
        self.file("OLDNAME", 1, xbrl(COMPANY, end="2026-06-30", start="2026-04-01"), end="30-JUN-2026", day="05-Aug-2026")
        self.run_job()
        self.list[0]["symbol"] = "NEWNAME"  # NSE's list gives every filing under today's code
        self.file("NEWNAME", 2)
        self.run_job(changes={"OLDNAME": ("2026-10-01", "NEWNAME")})
        self.assertEqual((self.stored(), self.fetched()), ({("NEWNAME", 202606): 1, ("NEWNAME", 202609): 2}, [2]))

    def test_it_stops_at_the_first_refusal_and_keeps_what_it_has(self):
        for n, sym in enumerate(("AAA", "BBB", "CCC")):
            self.file(sym, n)
        for status in (403, 429):
            self.refuse = {self.list[1]["xbrl"]: (status, b"")}
            with self.subTest(status):
                self.assertEqual(self.run_job(), ["Company results"])
                self.assertEqual(self.stored(), {("CCC", 202609): 2})
                self.assertEqual(self.asked[-1], self.list[1]["xbrl"])
                self.assertIsNone(json.loads(ca.STATE_PATH.read_text())["asOf"])
        self.refuse = {}
        self.assertEqual(self.run_job(), [])
        self.assertEqual((len(self.stored()), self.fetched()), (3, [1, 0]))

    def test_a_refusal_at_the_list_itself(self):
        self.file("AAA", 1)
        self.refuse = {ca.LIST_API.format(1, 3): (403, b"")}
        self.assertEqual((self.run_job(), len(self.asked), self.stored()), (["Company results"], 1, {}))

    def test_a_list_in_another_form(self):
        self.list = [{"company": "MADEUP", "file": "1.xml"}]
        self.assertEqual((self.run_job(), len(self.asked)), (["Company results"], 1))

    def test_nothing_is_fetched_without_the_share_list_to_check_against(self):
        self.file("MADEUP", 1)
        self.listed = {}
        self.assertEqual((self.run_job(), self.asked), (["Company results"], []))

    def test_it_gives_up_when_nothing_usable_comes_back(self):
        for n in range(3):
            self.file(f"S{n}", n)
        self.file("LAST", 9)
        self.refuse = {r["xbrl"]: (200, b"<!DOCTYPE html><html>") for r in self.list[1:]} | {self.list[2]["xbrl"]: (0, b"")}
        ca.PAGE = 10
        self.assertEqual((self.run_job(), self.stored(), len(self.asked)), (["Company results"], {("LAST", 202609): 9}, 5))
        self.assertEqual(json.loads(ca.STATE_PATH.read_text())["unread"], {})  # they are asked for again next time

    def test_one_request_a_second_and_no_more_than_allowed(self):
        for n in range(8):
            self.file(f"S{n}", n)
        self.assertEqual(self.run_job(most=6), [])
        self.assertEqual((len(self.asked), self.waits), (6, [(n, 1) for n in range(1, 6)]))
        self.assertEqual(self.fetched(), [7, 6, 5, 4])  # newest first; the other two requests were pages of the list
        self.run_job()
        self.assertEqual((self.fetched(), len(self.stored())), ([3, 2, 1, 0], 8))
        self.run_job()
        self.assertEqual(len(self.asked), 2)  # nothing new: the first page, and one further back

    def test_a_filing_entered_late_far_down_the_list_is_found(self):
        for n in range(12):
            self.file(f"S{n}", n)
        self.run_job()
        self.file("LATE", 99)
        self.list.insert(9, self.list.pop(0))
        runs = 0
        while ("LATE", 202609) not in self.stored() and runs < 5:
            self.run_job()
            runs += 1
        self.assertLessEqual(runs, 4)

    def test_a_filing_that_cannot_be_read_is_asked_for_once(self):
        self.file("GONE", 1)
        self.file("ODD", 2, xbrl({"SomethingElse": 1}))
        self.files.pop(self.list[1]["xbrl"])
        self.assertEqual(self.run_job(), [])
        self.assertEqual((self.fetched(), self.stored()), ([2, 1], {}))
        self.assertEqual(list(json.loads(ca.STATE_PATH.read_text())["unread"]), ["2", "1"])
        self.run_job()
        self.assertEqual(self.fetched(), [])

    def test_twelve_quarters_are_kept(self):
        self.assertEqual([ca.oldest_kept(datetime.date(*d)) for d in ((2026, 12, 31), (2027, 1, 2), (2027, 4, 1))], [202312, 202403, 202406])
        self.file("MADEUP", 1, end="30-SEP-2026")
        self.file("MADEUP", 2, xbrl(COMPANY, end="2023-09-30", start="2023-07-01"), end="30-SEP-2023")
        self.run_job()
        self.assertEqual((self.stored(), self.fetched()), ({("MADEUP", 202609): 1}, [1]))
        self.run_job(today=datetime.date(2029, 11, 20))
        self.assertEqual(self.stored(), {})

    def test_only_changed_files_are_written(self):
        self.file("AAA", 1)
        self.file("BBB", 2)
        self.run_job()
        before = {p.name: p.stat().st_mtime_ns for p in self.folder.iterdir()}
        self.file("BBB", 3, xbrl({**COMPANY, "RevenueFromOperations": 101}))
        self.run_job()
        self.assertEqual({p.name for p in self.folder.iterdir() if p.stat().st_mtime_ns != before[p.name]}, {f"{ca.shard_of('BBB')}.json", "index.json"})


class Numbers(unittest.TestCase):
    def test_rounding(self):
        self.assertEqual([ca.short("revenue", v) for v in (0.0, 0.01234567, 12.3456, -1234.56, 98765.4, 250.0, None)], [0, 0.0123, 12.35, -1234.6, 98765, 250, None])
        self.assertEqual([ca.short(k, 1234.567) for k in ("eps", "face")], [1234.57, 1234.57])

    def test_which_file_a_company_is_in(self):
        self.assertEqual([ca.shard_of(s) for s in ("SBIN", "M&M", "20MICRONS")], ["S0", "M0", "01"])


if __name__ == "__main__":
    unittest.main()
