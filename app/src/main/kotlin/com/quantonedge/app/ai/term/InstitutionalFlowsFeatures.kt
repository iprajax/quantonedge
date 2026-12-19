package com.quantonedge.app.ai.term

import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeFormatterBuilder
import java.util.Locale
import kotlin.math.abs

/**
 * 15 live institutional NSE/BSE/NiftyIndices data-desk features powered by verified free official CSV & RSS dumps:
 *  - Participant F&O OI & Volume (`fao_participant_oi`, `fao_participant_vol`)
 *  - Live F&O Ban List (`fo_secban.csv`)
 *  - NSE Clearing-Corp Stock Volatility (`CMVOLT`)
 *  - NSE Corporate-Action-Adjusted 52-Week High/Low (`CM_52_wk_High_low`)
 *  - Live NSE RSS wires (Corporate Actions, Board Meetings, Surveillance Circulars, Annual Reports)
 *  - Delivery Accumulation / Distribution / Intraday Churn Scanners (`sec_bhavdata_full`)
 *  - Dedicated Block & Bulk Institutional Deal Tapes (`block.csv`, `bulk.csv`)
 *  - Official Nifty 50 / Midcap 150 / Smallcap 250 / Dividend 50 Index Constituents (`niftyindices.com`)
 */
object InstitutionalFlowsFeatures {
    private val DAY_FMT = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)
    private val SHORT_DAY = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH)
    private val MONTH_FMT = DateTimeFormatter.ofPattern("MMM ''yy", Locale.ENGLISH)
    private fun caseless(pattern: String) = DateTimeFormatterBuilder().parseCaseInsensitive().appendPattern(pattern).toFormatter(Locale.ENGLISH)
    private val DATE_SHAPES = listOf(
        Regex("""\d{1,2}-[A-Za-z]{3}-\d{4}""") to caseless("d-MMM-yyyy"),
        Regex("""\d{1,2} [A-Za-z]{3} \d{4}""") to caseless("d MMM yyyy"),
        Regex("""\d{1,2}-[A-Za-z]{3}-\d{2}\b""") to caseless("d-MMM-yy"),
    )

    /** The first date written in [text] the way NSE writes them: 11-Dec-2026, 11 Dec 2026 or 11-DEC-26. */
    private fun dateIn(text: String): LocalDate? = DATE_SHAPES.firstNotNullOfOrNull { (re, fmt) -> re.find(text)?.let { runCatching { LocalDate.parse(it.value, fmt) }.getOrNull() } }

    private fun f0(v: Double) = String.format(Locale.US, "%.0f", v)
    private fun f1(v: Double) = String.format(Locale.US, "%.1f", v)
    private fun f2(v: Double) = String.format(Locale.US, "%.2f", v)
    private fun r1(v: Double) = Math.round(v * 10) / 10.0
    private fun r2(v: Double) = Math.round(v * 100) / 100.0

    /** Contracts in Indian units: 82,750 → "82.8K", 3,036,434 → "30.4 L". */
    private fun compact(v: Double): String { val a = abs(v); return when { a >= 1e7 -> f2(a / 1e7) + " Cr"; a >= 1e5 -> f1(a / 1e5) + " L"; a >= 1e3 -> f1(a / 1e3) + "K"; else -> f0(a) } }
    private fun signed(v: Long) = (if (v > 0) "+" else if (v < 0) "−" else "") + compact(v.toDouble())

    /** NSE's participant types as people say them. (Not the bare "FII": a chart label in capitals opens that ticker.) */
    private fun desk(type: String) = when (type.uppercase()) { "FII" -> "FIIs"; "DII" -> "DIIs"; "PRO" -> "Prop"; "CLIENT" -> "Clients"; else -> type }
    private val DESK_ORDER = listOf("FII", "DII", "PRO", "CLIENT")
    private fun List<ExchangeFeeds.ParticipantRow>.ordered() = sortedBy { r -> DESK_ORDER.indexOf(r.type.uppercase()).let { if (it < 0) DESK_ORDER.size else it } }
    private fun ExchangeFeeds.ParticipantRow.idxFut() = futIdxLong + futIdxShort

    private fun niceClient(s: String): String = Flows.clip(s.trim(), 38).lowercase().split(' ').joinToString(" ") { w ->
        when (w) {
            "llc", "llp", "ltd", "ltd.", "inc", "vcc", "amc", "fii", "dii", "fpi" -> w.uppercase()
            "of", "and", "for", "the" -> w
            else -> w.replaceFirstChar { it.uppercase() }
        }
    }

    /** The participant open-interest file of the latest session and of up to [sessions] − 1 sessions before it, oldest first. */
    private suspend fun oiHistory(f: Fetch, latest: LocalDate, rows: List<ExchangeFeeds.ParticipantRow>, sessions: Int = 10) = coroutineScope {
        val earlier = (1L..14L).map { latest.minusDays(it) }.filter { it.dayOfWeek.value <= 5 }
            .map { d -> async { d to ExchangeFeeds.parseParticipantCsv(runCatching { f.get(ExchangeFeeds.participantOiUrl(d)) }.getOrDefault("")) } }
            .map { it.await() }.filter { it.second.size >= 3 }.take(sessions - 1)
        (earlier + (latest to rows)).sortedBy { it.first }
    }

    val ALL: List<Feature> = listOf(
        // 1. /partoi — FII / DII / Pro / Client Exact F&O Open Interest Positioning
        object : Feature {
            override val id = "partoi"; override val usage = "/partoi"; override val group = Group.DERIVATIVES
            override val help = "FII, DII, Pro & Retail F&O open interest positioning (index futures long-short ratio & options)"
            override val method = "NSE Clearing's end-of-day participant-wise open interest file, in contracts. Long share = long ÷ (long + short) index futures; the trend reads the same file for up to ten sessions."
            override val triggers = listOf(Regex("""(?i)\b(participant oi|fii (?:futures|f&o|long short)|fii index futures)\b"""))
            override val visuals = listOf(
                Visual("flowbars", "Index futures: long vs short by desk", ArtifactCatalog.Family.FLOWS,
                    whenToUse = "See which desks — FIIs, DIIs, prop, clients — sit net long or net short index futures tonight", decision = "Who is positioned against whom in index futures",
                    keywords = listOf("participant oi", "fii long short", "index futures", "open interest", "positioning")),
                Visual("multiline", "Long share of index futures over ten sessions", ArtifactCatalog.Family.FLOWS,
                    whenToUse = "Check whether FIIs have been covering index shorts or adding to them over the last two weeks", decision = "Is FII index positioning turning",
                    keywords = listOf("fii long short ratio", "fii trend", "short covering", "participant oi")),
                Visual("block:table", "Net futures position by desk", ArtifactCatalog.Family.FLOWS,
                    whenToUse = "Read each desk's net contracts in index futures and stock futures side by side", decision = "Which desk is carrying the net short", keywords = listOf("fii net position", "stock futures", "participant table")),
            )
            override suspend fun run(arg: String, f: Fetch): String {
                val (day, raw) = ExchangeFeeds.latestParticipantOi(f)
                    ?: return Card.error("Could not load NSE's participant F&O open interest report right now.")
                val rows = raw.ordered()
                val fii = rows.firstOrNull { it.type.equals("FII", true) && it.idxFut() > 0 }
                    ?: return Card.error("NSE's participant file for ${day.format(DAY_FMT)} shows no FII index-futures position.")
                val client = rows.firstOrNull { it.type.equals("Client", true) && it.idxFut() > 0 }
                val fiiLong = fii.futIdxLongPct
                val stance = when {
                    fiiLong >= 60.0 -> "FIIs heavily long index futures"
                    fiiLong <= 35.0 -> "FIIs heavily short index futures"
                    else -> "Balanced FII index positioning"
                }
                val history = oiHistory(f, day, raw)
                fun longShare(type: String) = history.map { (_, rs) -> rs.firstOrNull { it.type.equals(type, true) && it.idxFut() > 0 }?.let { r1(it.futIdxLongPct) } }
                val first = history.first().takeIf { history.size >= 3 }
                val was = first?.let { (d, rs) -> rs.firstOrNull { it.type.equals("FII", true) && it.idxFut() > 0 }?.let { d to it.futIdxLongPct } }
                val c = Card("F&O Participant OI · ${day.format(DAY_FMT)}", if (fiiLong >= 50) "green" else "red")
                    .headline(
                        "FII ${f1(fiiLong)}% Long Index Fut",
                        "$stance · Net ${signed(fii.futIdxNet)} contracts" + (was?.let { " · was ${f1(it.second)}% on ${it.first.format(SHORT_DAY)}" } ?: ""),
                        if (fiiLong >= 50) "up" else "down",
                    )
                    .verdict(
                        title = "FII index-futures stance",
                        badge = if (fiiLong >= 55) "FII net long" else if (fiiLong <= 40) "FII net short" else "Balanced",
                        tone = if (fiiLong >= 55) "up" else if (fiiLong <= 40) "down" else "warn",
                        summary = "$stance (${f1(fiiLong)}% long)" + (client?.let { " vs clients ${f1(it.futIdxLongPct)}% long" } ?: "") + ".",
                        items = rows.filter { it.idxFut() > 0 }.map { r ->
                            Card.VerdictItem(desk(r.type), "${f0(r.futIdxLongPct)}% long (${signed(r.futIdxNet)})", if (r.futIdxNet >= 0) "up" else "down")
                        }
                    )
                    .viz("flowbars", 190, mapOf(
                        "left" to "Short", "right" to "Long", "unit" to "contracts", "yLabel" to "Desk", "xLabel" to "Open index futures (contracts)", "netLabel" to "Net long",
                        "rows" to rows.filter { it.idxFut() > 0 }.map { r -> mapOf("label" to desk(r.type), "left" to r.futIdxShort, "right" to r.futIdxLong, "note" to "${f1(r.futIdxLongPct)}% of this desk's contracts are long") },
                    ), "Open index-futures contracts by participant at the close of ${day.format(DAY_FMT)}: shorts to the left, longs to the right, net beside each row.")
                if (first != null) c.viz("multiline", 220, mapOf(
                    "t" to history.map { it.first.toString() },
                    "series" to listOf("FII" to "blue", "Client" to "saffron", "DII" to "green", "Pro" to "pink")
                        .map { (type, color) -> mapOf("name" to desk(type), "color" to color, "v" to longShare(type)) }.filter { s -> (s["v"] as List<*>).count { it != null } >= 2 },
                    "base" to 50, "yLabel" to "Long share of index futures (%)", "xLabel" to "Session",
                ), "Each desk's long share of its own index-futures contracts over the last ${history.size} sessions. Above the dashed 50% line = more longs than shorts.")
                c.table("Net position by desk (contracts)", listOf("Desk", "Index fut", "Stock fut", "Idx long"), rows.map { r ->
                    Card.TableRow(
                        cells = listOf(desk(r.type), signed(r.futIdxNet), signed(r.futStkNet), if (r.idxFut() > 0) "${f0(r.futIdxLongPct)}%" else "–"),
                        tones = listOf("", N.tone(r.futIdxNet.toDouble()), N.tone(r.futStkNet.toDouble()), if (r.idxFut() > 0) N.tone(r.futIdxNet.toDouble()) else ""),
                        highlight = r.type.equals("FII", true),
                    )
                })
                return c.note("Official EOD participant open interest from NSE Clearing Corporation.")
                    .sources("NSE Archives")
                    .pills("/partvol", "/foban", "/fiidii", "/pcr NIFTY")
                    .json("NSE F&O Participant OI on ${day.format(DAY_FMT)}: FIIs hold ${f1(fiiLong)}% long share in index futures (${Flows.count(fii.futIdxLong.toDouble())} long vs ${Flows.count(fii.futIdxShort.toDouble())} short)" +
                        (client?.let { ", while Clients hold ${f1(it.futIdxLongPct)}% long" } ?: "") + ". $stance." +
                        (was?.let { " FII long share was ${f1(it.second)}% on ${it.first.format(DAY_FMT)}." } ?: ""))
            }
        },

        // 2. /partvol — FII / DII / Pro / Client Daily F&O Trading Volume
        object : Feature {
            override val id = "partvol"; override val usage = "/partvol"; override val group = Group.DERIVATIVES
            override val help = "Daily F&O derivatives trading volume share across FII, DII, Prop desks & Retail"
            override val method = "NSE Clearing's participant-wise trading volume file for the latest session, in contracts. A desk's share counts both its buying and its selling against all buying and selling in that segment."
            override val visuals = listOf(
                Visual("groupbars", "Who traded each F&O segment today", ArtifactCatalog.Family.FLOWS,
                    whenToUse = "See how much of index and stock futures and options volume came from prop desks, clients, FIIs and DIIs", decision = "Which desk is driving each F&O segment",
                    keywords = listOf("participant volume", "f&o volume", "prop desks", "retail options", "fii volume")),
                Visual("flowbars", "Index futures bought vs sold today, by desk", ArtifactCatalog.Family.FLOWS,
                    whenToUse = "Check which desks were net buyers or net sellers of index futures during the session", decision = "Who added index longs or shorts today",
                    keywords = listOf("index futures", "net buying", "fii futures", "participant volume")),
                Visual("block:table", "Volume share and net futures flow by desk", ArtifactCatalog.Family.FLOWS,
                    whenToUse = "Read each desk's share of all F&O trades with its net futures buying for the day", decision = "Which desk's flow deserves a closer look", keywords = listOf("volume share", "participant table", "net futures")),
            )
            override suspend fun run(arg: String, f: Fetch): String {
                val (day, raw) = ExchangeFeeds.latestParticipantVol(f)
                    ?: return Card.error("Could not load NSE's participant F&O volume report right now.")
                fun both(r: ExchangeFeeds.ParticipantRow) = r.totalLong + r.totalShort
                val allSides = raw.sumOf { both(it) }
                if (allSides <= 0L) return Card.error("NSE's participant volume file for ${day.format(DAY_FMT)} lists no traded contracts.")
                val rows = raw.sortedByDescending { both(it) }
                val contracts = rows.sumOf { it.totalLong }
                fun share(r: ExchangeFeeds.ParticipantRow) = both(r) * 100.0 / allSides
                val segments: List<Pair<String, (ExchangeFeeds.ParticipantRow) -> Long>> = listOf(
                    "Index fut" to { r -> r.futIdxLong + r.futIdxShort },
                    "Stock fut" to { r -> r.futStkLong + r.futStkShort },
                    "Index opt" to { r -> r.optIdxCallLong + r.optIdxPutLong + r.optIdxCallShort + r.optIdxPutShort },
                    "Stock opt" to { r -> both(r) - (r.futIdxLong + r.futIdxShort) - (r.futStkLong + r.futStkShort) - (r.optIdxCallLong + r.optIdxPutLong + r.optIdxCallShort + r.optIdxPutShort) },
                )
                val mix = segments.mapNotNull { (label, of) ->
                    val total = rows.sumOf(of)
                    if (total <= 0L) null else mapOf("label" to label, "values" to rows.map { r1(of(it) * 100.0 / total) })
                }
                val lead = rows.first()
                val c = Card("F&O Participant Volume · ${day.format(DAY_FMT)}", "blue")
                    .headline("${Flows.count(contracts.toDouble())} contracts", rows.joinToString(" · ") { "${desk(it.type)} ${f1(share(it))}%" } + " of all buying and selling")
                if (mix.isNotEmpty()) c.viz("groupbars", 220, mapOf("unit" to "% of contracts", "xLabel" to "F&O segment", "series" to rows.map { desk(it.type) }, "items" to mix),
                    "Each desk's share of the contracts traded in a segment on ${day.format(DAY_FMT)} (its buys plus its sells, out of all buys plus sells).")
                val futures = rows.filter { it.idxFut() > 0 }.ordered()
                if (futures.isNotEmpty()) c.viz("flowbars", 190, mapOf(
                    "left" to "Sold", "right" to "Bought", "unit" to "contracts", "yLabel" to "Desk", "xLabel" to "Index futures traded (contracts)", "netLabel" to "Net bought",
                    "rows" to futures.map { r -> mapOf("label" to desk(r.type), "left" to r.futIdxShort, "right" to r.futIdxLong) },
                ), "Index-futures contracts each desk sold (left) and bought (right) during the session; the net is bought minus sold.")
                c.table("Share of F&O trades and net futures flow", listOf("Desk", "Share", "Idx fut net", "Stk fut net"), rows.map { r ->
                    Card.TableRow(
                        cells = listOf(desk(r.type), "${f1(share(r))}%", signed(r.futIdxNet), signed(r.futStkNet)),
                        tones = listOf("", "blue", N.tone(r.futIdxNet.toDouble()), N.tone(r.futStkNet.toDouble())),
                        highlight = r === lead,
                    )
                })
                return c.sources("NSE Archives").pills("/partoi", "/foban", "/oispurts")
                    .json("NSE F&O daily volume on ${day.format(DAY_FMT)} totalled ${Flows.count(contracts.toDouble())} contracts. Share of all buying and selling: " + rows.joinToString(", ") { "${desk(it.type)} ${f1(share(it))}%" } + ".")
            }
        },

        // 3. /foban — Live NSE F&O Security Ban List (MWPL > 95%)
        object : Feature {
            override val id = "foban"; override val usage = "/foban"; override val group = Group.DERIVATIVES
            override val help = "Live NSE F&O security ban list (stocks crossing 95% Market-Wide Position Limit)"
            override val method = "NSE's fo_secban.csv for the next session. Each banned stock's day move and annualised volatility come from NSE Clearing's CMVOLT file for the latest session; the dashed line is the median volatility of every stock in that file."
            override val triggers = listOf(Regex("""(?i)\b(f&o ban|fo ban|ban list|mwpl ban|securities in ban)\b"""))
            override val visuals = listOf(
                Visual("quadrant", "Banned stocks: volatility vs day move", ArtifactCatalog.Family.SURVEILLANCE,
                    whenToUse = "See how hot each stock in the F&O ban is — its volatility against the market and its move today", decision = "Which banned stock is under the most pressure",
                    keywords = listOf("f&o ban", "ban list", "mwpl", "securities in ban")),
                Visual("block:table", "Stocks in the F&O ban with move and volatility", ArtifactCatalog.Family.SURVEILLANCE,
                    whenToUse = "Read the full ban list with each stock's close, day move and NSE volatility", decision = "Is a stock I trade in the ban period", keywords = listOf("ban list table", "banned stocks", "f&o ban")),
            )
            override suspend fun run(arg: String, f: Fetch): String {
                val raw = runCatching { f.get(ExchangeFeeds.FO_BAN_CSV_URL) }.getOrDefault("")
                val (tradeDate, syms) = ExchangeFeeds.parseFoBanCsv(raw)
                val mine = f.holdings.map { it.name.uppercase() }.toSet()
                val titleDate = tradeDate.ifBlank { f.today.format(DAY_FMT) }
                if (syms.isEmpty()) {
                    if (raw.isBlank()) return Card.error("Could not load NSE's F&O ban list right now.")
                    return Card("NSE F&O Ban List · $titleDate", "green")
                        .headline("No stocks in F&O ban", "All F&O underlyings are currently below the 95% MWPL threshold.", "up")
                        .sources("NSE Archives").pills("/partoi", "/oispurts", "/optionchain NIFTY")
                        .json("No securities are in the NSE F&O ban period for $titleDate.")
                }
                val volt = ExchangeFeeds.latestCmVolt(f)
                val bySymbol = volt?.second?.filter { it.prevClose > 0 }?.associateBy { it.symbol }.orEmpty()
                val known = syms.mapNotNull { bySymbol[it] }
                val median = ScreenMap.median(volt?.second.orEmpty().map { it.annualVolPct })
                val c = Card("NSE F&O Ban List · $titleDate", "saffron")
                    .headline("${syms.size} stocks in F&O ban", "Fresh F&O positions restricted until OI drops below 80% of MWPL.", "warn")
                    .verdict("MWPL Ban Radar", "${syms.size} banned", "warn", "Cash trading stays normal; only closing/reducing F&O trades permitted.")
                if (known.isNotEmpty() && median != null) c.viz("quadrant", 230, mapOf(
                    "xLabel" to "Annualised volatility (%)", "yLabel" to "Day move (%)", "xUnit" to "%", "yUnit" to "%", "xMid" to r1(median), "yMid" to 0,
                    "quads" to listOf("CALMER · UP", "WILDER · UP", "CALMER · DOWN", "WILDER · DOWN"),
                    "points" to known.map { v -> mapOf("label" to v.symbol, "x" to r1(v.annualVolPct), "y" to r2(v.changePct), "color" to if (v.changePct >= 0) "green" else "red", "note" to "Close ₹${N.num(v.close)}") },
                ), "Stocks in the ban on ${volt!!.first.format(DAY_FMT)}: right of the dashed line = more volatile than the median NSE stock (${f1(median)}%); above zero = closed up.")
                c.table("Banned underlyings (tap to inspect)", listOf("Stock", "Close", "Day", "Ann. vol"), syms.map { s ->
                    val v = bySymbol[s]
                    Card.TableRow(
                        cells = listOf(s, v?.let { "₹${N.num(it.close)}" } ?: "–", v?.let { N.pct(it.changePct, 2) } ?: "–", v?.let { "${f1(it.annualVolPct)}%" } ?: "–"),
                        tones = listOf(if (s in mine) "warn" else "", "", v?.let { N.tone(it.changePct) }.orEmpty(), ""),
                        action = "/why $s", highlight = s in mine,
                    )
                })
                return c.note("Published daily by NSE ahead of the next trading session. Tap any stock to inspect its recent move & delivery.")
                    .sources("NSE Archives", "NSE Clearing").pills("/partoi", "/oispurts", "/delivery")
                    .json("${syms.size} securities are in NSE F&O ban for $titleDate: ${syms.joinToString(", ")}." +
                        (known.maxByOrNull { it.annualVolPct }?.let { " Most volatile of them: ${it.symbol} at ${f1(it.annualVolPct)}% annualised (${N.pct(it.changePct, 2)} on the day)." } ?: ""))
            }
        },

        // 4. /cmvolt — NSE Clearing Corporation Official EWMA Volatility
        object : Feature {
            override val id = "cmvolt"; override val usage = "/cmvolt INFY"; override val group = Group.STOCK
            override val help = "NSE Clearing Corp official EWMA daily & annualized volatility for a stock or full market"
            override val method = "NSE Clearing's daily CMVOLT file: its EWMA daily volatility and the annualised figure (daily × √365) for every security in the cash segment. Percentile and median are taken over the whole file."
            override val visuals = listOf(
                Visual("screenmap", "One stock's volatility against every NSE stock", ArtifactCatalog.Family.QUANT_RISK,
                    whenToUse = "Place a stock's official NSE volatility among every security the clearing corporation measures", decision = "Is this stock calmer or wilder than the market",
                    arg = "INFY", keywords = listOf("volatility", "ewma", "cmvolt", "annualised volatility", "risk")),
                Visual("screenmap", "How volatile NSE stocks are today", ArtifactCatalog.Family.QUANT_RISK,
                    whenToUse = "See the spread of official annualised volatility across the whole cash market and where the median sits", decision = "What counts as calm or wild right now",
                    keywords = listOf("market volatility", "cmvolt", "volatility distribution")),
                Visual("block:table", "Calmest and wildest stocks by NSE volatility", ArtifactCatalog.Family.QUANT_RISK,
                    whenToUse = "Read the steadiest and the most volatile stocks priced ₹100 or more in the clearing file", decision = "Which names sit at the volatility extremes", keywords = listOf("least volatile", "most volatile", "volatility table")),
            )
            override suspend fun run(arg: String, f: Fetch): String {
                val (day, rows) = ExchangeFeeds.latestCmVolt(f)
                    ?: return Card.error("Could not load NSE Clearing Corp's daily volatility file (CMVOLT) right now.")
                val vols = rows.map { it.annualVolPct }
                val median = ScreenMap.median(vols)
                val bins = ScreenMap.bins(vols)
                val q = arg.trim().removePrefix("@")
                if (q.isNotBlank()) {
                    val sym = f.resolve(q) ?: q.uppercase()
                    val r = rows.firstOrNull { it.symbol.equals(sym, true) }
                        ?: return Card.error("No NSE CMVOLT volatility record for $sym on ${day.format(DAY_FMT)}.")
                    val pctRank = rows.count { it.annualVolPct <= r.annualVolPct } * 100.0 / rows.size
                    val regime = when {
                        r.annualVolPct >= 55.0 -> "High volatility regime"
                        r.annualVolPct <= 25.0 -> "Low, steady volatility regime"
                        else -> "Moderate equity volatility"
                    }
                    val c = Card("${r.symbol} · NSE Clearing Volatility", "blue")
                        .headline("${f1(r.annualVolPct)}% ann. vol", "Daily EWMA move ±${f2(r.dailyVolPct)}% · $regime")
                    if (bins.isNotEmpty()) c.viz("screenmap", 210, mapOf(
                        "xLabel" to "Annualised volatility (%)", "yLabel" to "Stocks", "unit" to "%", "restLabel" to "NSE securities", "bins" to bins,
                        "markers" to listOfNotNull(ScreenMap.marker(r.annualVolPct, "${r.symbol} ${f1(r.annualVolPct)}%", "saffron"), median?.let { ScreenMap.marker(it, "Median ${f1(it)}%") }),
                    ), "All ${rows.size} securities in NSE Clearing's file for ${day.format(DAY_FMT)}, counted by annualised volatility. ${r.symbol} is at or above ${f0(pctRank)}% of them.")
                    return c.stats(
                            "Annualized volatility" to "${f1(r.annualVolPct)}%",
                            "Daily EWMA 1σ move" to "±${f2(r.dailyVolPct)}%",
                            "Expected 1-day range" to "₹${N.num(r.close * (1 - r.dailyVolPct / 100))} – ₹${N.num(r.close * (1 + r.dailyVolPct / 100))}",
                            "NSE vol percentile" to "${f0(pctRank)}th pct of ${rows.size} stocks",
                        )
                        .sources("NSE Clearing").pills("/var ${r.symbol}", "/atr ${r.symbol}", "/delivery ${r.symbol}", "/cmvolt")
                        .json("${r.symbol} carries ${f1(r.annualVolPct)}% official NSE annualized EWMA volatility (±${f2(r.dailyVolPct)}% daily 1σ, ${f0(pctRank)}th percentile across ${rows.size} stocks" +
                            (median?.let { "; the median is ${f1(it)}%" } ?: "") + "). $regime.")
                }
                val priced = rows.filter { it.close >= 100.0 }
                val calm = priced.sortedBy { it.annualVolPct }.take(6)
                val wild = priced.sortedByDescending { it.annualVolPct }.take(6)
                val c = Card("NSE Equity Volatility · ${day.format(DAY_FMT)}", "blue")
                    .headline(median?.let { "Median ${f1(it)}% ann. vol" } ?: "${rows.size} securities measured", "${rows.size} securities · official EWMA volatility published by NSE Clearing Corporation")
                if (bins.isNotEmpty()) c.viz("screenmap", 210, mapOf(
                    "xLabel" to "Annualised volatility (%)", "yLabel" to "Stocks", "unit" to "%", "restLabel" to "NSE securities", "bins" to bins,
                    "markers" to listOfNotNull(median?.let { ScreenMap.marker(it, "Median ${f1(it)}%") }),
                ), "All ${rows.size} securities in NSE Clearing's file for ${day.format(DAY_FMT)}, counted by annualised volatility. Half of them sit left of the median line.")
                c.table("Calmest and wildest (close ₹100 or more)", listOf("Stock", "Close", "Daily 1σ", "Ann. vol"), (calm + wild.reversed()).map { r ->
                    val steady = r in calm
                    Card.TableRow(
                        cells = listOf(r.symbol, "₹${N.num(r.close)}", "±${f2(r.dailyVolPct)}%", "${f1(r.annualVolPct)}%"),
                        tones = listOf("", "", "", if (steady) "blue" else "warn"),
                        action = "/cmvolt ${r.symbol}",
                    )
                })
                return c.sources("NSE Clearing").pills("/lowvol", "/highbeta", "/vix")
                    .json("NSE Clearing Corp measured official EWMA volatility across ${rows.size} securities on ${day.format(DAY_FMT)}" + (median?.let { "; the median is ${f1(it)}% annualised" } ?: "") +
                        ". Calmest securities priced ₹100 or more: ${calm.take(3).joinToString(", ") { "${it.symbol} (${f1(it.annualVolPct)}%)" }}; wildest: ${wild.take(3).joinToString(", ") { "${it.symbol} (${f0(it.annualVolPct)}%)" }}.")
            }
        },

        // 5. /wk52 — NSE Official Adjusted 52-Week High/Low Scanner
        object : Feature {
            override val id = "wk52"; override val usage = "/wk52 INFY"; override val group = Group.MARKET
            override val help = "NSE corporate-action-adjusted 52-week high & low with exact dates"
            override val method = "NSE's CM_52_wk_High_low file (adjusted for bonuses, splits and rights) for the latest session. For one stock the close comes from NSE Clearing's CMVOLT file of the same day; the market view counts EQ stocks by the month their current 52-week high and low were set."
            override val visuals = listOf(
                Visual("gauge", "Where the close sits in the 52-week range", ArtifactCatalog.Family.TECHNICAL,
                    whenToUse = "See how far a stock's close is from its adjusted 52-week low and high, with the dates of both", decision = "Is the stock near the top or bottom of its year",
                    arg = "INFY", keywords = listOf("52 week high", "52 week low", "52w range", "yearly range")),
                Visual("flowbars", "When today's 52-week highs and lows were set", ArtifactCatalog.Family.BREADTH,
                    whenToUse = "See by month when NSE stocks set the 52-week highs and lows they hold today", decision = "Are yearly highs fresh or fading across the market",
                    keywords = listOf("new highs", "new lows", "52 week", "breadth", "market breadth")),
                Visual("block:table", "Stocks at a fresh 52-week high or low", ArtifactCatalog.Family.BREADTH,
                    whenToUse = "Read which stocks set a new adjusted 52-week high or low in the latest session", decision = "Which fresh extremes to look into", keywords = listOf("fresh highs", "fresh lows", "52 week list")),
            )
            override suspend fun run(arg: String, f: Fetch): String {
                val (day, rows) = ExchangeFeeds.latestWk52(f)
                    ?: return Card.error("Could not load NSE's adjusted 52-week high/low dataset right now.")
                val q = arg.trim().removePrefix("@")
                if (q.isNotBlank()) {
                    val sym = f.resolve(q) ?: q.uppercase()
                    val r = rows.firstOrNull { it.symbol.equals(sym, true) }
                        ?: return Card.error("No adjusted 52-week record for $sym on ${day.format(DAY_FMT)}.")
                    val rangePct = if (r.low52 > 0) (r.high52 / r.low52 - 1.0) * 100.0 else null
                    val quote = ExchangeFeeds.latestCmVolt(f)?.takeIf { it.first == day }?.second?.firstOrNull { it.symbol == r.symbol }
                        ?.takeIf { it.close >= r.low52 * 0.999 && it.close <= r.high52 * 1.001 }
                    val close = quote?.close
                    val fromHigh = close?.let { (it / r.high52 - 1.0) * 100.0 }
                    val fromLow = close?.takeIf { r.low52 > 0 }?.let { (it / r.low52 - 1.0) * 100.0 }
                    fun onDay(s: String) = dateIn(s)?.format(SHORT_DAY) ?: s
                    val c = Card("${r.symbol} · Official 52-Week Range", "blue")
                        .headline("₹${N.num(r.low52)} — ₹${N.num(r.high52)}",
                            (if (close != null && fromHigh != null) "Close ₹${N.num(close)} is ${N.pct(fromHigh)} from the high" else "Corporate-action-adjusted range") + (rangePct?.let { " · low to high +${f0(it)}%" } ?: ""))
                    if (close != null && r.high52 > r.low52) c.viz("gauge", 150, mapOf(
                        "title" to "${r.symbol} adjusted 52-week range", "axis" to "Price (₹)", "min" to r.low52, "max" to r.high52, "value" to close,
                        "minLabel" to "Low · ${onDay(r.lowDate)}", "maxLabel" to "High · ${onDay(r.highDate)}", "valueLabel" to "Close",
                        "marks" to listOfNotNull(quote?.prevClose?.takeIf { it > 0 }?.let { mapOf("label" to "Previous close", "value" to it) }),
                    ), "The close of ${day.format(DAY_FMT)} between the 52-week low and high in force for that session (adjusted for bonuses, splits and rights), with the previous close marked.")
                    return c.stats(
                            "52-Week High" to "₹${N.num(r.high52)}", "High Date" to r.highDate, "52-Week Low" to "₹${N.num(r.low52)}", "Low Date" to r.lowDate,
                            *listOfNotNull(fromHigh?.let { "From the high" to N.pct(it) }, fromLow?.let { "Above the low" to N.pct(it) }).toTypedArray(),
                        )
                        .sources("NSE Archives").pills("/fib ${r.symbol}", "/ta ${r.symbol}", "/delivery ${r.symbol}", "/wk52")
                        .json("${r.symbol} official adjusted 52-week range: high ₹${N.num(r.high52)} (${r.highDate}) to low ₹${N.num(r.low52)} (${r.lowDate})." +
                            (if (close != null && fromHigh != null && fromLow != null) " The close of ₹${N.num(close)} on ${day.format(DAY_FMT)} is ${N.pct(fromHigh)} from the high and ${N.pct(fromLow)} above the low." else ""))
                }
                // the file in force for a session carries extremes up to the session before it, so "fresh" means set on the latest date the file itself holds
                val highDates = rows.map { dateIn(it.highDate) }; val lowDates = rows.map { dateIn(it.lowDate) }
                val asOf = (highDates + lowDates).filterNotNull().maxOrNull()
                    ?: return Card.error("NSE's 52-week file for ${day.format(DAY_FMT)} carries no dated highs or lows.")
                val highs = rows.filterIndexed { i, _ -> highDates[i] == asOf }
                val lows = rows.filterIndexed { i, _ -> lowDates[i] == asOf }
                val months = (0L..12L).map { YearMonth.from(asOf).minusMonths(it) }
                val highIn = highDates.filterNotNull().groupingBy { YearMonth.from(it) }.eachCount()
                val lowIn = lowDates.filterNotNull().groupingBy { YearMonth.from(it) }.eachCount()
                val byMonth = months.map { m -> Triple(m, lowIn[m] ?: 0, highIn[m] ?: 0) }.filter { it.second + it.third > 0 }
                val recentHighs = months.take(3).sumOf { highIn[it] ?: 0 }; val recentLows = months.take(3).sumOf { lowIn[it] ?: 0 }
                val c = Card("NSE Adjusted 52-Week Extremes · ${asOf.format(DAY_FMT)}", "blue")
                    .headline("${highs.size} new 52W highs · ${lows.size} lows", "Set on ${asOf.format(SHORT_DAY)} · scanned ${rows.size} EQ stocks adjusted for splits & bonuses", N.tone((highs.size - lows.size).toDouble()))
                if (byMonth.isNotEmpty()) c.viz("flowbars", 58 + byMonth.size * 19, mapOf(
                    "left" to "52W lows set", "right" to "52W highs set", "unit" to "stocks", "yLabel" to "Month", "xLabel" to "52-week extremes set in the month", "netLabel" to "Highs − lows",
                    "rows" to byMonth.map { (m, lo, hi) -> mapOf("label" to m.atDay(1).format(MONTH_FMT) + if (m == YearMonth.from(asOf)) " so far" else "", "left" to lo, "right" to hi) },
                ), "For each month, how many of the ${rows.size} stocks hold a 52-week high (right) or low (left) set in that month. Highs bunched in recent months mean many stocks are near their peaks.")
                c.table("Fresh on ${asOf.format(SHORT_DAY)} · ${minOf(8, highs.size)} of ${highs.size} highs, ${minOf(6, lows.size)} of ${lows.size} lows", listOf("Stock", "New", "Level", "Other end"),
                    (highs.take(8).map { it to true } + lows.take(6).map { it to false }).map { (r, high) ->
                        Card.TableRow(
                            cells = listOf(r.symbol, if (high) "52W high" else "52W low", "₹${N.num(if (high) r.high52 else r.low52)}", if (high) "Low ₹${N.num(r.low52)}" else "High ₹${N.num(r.high52)}"),
                            tones = listOf("", if (high) "up" else "down", "", ""),
                            action = "/why ${r.symbol}",
                        )
                    })
                return c.sources("NSE Archives").pills("/newhighs", "/minervini", "/tape")
                    .json("NSE adjusted 52-week scan as of ${asOf.format(DAY_FMT)}: ${highs.size} fresh highs and ${lows.size} fresh lows across ${rows.size} equities. " +
                        "In the last three months $recentHighs stocks set the 52-week high they hold now and $recentLows set their low.")
            }
        },

        // 6–9. Direct Official NSE RSS Wires (Corporate Actions, Board Meetings, Circulars, Annual Reports)
        rssFeature("corpactions", "Live NSE corporate actions wire (dividends, splits, bonus & rights)", ExchangeFeeds.NSE_CORP_ACTIONS_RSS, "Corporate Action", "up",
            Wire("timeline", "Action", "Ex-date", "Each dot is one company going ex on that date, on the row of its action type. Tap a dot for the company and the terms.", ::corpAction),
            Visual("timeline", "Ex-dates ahead by type of corporate action", ArtifactCatalog.Family.ACTIONS,
                whenToUse = "See which dividends, splits, bonuses and rights go ex in the coming days, laid out by date", decision = "Which ex-dates fall before I plan to trade",
                keywords = listOf("ex date", "dividend", "split", "bonus", "corporate action", "record date"))),
        rssFeature("boardmeets", "Live NSE upcoming board meetings & quarterly earnings schedule", ExchangeFeeds.NSE_BOARD_RSS, "Board Meeting", "blue",
            Wire("timeline", "Agenda", "Meeting date", "Each dot is one board meeting on its date, on the row of what the board will take up. Tap a dot for the company.", ::boardMeeting),
            Visual("timeline", "Board meetings ahead by agenda", ArtifactCatalog.Family.CALENDAR,
                whenToUse = "See which companies have called board meetings and whether for results, dividends or fund raising", decision = "Which board outcomes to watch this week",
                keywords = listOf("board meeting", "results date", "fund raising", "dividend meeting"))),
        rssFeature("circulars", "Live NSE exchange surveillance, ASM/GSM & market circulars", ExchangeFeeds.NSE_CIRCULARS_RSS, "NSE Circular", "warn",
            Wire("netbars", "Department", "Circulars in the wire", "How many of the latest circulars each NSE department issued. Surveillance circulars carry the ASM, GSM and ESM lists.", ::circular),
            Visual("netbars", "NSE circulars by issuing department", ArtifactCatalog.Family.SURVEILLANCE,
                whenToUse = "See what NSE's latest circulars are about — listing, surveillance, clearing, F&O or mutual funds", decision = "Which circulars are worth opening",
                keywords = listOf("nse circular", "surveillance", "asm", "gsm", "listing circular"))),
        rssFeature("annualreports", "Latest company annual reports filed with NSE", ExchangeFeeds.NSE_ANNUAL_REPORTS_RSS, "Annual Report", "violet",
            Wire("timeline", "Report year", "Filed on", "Each dot is one annual report on the day it reached NSE, on the row of the financial year it covers. A report for an older year is a late or back-filed one.", ::annualReport),
            Visual("timeline", "Annual reports filed, by the year they cover", ArtifactCatalog.Family.COMPANY,
                whenToUse = "See which companies just filed an annual report and whether it is for the latest year or an old one", decision = "Is this a fresh report or a late filing",
                keywords = listOf("annual report", "late filing", "financial year"))),

        // 10–12. Institutional Delivery Conviction & Speculative Churn Scanners
        deliveryScreen("delivleaders", "Top liquid NSE stocks with ≥65% delivery on positive closes", "Delivery-Backed Gainers", "up", "Which up-day moves had real delivery behind them", 65.0, "Rule: 65% or more") { it.turnoverCr >= 50.0 && it.deliveryPct >= 65.0 && it.changePct >= 0.0 },
        deliveryScreen("delivdist", "Top liquid NSE stocks with ≥65% delivery on down closes", "Delivery-Backed Decliners", "down", "Which falls were sold out of demat, not just traded", 65.0, "Rule: 65% or more") { it.turnoverCr >= 50.0 && it.deliveryPct >= 65.0 && it.changePct < 0.0 },
        deliveryScreen("intradaychurn", "Liquid NSE stocks dominated by intraday trading (<25% delivery)", "Intraday Churn", "warn", "Which heavy movers were mostly intraday churn", 28.0, "Rule: 28% or less", sortAsc = true) { it.turnoverCr >= 100.0 && it.deliveryPct <= 28.0 },

        // 13–14. Dedicated Block & Bulk Institutional Deal Tapes
        dealsTape("blocktape", "Live institutional NSE block deals ranked by deal value", ExchangeFeeds.BLOCK_CSV_URL, "Block"),
        dealsTape("bulktape", "Live NSE bulk deals (>0.5% equity) ranked by deal value", ExchangeFeeds.BULK_CSV_URL, "Bulk"),

        // 15. /indexlist — Official Nifty Index Constituent Explorer
        object : Feature {
            override val id = "indexlist"; override val usage = "/indexlist midcap150"; override val group = Group.MARKET
            override val help = "Official Nifty 50, Midcap 150, Smallcap 250 & Dividend 50 constituent lists"
            override val method = "The official constituent CSV published by NSE Indices (company, industry, symbol). Shares are by number of companies — the file carries no index weights."
            override val visuals = listOf(
                Visual("donut", "Index members by industry", ArtifactCatalog.Family.INDICES,
                    whenToUse = "See how many companies of an NSE index come from each industry, from the official list", decision = "How concentrated the index is by industry",
                    arg = "nifty50", keywords = listOf("constituents", "index members", "nifty 50 stocks", "industry mix")),
                Visual("block:table", "Index constituents grouped by industry", ArtifactCatalog.Family.INDICES,
                    whenToUse = "Read the official members of an index industry by industry", decision = "Which members to look up in an industry", arg = "nifty50", keywords = listOf("index stocks list", "constituents table", "members by industry")),
            )
            override suspend fun run(arg: String, f: Fetch): String {
                val (slug, title) = when (arg.trim().lowercase().replace(" ", "")) {
                    "midcap", "midcap150", "mid150" -> "niftymidcap150" to "Nifty Midcap 150"
                    "smallcap", "smallcap250", "small250" -> "niftysmallcap250" to "Nifty Smallcap 250"
                    "div", "dividend", "div50", "divopp50" -> "niftydivopp50" to "Nifty Dividend Opportunities 50"
                    else -> "nifty50" to "Nifty 50"
                }
                val members = ExchangeFeeds.parseIndexConstituents(runCatching { f.get(ExchangeFeeds.niftyIndexUrl(slug)) }.getOrDefault(""))
                if (members.isEmpty()) return Card.error("Could not load official $title constituent list from Nifty Indices.")
                val byIndustry = members.groupBy { it.industry }.entries.sortedByDescending { it.value.size }
                val top = byIndustry.first()
                val slices = byIndustry.take(5).map { mapOf("label" to it.key, "value" to it.value.size) } +
                    listOfNotNull(byIndustry.drop(5).sumOf { it.value.size }.takeIf { it > 0 }?.let { mapOf("label" to "${byIndustry.size - 5} others", "value" to it, "color" to "muted") })
                return Card("$title · Official Constituents", "blue")
                    .headline("${members.size} listed companies", "${byIndustry.size} industries · largest: ${top.key} (${top.value.size} stocks, ${f0(top.value.size * 100.0 / members.size)}% of the names)")
                    .viz("donut", 200, mapOf("centre" to "${members.size}", "centreLabel" to "stocks", "nameLabel" to "Industry", "valueLabel" to "Stocks", "unit" to "", "items" to slices),
                        "Share of $title members in each industry, by number of companies (the official list carries no weights).")
                    .table("Members by industry (tap for the first stock)", listOf("Industry", "Stocks", "Members"), byIndustry.take(12).map { (industry, list) ->
                        Card.TableRow(
                            cells = listOf(Flows.clip(industry, 26), "${list.size}", list.take(4).joinToString(", ") { it.symbol } + if (list.size > 4) " +${list.size - 4}" else ""),
                            tones = listOf("", "blue", ""),
                            action = "/quote ${list.first().symbol}",
                        )
                    })
                    .sources("Nifty Indices").pills("/largecapmom", "/midcapmom", "/smallcapmom", "/divleaders")
                    .json("Official $title index contains ${members.size} companies in ${byIndustry.size} industries, led by ${byIndustry.take(3).joinToString(", ") { "${it.key} (${it.value.size})" }}.")
            }
        },
    )

    // ---- the RSS wires: each item is read into a name, a row ("lane") for the chart, a date and a detail line ----

    private class WireRow(val name: String, val lane: String, val date: LocalDate?, val detail: String, val item: ExchangeFeeds.ExchangeItem)
    private class Wire(val chart: String, val laneLabel: String, val valueLabel: String, val caption: String, val read: (ExchangeFeeds.ExchangeItem) -> WireRow)

    private fun sentence(s: String) = s.trim().lowercase().replaceFirstChar { it.uppercase() }.replace(Regex("""\brs\b\.?"""), "₹").replace("₹ ", "₹")

    private fun corpAction(it: ExchangeFeeds.ExchangeItem): WireRow {
        val purpose = Regex("""PURPOSE:\s*([^|]+)""").find(it.description)?.groupValues?.get(1)?.trim().orEmpty()
        val p = purpose.uppercase()
        val lane = when {
            "DIVIDEND" in p -> "Dividend"
            "SPLIT" in p || "SUB-DIVISION" in p -> "Split"
            "BONUS" in p -> "Bonus"
            "RIGHTS" in p -> "Rights"
            "BUY BACK" in p || "BUYBACK" in p -> "Buyback"
            "DEMERGER" in p || "AMALGAMATION" in p || "ARRANGEMENT" in p -> "Restructuring"
            "INTEREST" in p || "REDEMPTION" in p -> "Debt payout"
            else -> "Other"
        }
        return WireRow(it.title.substringBefore(" - Ex-Date").trim(), lane, dateIn(it.title.substringAfter("Ex-Date", "")), sentence(purpose), it)
    }

    private fun boardMeeting(it: ExchangeFeeds.ExchangeItem): WireRow {
        val stated = it.description.substringBefore("|Meeting Date").trim()
        val agenda = (Regex("""(?i)\bto consider(?: and approve)?\s+(.+)""").find(stated)?.groupValues?.get(1) ?: stated).trim().trimEnd('.')
        val a = agenda.lowercase()
        val lane = when {
            "result" in a -> "Results"
            "dividend" in a -> "Dividend"
            "buyback" in a || "buy back" in a || "buy-back" in a -> "Buyback"
            "bonus" in a || "split" in a || "sub-division" in a -> "Bonus / split"
            "fund rais" in a || "raising of fund" in a || "issue of" in a || "esop" in a || "allot" in a -> "Fund raising"
            else -> "Other business"
        }
        return WireRow(it.title, lane, dateIn(it.description.substringAfter("Meeting Date", "")), agenda, it)
    }

    /** NSE files each circular under its department's code (CML77936.pdf); these are the names NSE gives those departments. */
    private val DEPARTMENTS = mapOf(
        "CML" to "Listing", "SURV" to "Surveillance", "NMF" to "Mutual funds", "CMPT" to "Clearing", "FAOP" to "F&O", "CMTR" to "Equity trading",
        "IPO" to "IPO", "SLBS" to "Securities lending", "COM" to "Commodities", "CD" to "Currency", "EGR" to "Gold receipts", "INSP" to "Inspection",
        "INVG" to "Investigation", "MSD" to "Member services", "ISC" to "Investor services", "FA" to "Finance", "CMPL" to "Compliance", "DS" to "Debt",
    )

    private fun circular(it: ExchangeFeeds.ExchangeItem): WireRow {
        val code = Regex("""/([A-Za-z]+)\d+\.[A-Za-z]+$""").find(it.link.trim())?.groupValues?.get(1)?.uppercase().orEmpty()
        return WireRow(it.title, DEPARTMENTS[code] ?: code.ifBlank { "Other" }, dateIn(it.pubDate), "", it)
    }

    private fun annualReport(it: ExchangeFeeds.ExchangeItem): WireRow {
        val fy = Regex("""_(\d{4})_(\d{4})_""").find(it.link)?.let { m -> "FY ${m.groupValues[1]}-${m.groupValues[2].takeLast(2)}" }
        return WireRow(it.title, fy ?: "Year not stated", dateIn(it.description), if ("/SME_" in it.link) "SME listing" else "", it)
    }

    private fun rssFeature(id: String, help: String, url: String, badge: String, tone: String, wire: Wire, visual: Visual): Feature = object : Feature {
        override val id = id; override val usage = "/$id"; override val help = help; override val group = Group.MARKET
        private val wireName = badge.removePrefix("NSE ")
        override val method = "The latest items of NSE's official $wireName RSS wire, read on the phone into company, type and date. Nothing is added to what the wire states."
        override val visuals = listOf(visual)
        override suspend fun run(arg: String, f: Fetch): String {
            val q = arg.trim().removePrefix("@")
            val items = ExchangeFeeds.parseExchangeRss(runCatching { f.get(url) }.getOrDefault(""), "NSE", badge, 40)
                .filter { q.isBlank() || it.title.contains(q, true) || it.description.contains(q, true) }
            if (items.isEmpty()) return Card.error("No recent NSE $wireName items found${if (q.isNotBlank()) " matching $q" else ""}.")
            // the board-meeting wire carries one entry per attachment: keep one per company and date, the one that names an agenda
            val rows = items.map(wire.read).groupBy { Triple(it.name, it.date, if (id == "boardmeets") "" else it.item.link) }.values
                .map { same -> same.firstOrNull { it.lane != "Other business" } ?: same.first() }
            val lanes = rows.groupingBy { it.lane }.eachCount().entries.sortedByDescending { it.value }
            val dated = rows.filter { it.date != null }
            val next = dated.filter { !it.date!!.isBefore(f.today) }.minByOrNull { it.date!! }
            val c = Card("NSE $wireName Wire", "violet")
                .headline("${rows.size} official filings",
                    (if (q.isNotBlank()) "Filtered for $q · " else "") + lanes.take(3).joinToString(" · ") { "${it.key} ${it.value}" } +
                        (if (wire.chart == "timeline" && next != null) " · next ${wire.valueLabel.lowercase()} ${next.date!!.format(SHORT_DAY)}" else ""))
            if (wire.chart == "timeline" && dated.isNotEmpty()) {
                val shown = dated.groupingBy { it.lane }.eachCount().entries.sortedWith(compareByDescending<Map.Entry<String, Int>> { it.value }.thenByDescending { it.key }).take(6).map { it.key }
                c.viz("timeline", 74 + maxOf(2, shown.size) * 30, mapOf(
                    "lanes" to shown, "yLabel" to wire.laneLabel, "xLabel" to wire.valueLabel,
                    "points" to dated.filter { it.lane in shown }.map { r -> mapOf("t" to r.date.toString(), "lane" to r.lane, "label" to Flows.clip(r.name + if (r.detail.isBlank()) "" else " · " + r.detail, 44)) },
                ), wire.caption)
            } else if (wire.chart == "netbars" && lanes.size >= 2) {
                val shown = lanes.take(14)
                c.viz("netbars", 52 + shown.size * 22, mapOf(
                    "unit" to "", "horizontal" to true, "color" to "blue", "yLabel" to wire.laneLabel, "xLabel" to wire.valueLabel,
                    "items" to shown.map { (lane, n) -> mapOf("label" to Flows.clip(lane, 17), "value" to n, "note" to Flows.clip("Latest: " + rows.first { it.lane == lane }.name, 44)) },
                ), wire.caption)
            }
            return c.rows("Latest entries", rows.take(12).map { r ->
                    Card.Row(Flows.clip(r.name, 90), listOf(r.detail, r.item.pubDate.take(22)).filter { s -> s.isNotBlank() }.joinToString(" · ").take(130),
                        r.date?.format(SHORT_DAY) ?: "NSE", "", action = r.item.link.takeIf { u -> u.startsWith("https://") }.orEmpty(), badge = r.lane, badgeTone = tone)
                })
                .sources("NSE Archives").pills("/tape filings", "/bse", "/deals")
                .json("Loaded ${rows.size} official NSE $wireName filings (${lanes.take(4).joinToString(", ") { "${it.key} ${it.value}" }}). Latest: ${rows.take(3).joinToString("; ") { r -> r.name + (r.date?.let { d -> " (${d.format(DAY_FMT)})" } ?: "") }}.")
        }
    }

    private fun deliveryScreen(
        id: String,
        help: String,
        badge: String,
        tone: String,
        decision: String,
        cut: Double,
        cutLabel: String,
        sortAsc: Boolean = false,
        pred: (ExchangeFeeds.DeliveryRow) -> Boolean,
    ): Feature = object : Feature {
        override val id = id; override val usage = "/$id"; override val help = help; override val group = Group.MARKET
        override val method = "NSE's full bhavcopy with delivery for the latest session, EQ series. The screen's rule is in its description; the dashed line and the distribution use every stock with ₹50 Cr or more traded that day."
        override val visuals = listOf(
            Visual("quadrant", "$badge: delivery vs day move", ArtifactCatalog.Family.MICRO,
                whenToUse = "Place each stock that passed the delivery screen by its delivery share and its move on the day", decision = decision,
                keywords = listOf("delivery", "accumulation", "distribution", "intraday", "delivery percentage")),
            Visual("screenmap", "$badge within the whole market", ArtifactCatalog.Family.MICRO,
                whenToUse = "See where the stocks that passed sit in the delivery spread of every liquid NSE stock", decision = "How unusual these delivery readings are today", keywords = listOf("delivery distribution", "delivery screen", "liquid stocks")),
            Visual("block:table", "$badge: ranked matches", ArtifactCatalog.Family.MICRO,
                whenToUse = "Read the matching liquid stocks ranked by delivery share with close and day move", decision = "Which match to open first", keywords = listOf("delivery list", "delivery ranking", "high delivery stocks")),
        )
        override suspend fun run(arg: String, f: Fetch): String {
            val (day, rows) = ExchangeFeeds.latestDelivery(f)
                ?: return Card.error("Could not load NSE's delivery archive right now.")
            val all = rows.filter(pred)
            val hits = all.let { if (sortAsc) it.sortedBy { r -> r.deliveryPct } else it.sortedByDescending { r -> r.deliveryPct } }.take(12)
            if (hits.isEmpty()) return Card.error("No liquid NSE equities matched $badge criteria on ${day.format(DAY_FMT)}.")
            val liquid = rows.filter { it.turnoverCr >= 50.0 }
            val median = ScreenMap.median(liquid.map { it.deliveryPct })
            val bins = ScreenMap.bins(liquid.map { it.deliveryPct }, all.filter { it.turnoverCr >= 50.0 }.map { it.deliveryPct }, anchor = cut)
            val c = Card("$badge · ${day.format(DAY_FMT)}", if (tone == "up") "green" else if (tone == "down") "red" else "saffron")
                .headline("${all.size} qualifying liquid stocks", "Scanned ${rows.size} NSE equities from official delivery archive" + (median?.let { " · median delivery ${f1(it)}%" } ?: ""))
                .verdict(
                    title = "$badge Scan",
                    badge = "${all.size} hits",
                    tone = tone,
                    summary = "Led by ${hits.take(3).joinToString(", ") { "${it.symbol} (${f0(it.deliveryPct)}%)" }}.",
                )
            if (median != null) c.viz("quadrant", 230, mapOf(
                "xLabel" to "Delivery (%)", "yLabel" to "Day move (%)", "xUnit" to "%", "yUnit" to "%", "xMid" to r1(median), "yMid" to 0,
                "quads" to listOf("CHURN · UP", "DELIVERED · UP", "CHURN · DOWN", "DELIVERED · DOWN"),
                "points" to hits.map { r ->
                    mapOf("label" to r.symbol, "x" to r1(r.deliveryPct), "y" to r2(r.changePct), "size" to r.turnoverCr, "color" to if (r.changePct >= 0) "green" else "red",
                        "note" to "Turnover ₹${f0(r.turnoverCr)} Cr")
                },
            ), "The top ${hits.size} matches. Right of the dashed line = more delivery than the liquid-stock median (${f1(median)}%); above zero = closed up. Bubble = turnover.")
            if (bins.isNotEmpty()) c.viz("screenmap", 200, mapOf(
                "xLabel" to "Delivery (%)", "yLabel" to "Stocks", "unit" to "%", "restLabel" to "Liquid NSE stocks", "pickLabel" to "Passed", "bins" to bins,
                "markers" to listOfNotNull(ScreenMap.marker(cut, cutLabel, "saffron"), median?.let { ScreenMap.marker(it, "Median ${f1(it)}%") }),
            ), "The ${liquid.size} NSE stocks with ₹50 Cr or more traded, counted by delivery %; the filled part of each bar is the stocks that passed this screen's full rule.")
            return c.table("Matching Equities (Tap for delivery detail)", listOf("Stock", "Close", "Move", "Deliv %"), hits.map { r ->
                    Card.TableRow(
                        cells = listOf(r.symbol, "₹${N.num(r.close)}", N.pct(r.changePct), "${f1(r.deliveryPct)}%"),
                        tones = listOf("", "", N.tone(r.changePct), tone),
                        action = "/delivery ${r.symbol}",
                    )
                })
                .sources("NSE Archives").pills("/delivery", "/tape deals", "/blocktape")
                .json("$badge scan on ${day.format(DAY_FMT)} found ${all.size} liquid NSE stocks, led by ${hits.take(4).joinToString(", ") { "${it.symbol} (${f1(it.deliveryPct)}%)" }}." +
                    (median?.let { " The median liquid stock saw ${f1(it)}% delivery." } ?: ""))
        }
    }

    private fun dealsTape(id: String, help: String, url: String, kind: String): Feature = object : Feature {
        private val block = kind == "Block"
        override val id = id; override val usage = "/$id"; override val help = help; override val group = Group.MARKET
        override val method = "NSE's daily ${kind.lowercase()} deals file: client, side, quantity and price as reported. Value = quantity × price. " +
            (if (block) "A block deal is one negotiated trade, so the sellers' and buyers' values of a stock match." else "Only clients trading more than 0.5% of a company's shares are reported, so the two sides need not match.")
        override val visuals = listOf(
            if (block) Visual("sankey", "Block deals: who sold to whom", ArtifactCatalog.Family.FLOWS,
                whenToUse = "Follow the day's block deals from the selling funds, through each stock, to the buying funds", decision = "Who is exiting and who is taking the other side",
                keywords = listOf("block deal", "block deals", "who sold", "who bought", "institutional deal"))
            else Visual("flowbars", "Bulk deals: bought vs sold by stock", ArtifactCatalog.Family.FLOWS,
                whenToUse = "See for each stock how much the reported bulk-deal clients bought against how much they sold", decision = "Which stocks saw one-sided bulk buying or selling",
                keywords = listOf("bulk deal", "bulk deals", "net buying", "big buyers", "big sellers")),
            Visual("block:table", "Largest ${kind.lowercase()} deals with client and side", ArtifactCatalog.Family.FLOWS,
                whenToUse = "Read the day's biggest ${kind.lowercase()} deals with the client's name, the value and the side", decision = "Which deal and client to look into", keywords = listOf("${kind.lowercase()} deal list", "deal clients", "largest deals")),
        )
        override suspend fun run(arg: String, f: Fetch): String {
            val q = arg.trim().removePrefix("@").uppercase()
            val deals = ExchangeFeeds.parseDealsCsv(runCatching { f.get(url) }.getOrDefault(""), kind)
                .filter { q.isBlank() || it.symbol == q || it.client.contains(q, true) }
                .sortedByDescending { it.valueCr }
            if (deals.isEmpty()) return Card.error("No NSE $kind deals listed${if (q.isNotBlank()) " for $q" else ""} in today's archive.")
            val bought = deals.filter { it.buy }.sumOf { it.valueCr }
            val sold = deals.filterNot { it.buy }.sumOf { it.valueCr }
            val mine = f.holdings.map { it.name.uppercase() }.toSet()
            val byStock = deals.groupBy { it.symbol }.entries.sortedByDescending { e -> e.value.sumOf { it.valueCr } }
            val c = Card("NSE $kind Deals · ${deals.first().date}", "blue")
                .headline("${deals.size} ${kind.lowercase()} deal entries in ${byStock.size} stock${if (byStock.size == 1) "" else "s"}", "Buying ₹${f1(bought)} Cr · Selling ₹${f1(sold)} Cr")
                .verdict(
                    title = "Reported $kind Flow",
                    badge = if (block) "${byStock.size} stock${if (byStock.size == 1) "" else "s"}" else if (bought >= sold) "Net Buy" else "Net Sell",
                    tone = if (block) "blue" else if (bought >= sold) "up" else "down",
                    summary = "₹${f1(bought)} Cr bought vs ₹${f1(sold)} Cr sold. Largest: ${deals.first().symbol} (₹${f1(deals.first().valueCr)} Cr).",
                )
            if (block) {
                // sellers → stock → buyers for the three largest stocks; beyond a stock's two largest clients on a side, the rest are summed
                val nodes = mutableListOf<Map<String, Any>>(); val links = mutableListOf<Map<String, Any>>()
                for ((sym, list) in byStock.take(3)) {
                    nodes += mapOf("id" to "s:$sym", "label" to sym, "col" to 1, "color" to "blue")
                    for (buy in listOf(false, true)) {
                        val side = list.filter { it.buy == buy }.groupBy { it.client }.map { (client, ds) -> client to ds.sumOf { it.valueCr } }.sortedByDescending { it.second }
                        val named = side.take(2).map { (client, v) -> Triple("${if (buy) "b" else "a"}:$client", Flows.clip(niceClient(client), 24), v) }
                        val rest = side.drop(2).takeIf { it.isNotEmpty() }?.let { Triple("${if (buy) "b" else "a"}:rest:$sym", "${it.size} other ${if (buy) "buyers" else "sellers"}", it.sumOf { p -> p.second }) }
                        for ((nid, label, v) in named + listOfNotNull(rest)) {
                            if (nodes.none { it["id"] == nid }) nodes += mapOf("id" to nid, "label" to label, "col" to if (buy) 2 else 0, "color" to if (buy) "green" else "red")
                            links += if (buy) mapOf("from" to "s:$sym", "to" to nid, "value" to r2(v)) else mapOf("from" to nid, "to" to "s:$sym", "value" to r2(v))
                        }
                    }
                }
                val tallest = listOf(0, 1, 2).maxOf { col -> nodes.count { it["col"] == col } }
                c.viz("sankey", (60 + tallest * 44).coerceIn(180, 320), mapOf("unit" to "₹ Cr", "nodes" to nodes, "links" to links),
                    "Block deals of ${deals.first().date} in ₹ crore: sellers on the left, the stock in the middle, buyers on the right. Ribbon width = deal value.")
            } else {
                val shown = byStock.take(10)
                c.viz("flowbars", 68 + shown.size * 22, mapOf(
                    "left" to "Sold", "right" to "Bought", "unit" to "₹ Cr", "digits" to 1, "yLabel" to "Stock", "xLabel" to "Reported bulk deals (₹ Cr)", "netLabel" to "Net bought",
                    "rows" to shown.map { (sym, list) ->
                        mapOf("label" to sym, "left" to r2(list.filterNot { it.buy }.sumOf { it.valueCr }), "right" to r2(list.filter { it.buy }.sumOf { it.valueCr }), "note" to "${list.size} reported deal${if (list.size == 1) "" else "s"}")
                    },
                ), "The ${shown.size} stocks with the most bulk-deal value on ${deals.first().date}: what the reported clients sold (left) and bought (right), in ₹ crore.")
            }
            return c.table("Largest $kind Deals (Tap stock)", listOf("Stock", "Client", "Value", "Side"), deals.take(12).map { d ->
                    Card.TableRow(
                        cells = listOf(d.symbol, Flows.clip(niceClient(d.client), 22), "₹${f1(d.valueCr)} Cr", if (d.buy) "Buy" else "Sell"),
                        tones = listOf(if (d.symbol in mine) "warn" else "", "", "", if (d.buy) "up" else "down"),
                        action = "/why ${d.symbol}",
                        highlight = d.symbol in mine,
                    )
                })
                .sources("NSE Archives").pills("/tape deals", "/delivery", "/partoi")
                .json("NSE reported ${deals.size} $kind deal entries in ${byStock.size} stocks (buying ₹${f1(bought)} Cr, selling ₹${f1(sold)} Cr). Largest: ${deals.first().symbol} (${niceClient(deals.first().client)}, ₹${f1(deals.first().valueCr)} Cr).")
        }
    }
}
