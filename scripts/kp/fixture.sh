#!/bin/bash
# Records a REAL response as a test fixture. Generic browser User-Agent only; never send anything about the user.
# usage: fixture.sh get '<https url>' <out-file>         plain GET (NSE archives CSV/RSS, BSE, AMFI, niftyindices, World Bank, quote feed…)
#        fixture.sh nse '<api path?query>' <out-file>    NSE API (https://www.nseindia.in/api/<path>) with cookie warm-up; throttled across agents
set -uo pipefail
# the throttle lock and NSE cookie jar; shared by every copy of the repo that records fixtures at the same time
KP="${KP_ROOT:-${TMPDIR:-/tmp}/quantonedge-fixtures}"
UA='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'
mode="$1"; target="$2"; out="$3"; mkdir -p "$(dirname "$out")"
if [ "$mode" = "nse" ]; then
  mkdir -p "$KP/.sem"; find "$KP/.sem" -maxdepth 1 -name nse -type d -mmin +3 -exec rmdir {} \; 2>/dev/null
  until mkdir "$KP/.sem/nse" 2>/dev/null; do sleep 2; done
  trap 'sleep 2; rmdir "$KP/.sem/nse" 2>/dev/null' EXIT
  jar="$KP/.sem/nse-cookies.txt"
  if [ ! -s "$jar" ] || [ -n "$(find "$jar" -mmin +8 2>/dev/null)" ]; then
    curl -sS -L -m 25 -c "$jar" -A "$UA" -H 'Accept: text/html' -H 'Accept-Language: en-US,en;q=0.9' 'https://www.nseindia.in/' -o /dev/null
    sleep 1
  fi
  code=$(curl -sS -L -m 30 -b "$jar" -c "$jar" -A "$UA" -H 'Accept: application/json, text/plain, */*' -H 'Accept-Language: en-US,en;q=0.9' -H 'Referer: https://www.nseindia.in/' --compressed "https://www.nseindia.in/api/$target" -o "$out" -w '%{http_code}')
else
  case "$target" in *nseindia*) mkdir -p "$KP/.sem"; until mkdir "$KP/.sem/nse" 2>/dev/null; do sleep 1; done; trap 'sleep 1; rmdir "$KP/.sem/nse" 2>/dev/null' EXIT;; esac
  code=$(curl -sS -m 40 -L -A "$UA" -H 'Accept: */*' --compressed "$target" -o "$out" -w '%{http_code}')
fi
size=$(wc -c < "$out" | tr -d ' ')
echo "http=$code bytes=$size -> $out"
head -c 300 "$out" | tr '\n' ' ' | cut -c1-300; echo
[ "$code" = "200" ] && [ "$size" -gt 20 ]
