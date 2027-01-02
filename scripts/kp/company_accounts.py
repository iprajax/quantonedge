"""
Company results (`company/{A..Z,0}{0..3}.json`): revenue, costs, profit, EPS and balance sheet for each of the last twelve
quarters, read from the XBRL files companies send to NSE. The site loads one of these files when a company card needs it.

Every figure is one a company filed, or the sum of lines it filed (the lists of tags below say which). Nothing is estimated or
carried over. Filers do make mistakes: a share count typed as paid-up capital, lakhs sent as rupees. So each filing is compared
with itself, with NSE's own share list and with the company's other quarters. A figure they contradict is left out, never
corrected, and the quarter's `left` says what is missing.

One filing is kept per company and quarter: the consolidated one when there is one, and the newest revision.
"""
import datetime
import json
import math
import re
import time
import xml.etree.ElementTree as ET
from typing import NamedTuple

import nse_files as nse
import stock_directory
from stored_prices import DATA_DIR, LETTERS, dump, read_json, write_json

COMPANY_DIR = DATA_DIR / "company"
STATE_PATH = COMPANY_DIR / "index.json"
LIST_API = "https://www.nseindia.com/api/integrated-filing-results?index=equities&type=Integrated%20Filing-%20Financials&page={}&size={}"
PAGE = 1000  # lines in one page of NSE's list
QUARTERS = 12
PARTS = 4  # files per first letter: with twelve quarters, all companies in S would be over half a megabyte
SOURCE = "Company results"

# One quarter is a list in this order. Money is in crore rupees. A blank is null, or a list that ends early: the company did not
# give the figure, or it was left out. Zero is a zero the company filed, except that a zero EPS beside a real profit, and a zero
# owners' profit, paid-up capital, face value or bad-loan share, only mean that nobody filled the field in: these are blank.
FIELDS = [
    "end",  # month the quarter ended, 202609
    "months",  # how many months the figures cover: 3, or 6 for a company that reports every half-year
    "basis",  # 1 consolidated, 0 the company alone
    "kind",  # 1 company, 2 finance company, 3 bank, 4 life insurer, 5 general insurer, 6 insurer under the 2026 accounting standard
    "filed",  # day the results were sent to NSE, 20261103
    "audited",
    "id",  # NSE's number for the filing every figure here comes from
    "left",  # figures filed but not believed: u all amounts (wrong unit), m all amounts (three or six months?), p paid-up capital, f face value, e EPS, o owners' profit, b a balance sheet line below zero
    "revenue",  # a bank's interest earned; an insurer's net premium (kinds 4 and 5) or insurance revenue (6)
    "otherIncome",
    "materials",  # materials used, goods bought for sale, and the change in stock
    "employees",
    "finance",  # finance cost; a bank's interest paid
    "depreciation",
    "otherExpenses",
    "exceptional",  # a gain is positive
    "pbt",
    "tax",
    "afterTax",  # share of associates, discontinued business and regulatory balances: profit = pbt - tax + afterTax
    "profit",  # before the minority's share; for banks and companies under the old accounting standards also before associates
    "ownersProfit",  # what belongs to this company's shareholders, where the filing gives it
    "eps",  # basic, for this period only, in rupees per share as it was at the time
    "paidUp",
    "face",  # rupees
    "yearIncome",  # revenue and other income since the financial year began, as filed. It is here to check the June quarter, not to be shown
    # The balance sheet, mostly filed for March and September only
    "assets",
    "equity",  # the minority's share included; a bank's capital and reserves
    "minority",
    "borrowings",  # long and short term, bonds and a finance company's deposits; lease liabilities are not in it
    "cash",  # with bank balances
    "receivables",
    "inventories",
    # Banks; `provisions` also for finance companies
    "provisions",
    "operatingProfit",
    "deposits",
    "advances",
    "grossNpa",  # % of advances
    "netNpa",
]
PERIOD = [*FIELDS[FIELDS.index("revenue"):FIELDS.index("eps") + 1], "yearIncome", "provisions", "operatingProfit"]
MONEY = [f for f in PERIOD if f != "eps"] + ["paidUp", *FIELDS[FIELDS.index("assets"):FIELDS.index("inventories") + 1], "deposits", "advances"]
FACES = {1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 25, 50, 100, 1000}

