Recorded on 2026-12-12 with scripts/kp/fixture.sh (generic browser User-Agent). Values are exactly as the sources returned them; nothing trimmed.

ind_nifty50list.csv   get https://www.niftyindices.com/IndexConstituent/ind_nifty50list.csv   NSE Indices' official Nifty 50 members (50 rows, with Industry)
ind_niftyitlist.csv   get https://www.niftyindices.com/IndexConstituent/ind_niftyitlist.csv   NSE Indices' official Nifty IT members (10 rows)
allIndices.json       nse allIndices   NSE's live index list (139 rows). Not read by the pack: the test uses it to cross-check the pack's 1-year
                      Nifty 50 change (computed from the shared on-phone index history) against NSE's own perChange365d and oneYearAgoVal.

Not recordable: nse equity-stockIndices?index=NIFTY%2050 returned HTTP 404 (an HTML page) on two tries, so no free-float market cap / index
weight source was available; /constituents and /indexmix size members by traded value from the phone's NSE price history instead, and say so.
