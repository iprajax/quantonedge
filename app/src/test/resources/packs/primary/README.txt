Real responses recorded on 2026-12-12 (Saturday; last session Friday 2026-12-11) with scripts/kp/fixture.sh.
Nothing here is invented or edited; whole rows are only left out to keep the files small. "nse" = NSE's public JSON API, path as given to Fetch.nse().

current.json            nse ipo-current-issue                         whole response: the four issues open for bids.
upcoming.json           nse all-upcoming-issues?category=ipo          whole response: the two forthcoming issues.
past_2022.json ...      nse public-past-issues                        one recording (1,513 rows, 2012 onwards) stored as one file per year the issue opened;
past_2026.json                                                        rows of issues opened before 2022 are left out. 1,032 rows kept, each exactly as served
                                                                      (shares, SME, debt, InvIT and REIT rows alike). The test joins the five files back into one array.
detail_ATOMBERG.json    nse ipo-detail?symbol=ATOMBERG                whole response: a main-board issue while open (bids as of 11-Dec-2026 17:03).
detail_MILEGEARS.json   nse ipo-detail?symbol=MILEGEARS               whole response: a main-board issue after closing (bids as of 10-Dec-2026 19:00).
detail_YOGIRAJ_sme.json nse ipo-detail?symbol=YOGIRAJ&series=SME      whole response: an SME issue (bids by category, no reserved quantities).
hist_<SYMBOL>.json      nse historicalOR/generateSecurityWiseHistoricalData?symbol=<SYMBOL>&from=<listing day>&to=12-12-2026&type=priceVolumeDeliverable&series=ALL
                                                                      whole responses for the eight newest listings: INTEGRIS, TRAVELPLUS, TMCINDIA, SBTAPES, ENCUBE, SWARA, MONOMARK, MATANGI
                                                                      (ENCUBE, listed 10 Dec, was asked from 01-12-2026).
actions_equities.json   nse corporates-corporateActions?index=equities&from_date=15-06-2026&to_date=12-12-2026
                                                                      41 of 1,553 rows: every face-value split, bonus and scheme row; dividend, meeting and interest rows are left out.
actions_sme.json        nse corporates-corporateActions?index=sme&from_date=15-06-2026&to_date=12-12-2026     whole response (87 rows).
bhav_11122026.csv       NSE archives, sec_bhavdata_full_11122026.csv  the header and 232 of 3,579 rows: the shares on NSE's past-issue list that listed since November 2025
                                                                      (and four others). A recent listing missing here is missing from the full file too: it did not trade that day.
gmp_table.html          InvestorGain's public live IPO GMP page       only the <table id="reportTable"> element of the page, byte for byte.

The decade chart of /ipoyear reads NSE's EQUITY_L list from the app's existing fixture src/test/resources/data/equity_l.csv.
Prices for /ipovintage come from the shared real history in ../shared (see its README.txt).