# What each form calls these figures. Several tags are added up; a form has only its own ones. Nearly the same names serve the
# filings from before March 2025.
COMPANY = {
    "revenue": "RevenueFromOperations", "otherIncome": "OtherIncome",
    "materials": "CostOfMaterialsConsumed PurchasesOfStockInTrade ChangesInInventoriesOfFinishedGoodsWorkInProgressAndStockInTrade",
    "employees": "EmployeeBenefitExpense", "finance": "FinanceCosts",
    "depreciation": "DepreciationDepletionAndAmortisationExpense DepreciationAndAmortisationExpense",
    "otherExpenses": "OtherExpenses FeesAndCommissionExpense NetLossOnFairValueChanges NetLossOnDerecognitionOfFinancialInstrumentsUnderAmortisedCostCategory",
    "provisions": "ImpairmentOnFinancialInstruments", "exceptional": "ExceptionalItemsBeforeTax ExceptionalItems ExtraordinaryItems",
    "pbt": "ProfitBeforeTax", "tax": "TaxExpense",
    "afterTax": "ShareOfProfitLossOfAssociatesAndJointVenturesAccountedForUsingEquityMethod ProfitLossFromDiscontinuedOperationsAfterTax "
                "ProfitLossFromDiscontinuingOperationAfterTax NetMovementInRegulatoryDeferralAccountBalancesRelatedToProfitOrLossAndTheRelatedDeferredTaxMovement",
    "profit": "ProfitLossForPeriod ProfitLossForPeriodBeforeMinorityInterest",
    "ownersProfit": "ProfitOrLossAttributableToOwnersOfParent ProfitLossForThePeriod",
    "eps": "BasicEarningsLossPerShareFromContinuingAndDiscontinuedOperations",
    "paidUp": "PaidUpValueOfEquityShareCapital", "face": "FaceValueOfEquityShareCapital",
}
BANK = {
    "revenue": "InterestEarned", "otherIncome": "OtherIncome", "employees": "EmployeesCost", "finance": "InterestExpended", "otherExpenses": "OtherOperatingExpenses",
    "provisions": "ProvisionsOtherThanTaxAndContingencies", "operatingProfit": "OperatingProfitBeforeProvisionAndContingencies", "exceptional": "ExceptionalItems",
    "pbt": "ProfitLossFromOrdinaryActivitiesBeforeTax", "tax": "TaxExpense", "profit": "ProfitLossForThePeriod",
    "ownersProfit": "ProfitLossAfterTaxesMinorityInterestAndShareOfProfitLossOfAssociates", "eps": "BasicEarningsPerShareAfterExtraordinaryItems",
    "paidUp": "PaidUpValueOfEquityShareCapital", "face": "FaceValueOfEquityShareCapital",
}
INSURER_EPS = "BasicAndDilutedEPSAfterExtraordinaryItemsNetOfTaxExpenseForThePeriodNotToBeAnnualized"
LIFE = {"revenue": "NetPremiumIncome", "pbt": "ProfitLossBeforeTax", "tax": "ProvisionsForTaxes", "profit": "ProfitLossAfterTaxAndExtraordinaryItems", "eps": INSURER_EPS}
GENERAL = {"revenue": "PremiumEarned", "pbt": "ProfitOrLossBeforeTax", "tax": "ProvisionForTax", "profit": "ProfitLossAfterTax", "eps": INSURER_EPS}
INSURER = {"revenue": "InsuranceRevenue", "pbt": "ProfitLossBeforeTax", "tax": "CurrentTax DeferredTax", "profit": "ProfitLossForPeriod",
           "eps": "BasicEarningsLossPerShareFromContinuingAndDiscontinuedOperations"}
