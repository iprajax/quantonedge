# Contributing

QuantOnEdge is two apps in one repository: an Android app in `app/` and a browser app in `web/`. [ARCHITECTURE.md](ARCHITECTURE.md) maps the code of both and is the place to start.

## Build and test

The Android app needs JDK 17 and the Android SDK (platform 36), found through `local.properties` (`sdk.dir=…`) or `ANDROID_HOME`. The browser app needs Node; CI uses version 24.

```bash
./gradlew testDebugUnitTest lintDebug   # every unit test + lint (what CI runs)
node docs/whatif.test.mjs              # the project page's calculator matches the app's maths
(cd web && npm ci && npm test && npm run build)   # the browser app: tests, type-check and build (CI runs these too)
./gradlew assembleDebug                 # app/build/outputs/apk/debug/app-debug.apk
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

A debug build also takes test requests from adb (release builds ignore them):

```bash
adb shell am start -n com.quantonedge.app/.MainActivity --es prompt "/epstrend SBIN"   # run one command
adb shell am start -n com.quantonedge.app/.MainActivity --es audit all                # every visual, live → files/artifact_audit.json
```

## Ground rules for both apps

- **Real data only.** Every number on a card comes from a source the card names, with its date. Nothing is estimated in silence, and old data is never shown as today's.
- **Read-only and educational.** No orders are placed, modified or cancelled, and no text tells anyone to buy or sell. Cards inform: what the data shows, what each rule says.
- **No personal data in the repo.** Tests, issues and screenshots use fictional names and numbers.
- **Text describes the product as it is**, in the third person and the present tense, in short plain words. What is missing is said plainly.

## Ground rules for the Android app (enforced by tests in CI)

- **No new permissions, no networking outside `WebClient.kt` and `KiteMcpClient.kt`.** `OnDeviceOnlyTest` fails otherwise. The app has no Accessibility service and gets none.
- **Only allow-listed hosts.** A command reads data with `f.get("https://$HOST/…")` where `HOST` is on `Hosts.ALLOWED` (`ai/term/Terminal.kt`), or `f.nse(path)`. A new source must be an exchange, regulator or open-data host, named in a constant, and listed in [SECURITY.md](SECURITY.md) (`DocsInSyncTest` checks).
- **Holdings and the watch list never go into a request** — not as a search, a symbol list or a price lookup. Use them only to filter or label what the phone already has. `NoHoldingInRequestsTest` runs every command to prove it.
- **Recorded responses in tests.** Tests use responses recorded from the real source, never invented ones.
- **Charts stay offline.** `viz.html` and `r_*.js` must not contain a URL, `fetch`, `XMLHttpRequest`, `import(` or `WebSocket`.
- **UI is compact and theme-aware.** It reuses `UiKit.kt` (`Kit`, `Pal`) and the chart palette `C` in `viz.html`, and is checked in light and dark.

## Ground rules for the browser app

- **No backend.** Every answer is worked out in the browser from the files in `web/public/data/`.
- **No portfolio.** The site asks for no holdings and takes no file.
- **Missing data is named.** The site holds no company accounts, no open, high or low, and no prices from during the day. A command that needs them says so (`web/src/term/notOnWeb.ts`).
- **Dates come from the data.** The day of the prices and the time of the build are read from the files, never from the visitor's clock (`web/src/core/dataTime.ts`).
- **The first screen stays light.** It does not import the command engine or the detectors; `engineLoader.test.ts` fails otherwise.
- **Nothing new leaves the device.** A new service goes into the lists of [PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md), and analytics events carry no question, stock or amount.
- **It works at 390 pixels** and in both themes.

## Changing a card of the browser app

1. The desk that owns the topic is in `web/src/term/desks/`; `index.ts` lists them in the order they are asked.
2. Each card names its sources and date, and offers related commands.
3. A test in `web/src/core/` runs the command on the repository's data files.
4. `npm run visuals` records which charts each command draws, so the gallery lists only those; `node scripts/landing-core.mjs` updates the counts on the landing page.
5. `npm test` and `npm run build` pass. `core/docs.test.ts` names any document whose counts are out of date.

## Adding an Android command

1. The command goes into the pack that owns the topic (`ai/term/packs/*Pack.kt`), or into a new `XxxPack.kt` with `object XxxPack : Pack`.
2. It is an `object … : Feature` with:
   - `id` matching `[a-z][a-z0-9]{1,14}` and not used by another command or a chat command;
   - `usage` starting with `/id`, and a one-line `help` of 12–110 characters;
   - `method` (data, universe, method, parameters — shown under *How this was made*);
   - `visuals`: every visual `run` really draws, each with a family, when to use it, the decision it helps and an example `arg`.
3. Its test runs on recorded real responses: `scripts/kp/fixture.sh nse '<api path>' app/src/test/resources/packs/<unit>/<file>` (or `get '<https url>'`). It sends a generic browser request without personal details.
4. The pack's test runs the feature on the fixtures with `TermTesting.Fake` and calls `PackTesting.assertVisuals(feature, fake)`, which fails unless each declared visual is in the card with data.
5. The registry and the README are generated, then everything is run:

   ```bash
   python3 scripts/kp/gen-registry.py .
   KP_UPDATE_DOCS=1 ./gradlew testDebugUnitTest --tests '*DocsInSyncTest*'
   ./gradlew testDebugUnitTest lintDebug
   ```
6. A command that overlaps another is added with it to `Terminal.SAME_SUBJECT` or `SAME_MARKET`, so each offers the other.

## Adding a chart type

1. `app/src/main/assets/viz/r_<type>.js` defines `R.<type> = function (d, h) { … }`. It uses `svg(h)`, `W()`, the palette `C`, `showTip` and `T` from `viz.html`, draws "Nothing to show" for empty data, and gives the exact figure of every mark on a tap.
2. `python3 scripts/kp/gen-viz.py .` adds it to the page's plug-in manifest.
3. A feature emits it with `Card.viz("<type>", data)` and declares it in its `visuals`.
4. `python3 scripts/kp/viz-shot.py app/build/kp-cards <out-dir>` draws every chart from the cards the tests wrote, at the phone's width, in light (`--light`) and dark. `CHROME` names the browser when it is not in the usual place.

## Commits and pull requests

- Commit messages: `type(scope): short description` — `feat`, `fix`, `refactor`, `docs`, `chore`, `style`, `test`.
- Hooks and CI are never skipped. A pull request says what changed, why, and how it was checked (tests, and on a phone for UI).
- [CHANGELOG.md](CHANGELOG.md) gets a line for anything a user would notice.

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
| `web/src/term/desks/` | The cards of the browser app, one family of files per topic |
| `web/src/core/` | The browser app's data loading, trading days, detectors, web search and tests |
| `web/public/data/` | The market data files the site serves, rebuilt by `.github/workflows/web-data.yml` |
| `scripts/kp/` | Android: fixture recorder, generators, chart screenshots. Browser: the data build and the timer that starts it |
| `tools/` | Optional Mac research tools (not needed to build or use the app) |
| `docs/` | The project page (GitHub Pages) and its calculator test |
