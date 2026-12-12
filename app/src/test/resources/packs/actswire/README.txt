Recorded real responses for the "actswire" pack (corporate acts from NSE filings).

Recorded on 2026-12-12 with scripts/kp/fixture.sh nse '<path>' (generic browser User-Agent, no personal data).
Every row is exactly as NSE sent it. Where a response was too big for a fixture, whole rows were dropped; no value was edited or added.

  corporate-announcements?index=equities&from_date=…&to_date=…
    market_latest.json   10-12-2026 .. 12-12-2026   68 of 857 rows: every 6th material filing and every 40th routine one, in the order received
    market_prev.json     07-12-2026 .. 09-12-2026   57 of 1242 rows: every 9th material filing and every 50th routine one, in the order received

  corporate-announcements?index=equities&subject=<subject>&from_date=12-11-2026&to_date=12-12-2026
    s_acquisition.json   Acquisition                               the newest 42 of 137 rows
    s_merger.json        Amalgamation/Merger                       all 35 rows
    s_scheme.json        Scheme of Arrangement                     all 20 rows
    s_sale.json          Sale or disposal                          all 15 rows
    s_openoffer.json     Public Announcement-Open Offer            all 8 rows
    s_issue.json         Issue of Securities                       all 18 rows
    s_qip.json           Qualified Institutional Placement         all 4 rows
    s_pref.json          Preferential issue                        all 4 rows
    s_rights.json        Rights Issue                              all 8 rows
    s_buyback.json       Buyback                                   all 15 rows
    s_dividend.json      Dividend                                  all 17 rows
    s_bagging.json       Bagging/Receiving of orders/contracts     the newest 52 of 154 rows
    s_awarding.json      Awarding of order(s)/contract(s)          all 18 rows

  corporate-announcements?index=equities&symbol=RELIANCE&from_date=12-12-2025&to_date=12-12-2026
    sym_reliance.json    all 161 rows

  corporate-credit-rating?index=equities&from_date=12-11-2026&to_date=12-12-2026
    rating.json          81 of 903 rows: NSE repeats a rating action for every bond (ISIN) it covers; kept the first row of each distinct
                         company + agency + action + rating + outlook + broadcast time, and the first two where the action is not a reaffirmation

"Material" above means: not classified as a routine filing or an investor-meet notice by EventActs at the time of trimming.