COMPANY_SHEET = {
    "assets": "Assets", "equity": "Equity ShareholdersFunds MinorityInterest", "minority": "NonControllingInterest MinorityInterest",
    "borrowings": "BorrowingsNoncurrent BorrowingsCurrent Borrowings DebtSecurities SubordinatedLiabilities Deposits LongTermBorrowings ShortTermBorrowings",
    "cash": "CashAndCashEquivalents BankBalanceOtherThanCashAndCashEquivalents",
    "receivables": "TradeReceivablesCurrent TradeReceivablesNoncurrent TradeReceivables", "inventories": "Inventories",
}
BANK_SHEET = {"assets": "Assets", "equity": "Capital ReservesAndSurplus", "borrowings": "Borrowings", "deposits": "Deposits", "advances": "Advances",
              "cash": "CashAndBalancesWithReserveBankOfIndia BalancesWithBanksAndMoneyAtCallAndShortNotice"}
SHEET_CAPITAL = "EquityShareCapital ShareCapital Capital PaidUpEquityCapital"
# A tag only that form has -> kind, its period figures, its balance sheet. The older insurers' sheets do not add up to one total.
FORMS = {
    "InterestExpended": (3, BANK, BANK_SHEET), "InsuranceRevenue": (6, INSURER, {"assets": "Assets", "equity": "Equity"}),
    "NetPremiumIncome": (4, LIFE, {}), "PremiumEarned": (5, GENERAL, {}),
    "ImpairmentOnFinancialInstruments": (2, COMPANY, COMPANY_SHEET), "RevenueFromOperations": (1, COMPANY, COMPANY_SHEET),
}


# ------------------------------------------------------------------------------------------------ NSE's list
class Filing(NamedTuple):
    sym: str
    end: int
    basis: int
    filed: int
    id: int
    audited: int
    url: str
    entered: int  # day NSE put it on its list, whose order follows it


def compact_day(raw: str | None) -> int:
    """'30-Oct-2026 21:32:55' -> 20261030; 0 when there is none."""
    return int(nse.day_of((raw or "")[:11]).replace("-", "") or 0)


def listed_filing(r: dict) -> Filing | None:
    """
    One line of NSE's list, or of the older list it kept until March 2025. None when it names no file. The list has each
    company under today's code. Some filings were recorded again weeks later; `filed` is the day the results came out.
    """
    end, url = compact_day(r.get("qe_Date") or r.get("toDate")) // 100, str(r.get("xbrl"))
    filed = next(filter(None, map(compact_day, (r.get(k) for k in ("broadcast_Date", "revised_Date", "creation_Date", "filingDate")))), 0)
    if not r.get("symbol") or not end or not filed or not re.match(r"https://nsearchives\.nseindia\.(com|in)/\S+\.xml$", url):
        return None
    return Filing(r["symbol"], end, int(r.get("consolidated") == "Consolidated"), filed, int(r.get("seq_Id") or r["seqNumber"]), int(r.get("audited") == "Audited"), url,
                  compact_day(r.get("creation_Date")) or filed)


def oldest_kept(today: datetime.date) -> int:
    """The first of the last twelve quarters that have ended, as 202403."""
    first = (today.year * 12 + today.month - 1) // 3 * 3 - 1 - 3 * (QUARTERS - 1)
    return first // 12 * 100 + first % 12 + 1


# ------------------------------------------------------------------------------------------------ one filing
def facts(raw: bytes) -> dict[str, dict[str, float | str]]:
    """{context: {tag: value}} for the quarter (OneD), the year to date (FourD) and the day the quarter ended (OneI)."""
    out: dict[str, dict[str, float | str]] = {"OneD": {}, "FourD": {}, "OneI": {}}
    for el in ET.fromstring(raw):
        if el.get("contextRef") in out:
            n = nse.number(el.text)
            out[el.get("contextRef")].setdefault(el.tag.rsplit("}")[-1], n if n is not None and math.isfinite(n) else el.text or "")
    return out


