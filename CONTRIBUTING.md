# Contributing

Thanks for wanting to work on QuantOnEdge! Read [ARCHITECTURE.md](ARCHITECTURE.md) first: it maps the code in one page.

## Build and test

Requirements: JDK 17, the Android SDK (platform 36) and Node 18+. Point `local.properties` at your SDK (`sdk.dir=…`) or set `ANDROID_HOME`.

```bash
./gradlew testDebugUnitTest lintDebug   # every unit test + lint (what CI runs)
node docs/whatif.test.mjs              # the website's calculator matches the app's maths
(cd web && npm ci && npm test && npm run build)   # the browser app: tests, type-check and build (CI runs these too)
./gradlew assembleDebug                 # app/build/outputs/apk/debug/app-debug.apk
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

A debug build also takes test requests from adb (release builds ignore them):

```bash
adb shell am start -n com.quantonedge.app/.MainActivity --es prompt "/epstrend INFY"   # run one command
adb shell am start -n com.quantonedge.app/.MainActivity --es audit all                # every visual, live → files/artifact_audit.json
```

## Ground rules (CI enforces each one)

- **No new permissions, no networking outside `WebClient.kt` and `KiteMcpClient.kt`.** `OnDeviceOnlyTest` fails otherwise. The app has no Accessibility service; don't add one.
- **Only allow-listed hosts.** A command reads data with `f.get("https://$HOST/…")` where `HOST` is on `Hosts.ALLOWED` (`ai/term/Terminal.kt`), or `f.nse(path)`. A new source must be an exchange, regulator or open-data host, named in a constant, and listed in [SECURITY.md](SECURITY.md) (`DocsInSyncTest` checks).
- **Holdings and the watch list never go into a request** — not as a search, a symbol list or a price lookup. Use them only to filter or label what the phone already has. `NoHoldingInRequestsTest` runs every command to prove it.
- **Real data only.** Every number on a card comes from a source the card names. Tests use responses recorded from the real source, never invented ones.
- **Charts stay offline.** `viz.html` and `r_*.js` must not contain a URL, `fetch`, `XMLHttpRequest`, `import(` or `WebSocket`.
- **Read-only and educational.** Never place, modify or cancel orders; never tell anyone to buy or sell. Cards inform: what the data shows, what each rule says.
- **No personal data in the repo.** Fictional names and numbers in tests, issues and screenshots; use the What-If calculator's demo portfolio for visuals.
- **UI is compact and theme-aware.** Reuse `UiKit.kt` (`Kit`, `Pal`) and the chart palette `C` in `viz.html`; check both light and dark.

## Adding a command

1. Pick the pack that owns the topic (`ai/term/packs/*Pack.kt`), or create `XxxPack.kt` with `object XxxPack : Pack`.
2. Write an `object … : Feature` with:
   - `id` matching `[a-z][a-z0-9]{1,14}` and not used by another command or a chat command;
   - `usage` starting with `/id`, and a one-line `help` of 12–110 characters;
   - `method` (data, universe, method, parameters — shown under *How this was made*);
   - `visuals`: every visual `run` really draws, each with a family, when to use it, the decision it helps and an example `arg`.
3. Record real responses for its test: `scripts/kp/fixture.sh nse '<api path>' app/src/test/resources/packs/<unit>/<file>` (or `get '<https url>'`). It sends a generic browser request and nothing about you.
4. In the pack's test, run the feature on the fixtures with `TermTesting.Fake` and call `PackTesting.assertVisuals(feature, fake)`; it fails unless each declared visual is in the card with data.
5. Regenerate the registry and the README, then run everything:

   ```bash
   python3 scripts/kp/gen-registry.py .
   KP_UPDATE_DOCS=1 ./gradlew testDebugUnitTest --tests '*DocsInSyncTest*'
   ./gradlew testDebugUnitTest lintDebug
   ```
6. If it overlaps an existing command, add both to `Terminal.SAME_SUBJECT` or `SAME_MARKET` so each offers the other.

## Adding a chart type

1. Add `app/src/main/assets/viz/r_<type>.js` defining `R.<type> = function (d, h) { … }`. Use `svg(h)`, `W()`, the palette `C`, `showTip` and `T` from `viz.html`; draw "Nothing to show" for empty data; make every mark tappable for its exact figure.
2. `python3 scripts/kp/gen-viz.py .` adds it to the page's plug-in manifest.
3. Emit it from a feature with `Card.viz("<type>", data)` and declare it in that feature's `visuals`.
4. Look at it: `python3 scripts/kp/viz-shot.py app/build/kp-cards <out-dir>` draws every chart from the cards the tests wrote, at the phone's width, in light (`--light`) and dark. Set `CHROME` if Chrome isn't in the usual place.

## Commits and pull requests

- Commit messages: `type(scope): short description` — `feat`, `fix`, `refactor`, `docs`, `chore`, `style`, `test`.
- Never skip hooks or CI. A pull request should say what changed, why, and how it was checked (tests, and on a phone for UI).
- Update [CHANGELOG.md](CHANGELOG.md) for anything a user would notice.

## Project layout

| Path | What |
|---|---|
| `app/src/main/kotlin/com/quantonedge/app/MainActivity.kt` | The app's one screen: chat, drawer, launch requests |
| `…/ai/` | Chat, planner, model, voice, cards, networking (`WebClient.kt`, `KiteMcpClient.kt`) |
| `…/ai/term/` | The terminal: `Feature`, `Card`, `Terminal` (registry, hosts, see-also), core commands |
| `…/ai/term/packs/` | Data packs, one topic each; `PackRegistry.kt` is generated |
| `…/ai/data/` | The phone's market history, corporate actions, refresh schedule, downloads, alerts |
| `…/DreamSheet.kt`, `Dreams.kt`, `Projection.kt`, `Stock.kt` | The What-If calculator and its pure maths |
| `app/src/main/assets/viz/` | The offline chart page, D3 and one plug-in per chart type |
| `app/src/test/` | Unit tests; `resources/packs/<unit>/` holds recorded real responses |
| `scripts/kp/` | Fixture recorder, generators, chart screenshots |
| `tools/` | Optional Mac research tools (not needed to build or use the app) |
| `docs/` | The project website (GitHub Pages) and its calculator test |
