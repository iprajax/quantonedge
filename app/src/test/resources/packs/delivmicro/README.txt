Real NSE responses recorded on 2026-12-12 with scripts/kp/fixture.sh (generic browser User-Agent). Nothing is edited or invented;
whole rows are left out only to keep the files small.

bhav_11122026.csv        products/content/sec_bhavdata_full_11122026.csv (3,579 rows) cut to the most-traded rows of each series:
                         880 EQ, 150 SM, 100 BE, 40 ST, 15 GS, 15 GB and every BZ, IV, RR, E1, N1 and SZ row (1,258 rows).
bhav_<ddmmyyyy>.csv      the same file for the nine sessions before it (30 Nov to 10 Dec 2026), cut to the EQ rows of the
                         120 symbols with the highest EQ turnover on 11 Dec.
sec_list.csv             content/equities/sec_list.csv (3,649 rows) cut to the symbols kept in bhav_11122026.csv.
price_band_hitter.json   NSE API live-analysis-price-band-hitter, whole response (session of 11 Dec 2026).