def total(values: dict[str, float | str], tags: str) -> float | None:
    found = [v for t in tags.split() if isinstance(v := values.get(t), float)]
    return sum(found) if found else None


def in_crore(values: dict[str, float | str], tags: str) -> float | None:
    v = total(values, tags)
    return None if v is None else v / 1e7


def months_between(start: str, end: str) -> int:
    return (int(end[:4]) - int(start[:4])) * 12 + int(end[5:7]) - int(start[5:7]) + 1


def read_filing(f: Filing, raw: bytes, known: nse.Capital | None = None, split_on: str = "") -> dict | str:
    """One quarter, checked. A text says why the file cannot be used. `known` is NSE's share list; see `check` for `split_on`."""
    try:
        got = facts(raw)
    except ET.ParseError:
        return "not an XBRL file"
    period, sheet = got["OneD"], got["OneI"]
    form = next((v for tag, v in FORMS.items() if tag in period), None)
    start, end = str(period.get("DateOfStartOfReportingPeriod")), str(period.get("DateOfEndOfReportingPeriod"))
    if not form:
        return "a form this job does not know"
    if not nse.day_of(start) or compact_day(end) // 100 != f.end or (period.get("NatureOfReportStandaloneConsolidated") == "Consolidated") != bool(f.basis):
        return "its period or basis is not the one NSE lists"
    if (months := months_between(start, end)) not in (3, 6):
        return f"it covers {months} months"
    kind, names, sheet_names = form
    row = {**dict.fromkeys(FIELDS), "end": f.end, "months": months, "basis": f.basis, "kind": kind, "filed": f.filed, "audited": f.audited, "id": f.id, "left": ""}
    for k, tags in names.items():
        row[k] = total(period, tags) if k in ("eps", "face") else in_crore(period, tags)
    if kind <= 3:
        row["yearIncome"] = in_crore(got["FourD"], f"{names['revenue']} {names['otherIncome']}")
    if sheet.get("Assets") and sheet_names:
        for k, tags in sheet_names.items():
            row[k] = in_crore(sheet, tags)
    capital = in_crore(sheet, SHEET_CAPITAL.split()[-1] if kind == 5 else SHEET_CAPITAL)
    if kind > 3:
        row["paidUp"] = capital
    bad = {k: (total(period, amount), total(period, share)) for k, amount, share in (
        ("grossNpa", "GrossNonPerformingAssets", "PercentageOfGrossNpa"), ("netNpa", "NonPerformingAssets", "PercentageOfNpa"))}
    if kind == 3 and all(a and p for a, p in bad.values()):  # many banks leave these at zero; amount / share is the loan book both times
        gross, net = (a / p for a, p in bad.values())
        if 0.7 < gross / net < 1.4:
            row.update({k: round(p * 100, 2) for k, (_, p) in bad.items()})
    check(row, capital, in_crore(period, "ProfitOrLossAttributableToNonControllingInterests"), known, split_on)
    return row


# ------------------------------------------------------------------------------------------------ what can be believed
def leave_out(row: dict, why: str, *names: str) -> None:
    for k in names:
        row[k] = None
    if why not in row["left"]:
        row["left"] += why


def other_unit(ratio: float) -> bool:
    """Ten, a hundred, a lakh ... times more or less: the same amount in another unit."""
    power = math.log10(ratio) if ratio > 0 else 0
    return round(power) != 0 and abs(power - round(power)) < 0.005


