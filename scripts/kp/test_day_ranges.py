"""
The last sessions' ranges, trades and delivery that the stock screens read from `day_ranges.json`. All prices here are made up.
Run it with: python3 -m unittest discover -s scripts/kp
"""
import unittest
from unittest import mock

import daily_details as details


def row(days: list[tuple]) -> dict:
    return dict(zip(details.RANGE_FIELDS, details.last_ranges(days)))


class LastRanges(unittest.TestCase):
    def test_a_stock_with_enough_days(self):
        # Highs climb by one a day and each day is two wide; the day before the last is one wide.
        days = [(100 + i, 101 + i, 99 + i, 10, 1000, 50.0) for i in range(60)] + [(170, 172, 165, 20, 4000, 30.0)]
        days[-2] = (159, 160, 159, 10, 3000, 10.0)
        got = row(days)
        self.assertEqual((got["open"], got["high"], got["low"]), (170, 172, 165))
        self.assertEqual((got["high20"], got["high55"], got["narrowest6"]), (160, 160, 1))
        self.assertEqual(got["spell1"], round((172 / 140 - 1) * 100, 2))
        self.assertEqual(got["spell3"], round((121 / 100 - 1) * 100, 2))
        self.assertEqual((got["trades"], got["lot"], got["lot20"]), (20, 200, round((19 * 1000 + 3000) / 200, 1)))
        self.assertEqual((got["delivery"], got["delivery20"]), (30, round((19 * 1000 * 50 + 3000 * 10) / 22000, 2)))

    def test_a_new_listing_has_only_its_last_day(self):
        got = row([(100, 110, 95, 5, 50, None)])
        self.assertEqual(got.pop("open"), 100)
        self.assertEqual({k: v for k, v in got.items() if v is not None}, {"high": 110, "low": 95, "trades": 5, "lot": 10})

    def test_delivery_of_a_session(self):
        rows = [(2e7, 20.0), (1e7, 40.0), (1e7, 60.0), (9e6, 99.0)]
        stocks, low, _, middle, _, high, money = details.delivery_day(rows)
        self.assertEqual((stocks, low, middle, high), (3, 20, 40, 60))
        self.assertEqual(money, round((2e7 * 20 + 1e7 * 100 + 9e6 * 99) / 4.9e7, 2))
        self.assertEqual(details.delivery_day([(5, 50.0)]), [0, *[None] * 6])

    def test_prices_are_in_todays_shares_and_a_day_without_trades_is_skipped(self):
        dates = ["2026-12-30", "2026-12-31", "2027-01-01"]
        shard = {"stocks": {"AAA": {"o": 0, "c": [50, 50, 60], "v": [200, 0, 100]}, "OLD": {"o": 0, "c": [10, 10, 10], "v": [5, 0, 0]}}}
        # A share became two after the first day, so its price as traded was 100 then.
        years = {2026: {"A0": {"dates": dates[:2], "stocks": {"AAA": {"at": 0, "c": [10000, 0], "o": [-200, None], "h": [400, None], "l": [-1000, None], "n": [4, 0], "d": [5000, None]},
                                                            "OLD": {"at": 0, "c": [1000, 0], "o": [0, None], "h": [0, None], "l": [0, None], "n": [1, 0], "d": [None, None]}}}},
                 2027: {"A0": {"dates": dates[2:], "stocks": {"AAA": {"at": 0, "c": [6000], "o": [0], "h": [100], "l": [-100], "n": [10], "d": [2500]}}}}}
        seen = {}
        with mock.patch.object(details, "load_year", lambda y: years[y]), mock.patch.object(details, "last_ranges", lambda days: seen.setdefault("days", days) and []):
            got = details.day_ranges({"dates": dates}, [shard])
        self.assertEqual(list(got["stocks"]), ["AAA"])
        self.assertEqual(seen["days"], [(49, 52, 45, 4, 200, 50), (60, 61, 59, 10, 100, 25)])


if __name__ == "__main__":
    unittest.main()
