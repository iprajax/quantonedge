Recorded on 2026-12-12 with scripts/kp/fixture.sh (NSE API, generic browser User-Agent). Values are as NSE returned them.

ca_near.json          corporates-corporateActions?index=equities&from_date=09-11-2026&to_date=16-01-2027            whole response, 129 rows
ca_year.json          corporates-corporateActions?index=equities&from_date=21-11-2025&to_date=10-02-2027            trimmed, see below
ca_infy.json          corporates-corporateActions?index=equities&symbol=INFY&from_date=12-12-2016&to_date=10-02-2027       whole response, 24 rows
ca_kotakbank.json     corporates-corporateActions?index=equities&symbol=KOTAKBANK&from_date=12-12-2016&to_date=10-02-2027  whole response, 10 rows
board_meetings.json   corporate-board-meetings?index=equities&from_date=12-12-2026&to_date=16-01-2027               whole response, 32 rows
heat_nifty50.json     NextApi/apiClient/indexTrackerApi?functionName=getIndicesHeatMap&&index=NIFTY%2050            whole response, 50 stocks

ca_year.json: the full response is 2,140 rows (649 KB), over the fixture size limit. Whole rows were dropped by one rule, none edited:
  kept     every bonus, split, buyback, rights, demerger and scheme row (191 rows)
  kept     the dividend rows of Nifty 50 members and of the stocks in packs/shared/panel_real.bin (138 rows)
  dropped  all other dividend rows, REIT/InvIT distributions and government-bond interest rows
So counts of bonuses, splits, buybacks, rights issues and demergers in test cards are NSE's full counts for the year,
while dividend counts (/payouts) cover only those large stocks.