def check(row: dict, sheet_capital: float | None, minority: float | None, known: nse.Capital | None, split_on: str) -> None:
    """
    Leave out what the filing itself or NSE's share list contradicts. Profit divided by EPS is the number of shares, and so are
    paid-up capital and the balance sheet's share capital divided by the face value: a wrong one stands alone against the others.
    `split_on` is the day of the last split or consolidation: a face value from before it may differ from today's.
    """
    face, eps, profit, owners = row["face"], row["eps"], row["profit"], row["ownersProfit"]
    if not face:
        row["face"] = None
    elif face not in FACES or (known and known.face and face != known.face and int(split_on[:7].replace("-", "") or 0) <= row["end"]):
        leave_out(row, "f", "face")
    face = row["face"] or (known.face if known else None)
    listed = known.face * known.shares / 1e7 if known and known.face and known.shares else None

    def fits(amount: float | None, capital: float | None) -> bool:
        if amount is None or not capital or not face or eps is None:
            return False
        per_share = amount / (capital / face)
        return abs(per_share - eps) <= max(0.02, 0.35 * max(abs(per_share), abs(eps)))  # the average number of shares differs from the last one

    capitals = [c for c in (sheet_capital, listed) if c]
    if not row["paidUp"]:
        row["paidUp"] = None
    else:
        telling = face and eps and abs(eps) >= 0.1
        agreed = any(abs(row["paidUp"] / c - 1) < 0.1 for c in capitals) or (telling and (fits(profit, row["paidUp"]) or fits(owners, row["paidUp"])))
        if row["paidUp"] < 0 or (not agreed and (capitals or telling)):
            leave_out(row, "p", "paidUp")
    if row["paidUp"]:
        capitals.append(row["paidUp"])
    if listed and known.face != face:
        capitals.append(known.shares * face / 1e7)  # EPS may already count the shares of a later split

    if not owners and profit:
        row["ownersProfit"] = owners = None
    elif None not in (owners, minority, profit) and abs(owners + minority - profit) > max(0.05, 0.01 * abs(profit)):
        leave_out(row, "o", "ownersProfit")
    elif owners is not None and eps and any(fits(profit, c) for c in capitals) and not any(fits(owners, c) for c in capitals):
        leave_out(row, "o", "ownersProfit")
    if not any(fits(p, c) for p in (row["ownersProfit"], profit) for c in capitals):
        if eps:
            leave_out(row, "e", "eps")
        row["eps"] = None
    if below_zero := [k for k in ("borrowings", "cash", "receivables", "inventories") if (row[k] or 0) < 0]:
        leave_out(row, "b", *below_zero)
    if listed and row["paidUp"] and other_unit(listed / row["paidUp"]):
        leave_out(row, "u", *MONEY)


def month_number(end: int) -> int:
    return end // 100 * 12 + end % 100


def income(row: dict) -> float:
    return (row["revenue"] or 0) + (row["otherIncome"] or 0)


def costs(row: dict) -> float:
    return income(row) + (row["exceptional"] or 0) - (row["pbt"] or 0)


def compare_quarters(rows: dict[int, dict]) -> None:
    """Leave out what a company's filings show only side by side. Runs each time one of them is stored."""
    for end, r in rows.items():
        near = [o for e, o in rows.items() if e != end and abs(month_number(e) - month_number(end)) <= 6]
        if r["months"] == 6 and any(o["months"] == 3 for o in near):
            # A company that files quarters and ticks "half-yearly" has sent sometimes the quarter, sometimes the half-year.
            leave_out(r, "m", *PERIOD)
        # When profit and EPS disagree, costs a hundred times more or less than in every other quarter show that it is the profit.
        others = [costs(o) for e, o in rows.items() if e != end and o["basis"] == r["basis"] and costs(o) > 0]
        if "e" in r["left"] and costs(r) > 0 and len(others) > 1 and all(abs(math.log10(costs(r) / c)) >= 2 for c in others):
            leave_out(r, "u", *MONEY)
        # September's year to date says what the company now takes its June quarter to have been.
        june = rows.get(end - 3)
        if end % 100 == 9 and june and r["yearIncome"] and june["basis"] == r["basis"] and june["months"] == r["months"] == 3:
            later = (income(r), r["yearIncome"] - income(r))
            if min(later) > 9.5 * income(june) > 0 or 0 < 9.5 * max(later) < income(june):
                leave_out(june, "u", *MONEY)


# ------------------------------------------------------------------------------------------------ stored files
Companies = dict[str, dict[int, dict]]  # code -> quarter -> figures


