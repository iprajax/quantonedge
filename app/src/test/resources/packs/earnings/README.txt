Real NSE responses recorded with scripts/kp/fixture.sh on 2026-12-12. No value is edited or invented; only whole rows or whole elements are left out to keep files small.
list_<SYM>.json       integrated-filing-results?index=equities&symbol=<SYM>&period_ended=all&type=Integrated Filing- Financials&page=1&size=24 (as recorded)
older_<SYM>.json      corporates-financial-results?index=equities&period=Quarterly&symbol=<SYM>&from_date=12-12-2023&to_date=12-12-2026 (as recorded)
x_<SYM>_<YYYY-MM>.xml the consolidated XBRL results document that list row links to, for the quarter ended that month
wire_<id>.xml         XBRL documents of six filings in filings_week.json (COALINDIA, VEEFIN, ABAN, CRYSTALCP, JHS, ABCIND); <id> is part of the file name in the row's link
                      XBRL trimming: kept the root element, schemaRef, units, contexts without a segment/scenario, and every fact of the single-quarter context (OneD);
                      all other contexts and facts (year-to-date, balance sheet, cash flow, segments) removed whole.
board_meetings.json   corporate-board-meetings?index=equities&from_date=07-12-2026&to_date=03-01-2027 (as recorded, 86 rows)
event_calendar.json   event-calendar?index=equities&from_date=01-10-2026&to_date=02-01-2027: only the rows of companies whose symbol starts with I or T (267 of 2,749 rows)
filings_week.json     integrated-filing-results?index=equities&from_date=05-12-2026&to_date=12-12-2026&…&page=1&size=200 (as recorded, 123 rows)
filings_month.json    integrated-filing-results?index=equities&from_date=12-11-2026&to_date=12-12-2026&…&page=1&size=1000: every 14th row in NSE's order (72 of 1,000 rows; totalCount untouched)
