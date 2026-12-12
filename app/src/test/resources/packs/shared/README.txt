Real NSE market history, cut from the app's own on-phone store (built from NSE's daily bhavcopy and index files) on 2026-12-12.
Nothing here is invented or adjusted; rows are only left out to keep the files small.
panel_real.bin     PanelFile "KPN1" snapshot: 740 trading days (2023-12-11..2026-12-11) x 97 stocks (the 80 most traded + Nifty IT/Bank/Auto members): adjusted close, daily return, traded value, volume.
index_history.csv  NSE index close, P/E, P/B, dividend yield: full daily history for 41 indices, and the latest two sessions for every index NSE published then (169).
members.csv        Official sector index constituents.  names.csv  NSE symbol -> company name.
Load them with PackTesting.panel() / indexHistory() / sectorBook() / names().