def shard_of(sym: str) -> str:
    """First letter and a digit: the sum of the code's characters, divided by four, leaves it. SBIN is in S0."""
    return f"{stock_directory.shard_key(sym)}{sum(map(ord, sym)) % PARTS}"


def short(field: str, v):
    """Rounded for display: paise and lakhs matter in a small figure, not in a large one."""
    if not isinstance(v, float):
        return v
    size = abs(v)
    v = round(v, 2 if field not in MONEY or 1 <= size < 1000 else 4 if size < 1 else 1 if size < 10000 else 0)
    return int(v) if v == int(v) else v


def packed(row: dict) -> list:
    values = [short(k, row[k]) for k in FIELDS]
    while values[-1] is None:
        values.pop()
    return values


def load() -> Companies:
    out: Companies = {}
    for path in sorted(COMPANY_DIR.glob("[A-Z0][0-9].json")):
        file = read_json(path, {"fields": [], "companies": {}})
        for sym, rows in file["companies"].items():
            out[sym] = {r["end"]: r for r in ({**dict.fromkeys(FIELDS), **dict(zip(file["fields"], values))} for values in rows)}
    return out


def save(companies: Companies, state: dict, oldest: int) -> int:
    """Write the files that changed; returns how many. Quarters before `oldest` are dropped."""
    shards: dict[str, dict[str, list]] = {f"{k}{n}": {} for k in LETTERS for n in range(PARTS)}  # an empty file says that none is held
    for sym in sorted(companies):
        rows = [packed(companies[sym][end]) for end in sorted(companies[sym]) if end >= oldest]
        if rows:
            shards[shard_of(sym)][sym] = rows
    COMPANY_DIR.mkdir(parents=True, exist_ok=True)
    files = {COMPANY_DIR / f"{k}.json": {"shard": k, "fields": FIELDS, "companies": v} for k, v in shards.items()}
    changed = [p for p, data in files.items() if not p.is_file() or p.read_text(encoding="utf-8") != dump(data)]
    for p in changed:
        write_json(p, files[p])
    for p in set(COMPANY_DIR.glob("[A-Z0][0-9].json")) - set(files):
        p.unlink()
    ends = [r[0] for v in shards.values() for rows in v.values() for r in rows]
    write_json(STATE_PATH, {**state, "companies": sum(map(len, shards.values())), "quarters": {str(e): ends.count(e) for e in sorted(set(ends))}})
    return len(changed)


def outranks(f: Filing, row: dict | None) -> bool:
    return row is None or (f.basis, f.id) > (row["basis"], row["id"])


def add(companies: Companies, sym: str, row: dict) -> None:
    rows = companies.setdefault(sym, {})
    rows[row["end"]] = row
    compare_quarters(rows)


def join_renamed(companies: Companies, changes: nse.CodeChanges) -> None:
    """Move the quarters of a company whose code has changed to its new code."""
    for old in list(companies):
        last = str(max(r["filed"] for r in companies[old].values()))
        new = nse.current_code(old, f"{last[:4]}-{last[4:6]}-{last[6:]}", changes)
        if new == old:
            continue
        for end, row in companies.pop(old).items():
            had = companies.setdefault(new, {}).get(end)
            if not had or (row["basis"], row["id"]) > (had["basis"], had["id"]):
                companies[new][end] = row
        compare_quarters(companies[new])


def split_dates(ledger: dict) -> dict[str, str]:
    """{code: day of its last split or consolidation}, from `corporate_actions.json`."""
    return {a["symbol"]: a["exDate"] for a in sorted(ledger.get("applied", []), key=lambda a: a["exDate"]) if re.search(r"spl|sub-?\s?div|consol", a["text"], re.I)}


# ------------------------------------------------------------------------------------------------ the daily update
class Line:
    """
    One request at a time, a full second after the last answer, and at most `most` of them. NSE blocks a connection that asks
    faster. At its first refusal, or after three requests in a row without a usable answer, nothing more is asked in this run.
    """

    def __init__(self, most: int):
        self.left, self.silent, self.stopped, self.asked = most, 0, "", 0

    @property
    def open(self) -> bool:
        return self.left > 0 and not self.stopped

    def get(self, url: str) -> tuple[int, bytes]:
        if self.asked:
            time.sleep(1)
        self.asked += 1
        self.left -= 1
        status, raw = nse.get(url, (30,))
        page = b"<html" in raw[:500].lower()  # a web page where a file should be
        self.silent = 0 if status == 404 or (raw and not page) else self.silent + 1
        if status in (403, 429):
            self.stopped = f"NSE refused ({status})"
        elif self.silent == 3:
            self.stopped = "NSE did not answer"
        return status, b"" if page else raw


def wanted(filings: list[Filing], companies: Companies, unread: dict, oldest: int) -> list[Filing]:
    """Those on one page of the list that are newer than what is stored, one per company and quarter, in the list's order."""
    best: dict[tuple[str, int], Filing] = {}
    for f in filings:
        had = best.get((f.sym, f.end))
        if f.end >= oldest and str(f.id) not in unread and outranks(f, companies.get(f.sym, {}).get(f.end)) and (not had or (f.basis, f.id) > (had.basis, had.id)):
            best[(f.sym, f.end)] = f
    return list(best.values())


def update(missing: list[str], today: datetime.date, changes: nse.CodeChanges, listed: dict[str, nse.Capital], ledger: dict, most: int = 300, older: bool = False) -> int:
    """
    Fetch the filings that are not stored yet, newest first, with at most `most` requests. Returns how many were stored. What
    arrived before NSE refused is kept, and `Company results` goes on the list of missing sources. `listed` is NSE's share list
    and `ledger` the corporate actions, to check each filing against; without the share list nothing is fetched.

    The daily job takes only what was filed since ten days before its last complete run. With `older` a run also reads on where
    the last one stopped further back, which fills the older quarters over many days. That is a large download: NSE blocked a
    connection over one, so it is started by hand and never by the job.
    """
    if not listed:
        missing.append(SOURCE)
        return 0
    companies, state, oldest = load(), read_json(STATE_PATH, {}), oldest_kept(today)
    join_renamed(companies, changes)
    unread, splits = state.setdefault("unread", {}), split_dates(ledger)
    line, stored, page, back = Line(most), 0, 1, state.get("page", 2)
    since = 0 if older else int(f"{datetime.date.fromisoformat(state.get('asOf') or today.isoformat()) - datetime.timedelta(days=10):%Y%m%d}")
    while line.open:
        _, raw = line.get(LIST_API.format(page, PAGE))
        try:
            answer = json.loads(raw)
            filings, last = [f for f in map(listed_filing, answer["data"]) if f], page * PAGE >= answer["totalCount"]
        except (ValueError, KeyError, TypeError):
            filings = []
        if not filings:
            line.stopped = line.stopped or "NSE's list did not arrive"
            break
        fresh = [f for f in filings if f.entered >= since]
        todo = wanted(fresh, companies, unread, oldest)
        done = 0
        for f in todo:
            if not line.open:
                break
            status, raw = line.get(f.url)
            row = read_filing(f, raw, listed.get(f.sym), splits.get(f.sym, "")) if status == 200 and raw else "NSE does not have the file" if status == 404 else None
            if isinstance(row, dict):
                add(companies, f.sym, row)
                stored += 1
            elif row:
                unread[str(f.id)] = f"{f.sym} {f.end}: {row}"
            done += row is not None
        if older and page >= back and done == len(todo):
            back = 2 if last else page + 1
        if last or len(fresh) < len(filings) or (not todo and page >= state.get("page", 2)):
            break
        page = page + 1 if todo else max(page + 1, state.get("page", 2))
    if line.stopped:
        missing.append(SOURCE)
    written = save(companies, {**state, "asOf": state.get("asOf") if line.stopped else today.isoformat(), "page": back}, oldest)
    print(f"Company results: {stored} filings stored with {line.asked} requests, {written} files written{'; ' + line.stopped if line.stopped else ''}")
    return stored
