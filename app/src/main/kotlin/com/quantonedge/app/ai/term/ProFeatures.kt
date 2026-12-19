package com.quantonedge.app.ai.term

import com.quantonedge.app.ai.data.Harvest
import com.quantonedge.app.ai.data.HealthScore
import com.quantonedge.app.ai.data.Market
import com.quantonedge.app.ai.data.Positioning
import com.quantonedge.app.ai.data.Screener
import com.quantonedge.app.ai.data.Sectors
import com.quantonedge.app.ai.data.Surveillance
import java.time.DayOfWeek
import kotlinx.coroutines.async
import java.time.format.DateTimeFormatter

internal object Pro {
    suspend fun flags(f: Fetch): Map<String, List<Surveillance.Flag>> = kotlinx.coroutines.coroutineScope {
        val asm = async { runCatching { f.nse("reportASM") }.getOrDefault("") }
        val gsm = async { runCatching { f.nse("reportGSM") }.getOrDefault("") }
        val esm = async { runCatching { f.nse("reportESM") }.getOrDefault("") }
        Surveillance.parse(asm.await(), gsm.await(), esm.await())
    }
    fun rupees(v: Double) = "₹" + com.quantonedge.app.Fmt.amount(v)
}

/** /redflags [SYMBOL] — NSE surveillance lists (ASM, GSM, ESM) checked against your holdings and watched stocks. */
object RedFlagsFeature : Feature {
    override val id = "redflags"; override val usage = "/redflags"; override val group = Group.PORTFOLIO
    override val help = "Red flags: your holdings and watched stocks on NSE's surveillance lists (ASM, GSM, ESM)"
    override val method = "NSE publishes which stocks are under Additional (ASM, long and short term), Graded (GSM) and Enhanced (ESM) Surveillance — higher margins, " +
        "trade-for-trade settlement or restrictions for unusual moves or weak fundamentals. The phone reads NSE's three lists and checks them against your holdings and " +
        "watched stocks, matched on the phone."
    override val triggers = listOf(Regex("""(?i)^((any |show )?(red flags?|surveillance|asm|gsm|esm)( stocks| list| on my (stocks|holdings|portfolio))?|are any of my stocks (flagged|under surveillance))\??$"""))
    override val visuals = listOf(
        Visual("netbars", "Stocks on each surveillance stage", ArtifactCatalog.Family.SURVEILLANCE,
            "See how many stocks NSE has on each ASM, GSM and ESM list and stage today", "How crowded each surveillance stage is before checking a stock",
            keywords = listOf("surveillance", "asm", "gsm", "esm", "red flags")),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val flags = Pro.flags(f)
        if (flags.isEmpty()) return Card.error("Couldn't read NSE's surveillance lists just now.", "/redflags")
        val one = arg.trim().removePrefix("@").uppercase().takeIf { it.isNotBlank() }
        val mine = (f.holdings.map { it.name.uppercase() } + f.watched.map { it.uppercase() }).toSet()
        val byList = flags.values.flatten().groupingBy { it.list }.eachCount()
        if (one != null) {
            val fl = flags[one]
            return Card("$one · surveillance", if (fl == null) "green" else "saffron")
                .headline(if (fl == null) "Not on any NSE surveillance list" else "On ${fl.size} surveillance list${if (fl.size > 1) "s" else ""}", fl?.joinToString(" · ") { "${it.list} ${stage(it)}" } ?: "ASM, GSM and ESM checked")
                .rows(null, fl.orEmpty().map { Card.Row(it.list + " · " + stage(it), it.desc + "\n" + Surveillance.meaning(it.list), "", "warn") })
                .sources("NSE surveillance").pills("/why $one", "/redflags").json(if (fl == null) "$one is not on NSE's ASM, GSM or ESM lists." else "$one is on: " + fl.joinToString("; ") { "${it.list} ${stage(it)} (${it.desc})" } + ". Source: NSE.")
        }
        val hit = flags.filterKeys { it in mine }
        val c = Card("Red flags · NSE surveillance", if (hit.isEmpty()) "green" else "saffron")
            .headline(if (mine.isEmpty()) "Connect Kite or watch stocks to check yours" else if (hit.isEmpty()) "None of your stocks are flagged" else "${hit.size} of your stocks flagged",
                "${flags.size} stocks on the lists today · " + byList.entries.joinToString(" · ") { "${it.value} ${it.key}" })
        val byStage = flags.values.flatten().groupingBy { it.list + " · " + stage(it) }.eachCount().toList().sortedByDescending { it.second }
        val stages = if (byStage.size > 12) byStage.take(11) + ("${byStage.size - 11} other stages" to byStage.drop(11).sumOf { it.second }) else byStage
        c.viz("netbars", (52 + stages.size * 22).coerceIn(160, 320), mapOf("unit" to "", "horizontal" to true, "color" to "blue", "yLabel" to "List · stage", "xLabel" to "Stocks",
            "items" to stages.map { mapOf("label" to it.first.replace("Long-term ", "LT ").replace("Short-term ", "ST "), "value" to it.second) }),
            "Each bar: how many stocks are on one NSE surveillance list and stage today (LT/ST = long-/short-term ASM). A stock can be on more than one.")
        if (hit.isNotEmpty()) c.rows("Your stocks", hit.map { (s, fl) -> Card.Row("★ $s", fl.joinToString("; ") { "${it.list} ${stage(it)}" } + "\n" + Surveillance.meaning(fl.first().list), "", "warn") })
        return c.note("Being on a list isn't a verdict on the company — it means the exchange has tightened trading rules. Read NSE's notice before acting.")
            .sources("NSE surveillance").pills(*listOfNotNull(hit.keys.firstOrNull()?.let { "/why $it" }, "/healthscore", "/radar mine").toTypedArray())
            .json(if (mine.isEmpty()) "${flags.size} stocks are on NSE's surveillance lists today (" + byList.entries.joinToString(", ") { "${it.value} ${it.key}" } + "). Connect Kite or look at stocks in the chat to check yours."
                else if (hit.isEmpty()) "None of your ${mine.size} stocks are on NSE's surveillance lists (${flags.size} stocks listed today)." else "Flagged: " + hit.entries.joinToString("; ") { (s, fl) -> "$s — " + fl.joinToString(", ") { "${it.list} ${stage(it)}" } } + ". Source: NSE.")
    }

    /** NSE's GSM "stage" field is a combination code (LXII = IBC disclosure and GSM stage 0); the real GSM stage is in the description. */
    private fun stage(f: Surveillance.Flag): String = if (f.list != "GSM") f.stage.ifBlank { "—" } else
        Regex("""(?i)(?:GSM|Graded Surveillance Measure)\s*-?\s*stage\s+([0IVX]+)\b""").find(f.desc)?.let { "Stage " + it.groupValues[1].uppercase() }
            ?: if (f.stage == "Stage 0" || f.desc.contains("Shortlisted", true)) "Stage 0" else "other"
}

/** /positioning — who's long and short index futures (FII, DII, Pro, Client), over the last few weeks. */
object PositioningFeature : Feature {
    override val id = "positioning"; override val usage = "/positioning"; override val group = Group.DERIVATIVES
    override val help = "FII, DII, Pro and Client positioning in index futures and options over recent weeks"
    override val method = "NSE's daily participant-wise open interest file (fao_participant_oi) for each recent trading day, read by this phone. Long % is index-futures long " +
        "contracts ÷ (long + short) for each participant; options show net call and put positions (long − short)."
    override val triggers = listOf(Regex("""(?i)^((fii|dii|pro|client) (positioning|long short|longs?|shorts?|position)s?|who('s| is) (long|short)( the market| nifty)?|fii (index )?futures?|long short ratio)\??$"""))
    override val visuals = listOf(
        Visual("multiline", "Long share of index futures by participant", ArtifactCatalog.Family.FLOWS,
            "See how much of FII, DII, Pro and Client index-futures positions are long, session by session", "Whether foreign investors are adding to or cutting their shorts",
            keywords = listOf("fii", "positioning", "long short", "index futures", "participant")),
        Visual("block:kpis", "Who is long today", ArtifactCatalog.Family.FLOWS,
            "Read each participant's long share of index futures and its change on the day", "Which side each participant is leaning to today",
            keywords = listOf("fii long", "positioning", "participants")),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val days = generateSequence(f.today) { it.minusDays(1) }.filter { it.dayOfWeek != DayOfWeek.SATURDAY && it.dayOfWeek != DayOfWeek.SUNDAY }.take(30).toList()
        val got = kotlinx.coroutines.coroutineScope { days.map { d -> async { d to runCatching { Positioning.parse(f.get(Positioning.url(d))) }.getOrDefault(emptyMap()) } }.map { it.await() } }
            .filter { it.second.isNotEmpty() }.take(20).reversed()
        if (got.isEmpty()) return Card.error("Couldn't read NSE's positioning files just now.", "/positioning")
        val (day, now) = got.last(); val prev = got.getOrNull(got.size - 2)?.second
        val who = listOf("FII", "DII", "Pro", "Client")
        val fii = now["FII"]
        fun ch(w: String) = prev?.get(w)?.let { (now[w]?.longPct ?: 0.0) - it.longPct }
        val mood = fii?.longPct?.let { when { it < 25 -> "heavily short"; it < 40 -> "net short"; it <= 60 -> "balanced"; it <= 75 -> "net long"; else -> "heavily long" } } ?: "—"
        return Card("Positioning · index futures & options · ${Sec.d(day)}", "violet")
            .headline("FIIs are $mood index futures", "FII long ${fii?.longPct?.let { "%.0f%%".format(it) } ?: "—"}" + (ch("FII")?.let { " (${"%+.1f".format(it)} pts on the day)" } ?: ""))
            .kpis(who.mapNotNull { w -> now[w]?.let { r -> Card.Kpi("$w · LONG %", "%.0f%%".format(r.longPct), ch(w), "index futures") } })
            .viz("multiline", 200, mapOf("t" to got.map { it.first.toString() }, "yLabel" to "Long % of index futures", "xLabel" to "Date",
                "series" to who.mapIndexed { i, w -> mapOf("name" to w, "color" to listOf("blue", "green", "saffron", "pink")[i], "v" to got.map { it.second[w]?.longPct ?: Double.NaN }) }),
                "Share of each participant's index-futures contracts that are long, last ${got.size} sessions.")
            .bars("Net index options (long − short, contracts)", who.flatMap { w -> now[w]?.let { r -> listOf(Card.Bar("$w calls", (r.callLong - r.callShort).toDouble()), Card.Bar("$w puts", (r.putLong - r.putShort).toDouble())) }.orEmpty() }, "")
            .note("Positioning shows who holds which side; it can stay one-sided for weeks. Not a forecast.")
            .sources("NSE").pills("/fiidii", "/pcr NIFTY", "/mood")
            .json("On ${Sec.d(day)} FIIs held ${fii?.longPct?.let { "%.0f%%".format(it) } ?: "—"} of their index-futures contracts long ($mood); " +
                who.drop(1).mapNotNull { w -> now[w]?.let { "$w ${"%.0f".format(it.longPct)}%" } }.joinToString(", ") + ". Source: NSE participant-wise open interest.")
    }
}

/** /find <words> — a plain-English screener over your NSE history. */
object FindFeature : Feature {
    override val id = "find"; override val usage = "/find above 200 day near 52 week high volume spike"; override val group = Group.STOCK; override val needsWeb = false
    override val requires = "market"
    override val help = "Screener in plain words: e.g. above 200-day, near 52-week high, volume spike, oversold, up 20% in a year"
    override val method = "Your words are turned into checks the app understands (shown on the card): price against the 50- and 200-day averages, golden or death cross, " +
        "new or near 52-week highs and lows, distance from the high, RSI (14-day), volume against the 20-day median, 60-day volatility, returns over a week to a year, price. " +
        "Every liquid NSE stock (median daily value ≥ ₹5 crore) is checked on the latest day; add a sector name to narrow it. Matches are sorted by 1-month return."
    override val triggers = listOf(Regex("""(?i)^(find|screen for|show me|list) (stocks|shares|companies) (that are |which are |that |which |with )?.{6,}$"""))
    override val visuals = listOf(
        Visual("scatter", "Matches: stretch vs 1-month move", ArtifactCatalog.Family.SCREENER,
            "See how far each match sits above its 200-day average against its 1-month move", "Which matches are already stretched and which are fresh",
            "above 200 day near 52 week high", listOf("screener", "find", "stocks", "200 day", "52 week high")),
        Visual("block:movers", "Screener matches by 1-month move", ArtifactCatalog.Family.SCREENER,
            "List the stocks that pass every check, with a month's sparkline and RSI", "Which matches to open first",
            "above 200 day near 52 week high", listOf("screener", "matches", "find")),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val q = arg.replace(Regex("""(?i)^(stocks|shares|companies) (that are |which are |that |which |with )?"""), "").trim()
        val checks = Screener.parse(q)
        if (checks.isEmpty()) return Card.error("Try words like: above 200 day, near 52 week high, volume spike, oversold, low volatility, up 20% in a year, golden cross.", "/find above 200 day near 52 week high", "/find oversold above 200 day")
        val p = f.market(400) ?: return Card.error("This screens your NSE history. Type /data 1y to download it.", "/data 1y")
        val d = p.days - 1
        val sector = Sectors.find(q)?.takeIf { s -> s.words.any { w -> Regex("""\b${Regex.escape(w)}\b""").containsMatchIn(q.lowercase()) } }
        val members = sector?.let { f.sectors()?.members?.get(it.index)?.toSet() }
        val universe = Market.liquid(p, d).filter { members == null || p.symbols[it] in members }
        val hits = universe.mapNotNull { s -> Screener.facts(p, s, d)?.takeIf { fx -> checks.all { it.test(fx) } }?.let { s to it } }.sortedByDescending { it.second.r1m ?: -9.0 }
        val mine = f.holdings.map { it.name.uppercase() }.toSet()
        val c = Card("Screener · ${hits.size} of ${universe.size} stocks · ${p.dates[d]}", "blue")
            .headline(if (hits.isEmpty()) "Nothing matches all of these" else "${hits.size} match", checks.joinToString(" · ") { it.label } + (sector?.let { " · ${it.short} sector" } ?: ""))
            .rows("What I checked", checks.map { Card.Row("✓ " + it.label, "") })
        val pts = hits.take(15).mapNotNull { (_, fx) -> if (fx.vs200 == null || fx.r1m == null) null else mapOf("label" to fx.sym, "x" to Math.round(fx.vs200 * 1000) / 10.0,
            "y" to Math.round(fx.r1m * 1000) / 10.0, "color" to if (fx.r1m >= 0) "green" else "red", "note" to listOfNotNull(fx.rsi?.let { "RSI ${it.toInt()}" }, fx.fromHigh?.let { "${Sec.p(it)} from 52-week high" }).joinToString(" · ")) }
        if (pts.size >= 2) c.viz("scatter", 260, mapOf("xLabel" to "Above 200-day average (%)", "yLabel" to "1-month return (%)", "xShort" to "vs 200-day", "yShort" to "1 month", "xUnit" to "%", "yUnit" to "%", "points" to pts),
            "Each dot: one match" + (if (hits.size > 15) " (the 15 with the best month)" else "") + ". Across: how far its close is above (or below) its 200-day average. Up: its 1-month return. Far right and high = most stretched.")
        if (hits.isNotEmpty()) c.movers("Matches · by 1-month return", hits.take(15).map { (s, fx) ->
            val spark = (maxOf(0, d - 29)..d).map { p.adj[s][it] }.filter { !it.isNaN() }.map { it.toDouble() }
            Card.Mover(fx.sym, listOfNotNull(fx.r1m?.let { "1M ${Sec.p(it)}" }, fx.rsi?.let { "RSI ${it.toInt()}" }, fx.volX?.let { "vol ${"%.1f".format(it)}×" }).joinToString(" · "), fx.px, fx.r1m?.times(100), spark, spark.firstOrNull(), fx.sym in mine) })
        return c.note("A screen narrows the field; it isn't a list of buys. Tap any stock for why it moved, its trend and news.")
            .sources("NSE (your copy)").put("asOf", p.dates[d].toString())
            .pills(*listOfNotNull(hits.firstOrNull()?.second?.sym?.let { "/why $it" }, "/strategies", "/screens").toTypedArray())
            .json("${hits.size} of ${universe.size} liquid stocks match (${checks.joinToString(", ") { it.label.lowercase() }})" + (if (hits.isNotEmpty()) ": " + hits.take(8).joinToString(", ") { it.second.sym } else "") + ". Source: NSE daily data on this phone.")
    }
}

/** /healthscore — the portfolio's health, 0–100: diversification, concentration, sectors, beta, volatility, drawdown, vs Nifty, red flags. */
object HealthScoreFeature : Feature {
    override val id = "healthscore"; override val usage = "/healthscore"; override val group = Group.PORTFOLIO; override val needsWeb = false
    override val requires = "market"
    override val help = "Portfolio health score 0–100: diversification, concentration, sectors, beta, volatility, drawdown, vs Nifty"
    override val method = "From your Kite holdings (matched on the phone) and your NSE history: diversification (how many equal stocks the portfolio behaves like, from the " +
        "Herfindahl index), the largest holding's weight, the largest sector's weight (NSE Indices members), weighted beta to the Nifty 50 (120 sessions), weighted 60-day " +
        "volatility, weighted distance from 52-week highs and the 1-year return against the Nifty; with web on, the share in stocks on NSE surveillance lists. Each part " +
        "scores 0–100 and the score is their average. It describes risk and spread, not the quality of the companies."
    override val triggers = listOf(Regex("""(?i)^((my |portfolio )?(health ?score|portfolio score|portfolio health)|how healthy is my portfolio|rate my portfolio)\??$"""))
    override val visuals = listOf(
        Visual("radar", "Portfolio health by part", ArtifactCatalog.Family.PORTFOLIO,
            "See the portfolio's spread and risk scored part by part: diversification, sectors, beta, volatility, drawdown", "Which part of the portfolio's risk is weakest",
            keywords = listOf("health score", "portfolio health", "diversification", "risk")),
        Visual("block:gauge", "Portfolio health score", ArtifactCatalog.Family.DECISION,
            "Read the portfolio's overall spread-and-risk score from 0 to 100", "Whether the portfolio needs a closer look at all",
            keywords = listOf("health score", "portfolio score", "rate my portfolio")),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val h = f.holdings.filter { it.current > 0 }
        if (h.isEmpty()) return Card.error("This scores your own portfolio. Connect Kite (read-only) first.", "Connect Kite")
        val p = f.market(400) ?: return Card.error("This uses your NSE history. Type /data 1y to download it.", "/data 1y")
        val d = p.days - 1; val total = h.sumOf { it.current }
        val weights = h.groupBy { it.name.uppercase() }.mapValues { e -> e.value.sumOf { it.current } / total }
        val book = f.sectors()
        val sectorOf = weights.keys.associateWith { s -> book?.members?.entries?.firstOrNull { (idx, m) -> s in m && idx !in setOf("Nifty Financial Services", "Nifty PSE", "Nifty Commodities", "Nifty Infrastructure") }?.key ?: "Other" }
        val nifty = book?.series?.get(Sectors.BENCHMARK)
        val beta = HashMap<String, Double>(); val vol = HashMap<String, Double>(); val fromHigh = HashMap<String, Double>(); val r1y = HashMap<String, Double>()
        for (sym in weights.keys) { val s = p.of(sym) ?: continue
            Market.vol(p, s, d, 60)?.let { vol[sym] = it }; Market.change(p, s, d, 252)?.let { r1y[sym] = it }
            val adj = p.adj[s]; val cur = adj[d]
            if (!cur.isNaN()) {
                var hi = Float.NEGATIVE_INFINITY
                for (t in maxOf(0, d - 251)..d) { val x = adj[t]; if (!x.isNaN() && x > hi) hi = x }
                if (hi > 0f) fromHigh[sym] = cur / hi - 1.0
            }
            if (nifty != null) { val xs = ArrayList<Double>(); val ys = ArrayList<Double>()
                for (t in maxOf(1, d - 119)..d) { val y = p.ret[s][t]; if (y.isNaN()) continue; val a = nifty.at(p.dates[t]); val b = nifty.at(p.dates[t - 1])
                    if (a == null || b == null || a.first != p.dates[t]) continue; xs += a.second / b.second - 1; ys += y.toDouble() }
                if (xs.size >= 60) { val mx = xs.average(); val my = ys.average(); val v = xs.sumOf { (it - mx) * (it - mx) }; if (v > 0) beta[sym] = xs.indices.sumOf { (xs[it] - mx) * (ys[it] - my) } / v } } }
        val flagged = if (f.webOn) Pro.flags(f).keys.filter { it in weights }.toSet() else emptySet()
        val r = HealthScore.compute(weights, sectorOf, beta, vol, fromHigh, r1y, nifty?.change(Sectors.Period.Y1), flagged)
        val label = when { r.score >= 75 -> "Healthy"; r.score >= 55 -> "Fair"; r.score >= 40 -> "Needs attention"; else -> "Risky" }
        val weakest = r.parts.minBy { it.score }
        return Card("Portfolio health · ${h.size} holdings · ${p.dates[d]}", if (r.score >= 55) "green" else "saffron")
            .gauge("Health score", r.score, label, "weakest part: ${weakest.name.lowercase()} — ${weakest.detail}", "Risky", "Healthy")
            .viz("radar", 300, mapOf("max" to 100, "ringLabel" to "score 0–100", "axes" to r.parts.map { mapOf("label" to it.name, "score" to Math.round(it.score * 10) / 10.0, "band" to it.detail) }),
                "Each spoke: one part of the score, 0 (centre) to 100 (edge); further out is more spread or less risk. Tap a point for what it measured.")
            .bars("By sector", weights.entries.groupBy { sectorOf[it.key] ?: "Other" }.mapValues { e -> e.value.sumOf { it.value } }.entries.sortedByDescending { it.value }
                .map { Card.Bar(it.key.removePrefix("Nifty "), it.value * 100, "${(it.value * 100).toInt()}%") }, "%")
            .note("A description of spread and risk, not a rating of your stocks or advice to change them.")
            .sources("Your Kite holdings (on this phone)", "NSE (your copy)").put("asOf", p.dates[d].toString())
            .pills("/xray", "/stress", "/redflags", "/harvest")
            .json("Portfolio health ${r.score.toInt()} of 100 ($label). Weakest: ${weakest.name.lowercase()} (${weakest.detail}); strongest: ${r.parts.maxBy { it.score }.name.lowercase()}. Source: your holdings and NSE data on this phone.")
    }
}

/** /harvest [gains booked this year] — losses that could offset gains already booked, the tax that could save, and days left in the year. */
object HarvestFeature : Feature {
    override val id = "harvest"; override val usage = "/harvest 80000"; override val group = Group.PORTFOLIO; override val needsWeb = false
    override val help = "Tax-loss harvesting: holdings in loss that could offset gains booked this year, and the tax that could save"
    override val method = "Unrealised gain or loss per holding from your Kite holdings (quantity × (price − average)), matched on the phone. If you give the gains you've already " +
        "booked this financial year, the offset is the smaller of that and your total unrealised loss; the saving shown is at 20% (short-term) and at 12.5% on long-term " +
        "gains above the ₹1.25 lakh exemption. Kite doesn't give purchase dates, so whether a loss is short- or long-term isn't known here."
    override val triggers = listOf(Regex("""(?i)^((tax[- ]?loss )?harvest(ing)?|tax harvesting|save tax on (my )?(gains|stocks|shares)|which (stocks|holdings) are in loss)\??$"""))
    override val visuals = listOf(
        Visual("divbars", "Unrealised gain or loss by holding", ArtifactCatalog.Family.WEALTH,
            "See every holding's unrealised gain or loss in rupees, losses on the left", "Which losses could offset gains already booked this year",
            "80000", listOf("tax loss harvesting", "unrealised loss", "capital gains", "tax")),
        Visual("block:kpis", "Tax a harvest could save", ArtifactCatalog.Family.WEALTH,
            "Read how much booked gain your losses could offset and the tax that could save", "Whether harvesting is worth the effort before 31 March",
            "80000", listOf("tax saving", "harvest", "stcg", "ltcg")),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val h = f.holdings
        if (h.isEmpty()) return Card.error("This uses your own holdings. Connect Kite (read-only) first.", "Connect Kite")
        val realised = com.quantonedge.app.ai.Money.parse(arg.trim()) ?: 0.0
        val plan = Harvest.plan(h.map { Harvest.Lot(it.name.uppercase(), it.invested, it.current) }, realised, f.today)
        val c = Card("Tax-loss harvesting · ${plan.daysLeft} days to 31 March", if (plan.totalLoss > 0) "blue" else "green")
            .headline(if (plan.totalLoss <= 0) "No holdings in loss" else "${Pro.rupees(plan.totalLoss)} of unrealised losses",
                if (realised > 0) "Against ${Pro.rupees(realised)} booked: up to ${Pro.rupees(plan.saveStcg)} less tax at 20% (short-term)" else "Add the gains you've booked this year, e.g. /harvest 80000, to see the tax it could save")
        if (realised > 0) c.kpis(listOf(Card.Kpi("CAN OFFSET", Pro.rupees(plan.offset)), Card.Kpi("SAVES · STCG 20%", Pro.rupees(plan.saveStcg)), Card.Kpi("SAVES · LTCG 12.5%", Pro.rupees(plan.saveLtcg), null, "above ₹1.25 L")))
        fun pctLabel(lot: Harvest.Lot) = if (lot.invested > 0) "${"%.1f".format(lot.pnl / lot.invested * 100)}%" else ""
        val lots = plan.losses.take(8) + plan.gains.take(14 - minOf(8, plan.losses.size))
        if (lots.isNotEmpty()) c.viz("divbars", (56 + lots.size * 22).coerceIn(160, 340), mapOf("unit" to "₹", "digits" to 0, "xLabel" to "Unrealised gain or loss, ₹", "yLabel" to "Holding",
            "legend" to listOf("Gain", "Loss"), "items" to lots.sortedByDescending { it.pnl }.map { mapOf("label" to it.symbol, "value" to Math.round(it.pnl).toDouble(), "note" to pctLabel(it) + " on ₹" + com.quantonedge.app.Fmt.amount(it.invested)) }),
            "Each bar: a holding's value today minus what you paid (₹). Left of zero: losses that could offset gains you've booked." +
                if (plan.losses.size + plan.gains.size > lots.size) " Showing the ${lots.size} largest." else "")
        return c.note("Estimates only — not tax advice. Short- or long-term depends on when you bought (not in Kite's holdings). Selling and buying back the same stock may be questioned by the tax department; check with a tax adviser.")
            .sources("Your Kite holdings (on this phone)").pills("/tax", "/healthscore", "/xray")
            .json(if (plan.totalLoss <= 0) "None of your holdings are in loss." else "${plan.losses.size} holdings carry ${Pro.rupees(plan.totalLoss)} of unrealised losses" +
                (if (realised > 0) "; offsetting ${Pro.rupees(plan.offset)} of booked gains could save up to ${Pro.rupees(plan.saveStcg)} (short-term) or ${Pro.rupees(plan.saveLtcg)} (long-term)." else ".") + " ${plan.daysLeft} days to 31 March.")
    }
}

/** /concall SYMBOL — the latest earnings-call transcript, audio and investor material a company filed, with NSE's own summary. */
object ConcallFeature : Feature {
    override val id = "concall"; override val usage = "/concall INFY"; override val group = Group.STOCK
    override val help = "Earnings calls: a company's latest call transcript, audio and presentation filings, with NSE's summary"
    override val method = "Listed companies must file earnings-call audio and transcripts with the exchange (SEBI LODR). The phone reads the company's NSE announcements for the " +
        "last four months and keeps those about calls, transcripts, audio recordings, investor presentations and analyst meets, with NSE's own one-line summary where given. " +
        "Tap one to open the document or audio."
    override val triggers = listOf(Regex("""(?i)^(concall|earnings call|conference call|con call)( transcript| summary| audio)? (of|for) @?([A-Za-z][A-Za-z0-9&\-]{1,19})\??$"""))
    override val visuals = listOf(
        Visual("timeline", "Results, calls and investor meets", ArtifactCatalog.Family.EARNINGS,
            "See when a company filed results, call transcripts or audio, and investor meets over four months", "Whether the latest call material is out and how recent it is",
            "INFY", listOf("concall", "earnings call", "transcript", "investor meet")),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val q = arg.replace(Regex("""(?i)^.*\b(of|for)\s+"""), "").trim().removePrefix("@")
        val sym = f.resolve(q) ?: return Card.error("Which company? Try /concall INFY.")
        val dmy = DateTimeFormatter.ofPattern("dd-MM-yyyy")
        val raw = runCatching { f.nse("corporate-announcements?index=equities&symbol=$sym&from_date=${f.today.minusDays(120).format(dmy)}&to_date=${f.today.format(dmy)}") }.getOrDefault("")
        val arr = runCatching { com.google.gson.JsonParser.parseString(raw).let { if (it.isJsonArray) it.asJsonArray else it.asJsonObject.getAsJsonArray("data") } }.getOrNull()
        val rx = Regex("(?i)transcript|audio recording|earnings call|conference call|con\\.? ?call|analyst|investor (meet|presentation|call)")
        val calls = arr?.mapNotNull { runCatching { it.asJsonObject }.getOrNull() }?.mapNotNull { o ->
            fun s(k: String) = o.get(k)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
            val text = s("attchmntText"); val desc = s("desc")
            // generic subjects ("Updates") say less than the filing's own words ("…regarding 'Earnings Call Transcript'")
            val what = Regex("""regarding ['"‘’]?([^'"‘’.]{4,60})""").find(text)?.groupValues?.get(1)?.trim()
            val title = if (desc.isBlank() || desc.equals("Updates", true)) what ?: desc else desc
            if (!rx.containsMatchIn(desc + " " + text)) null else Triple(s("an_dt"), title, Pair(s("voiceSummary").ifBlank { text }.take(260), s("attchmntFile")))
        }.orEmpty()
        if (calls.isEmpty()) return Card.error("No call transcripts, audio or presentations filed by $sym in the last four months.", "/radar", "/results $sym")
        val first = calls.first()
        val day = DateTimeFormatter.ofPattern("dd-MMM-yyyy", java.util.Locale.ENGLISH)
        val events = arr?.mapNotNull { e -> val o = runCatching { e.asJsonObject }.getOrNull() ?: return@mapNotNull null
            fun s(k: String) = o.get(k)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
            val text = s("desc") + " " + s("attchmntText")
            val lane = when {
                Regex("(?i)transcript").containsMatchIn(text) -> "Transcript"
                Regex("(?i)audio|recording").containsMatchIn(text) -> "Audio"
                Regex("(?i)financial results").containsMatchIn(text) -> "Results"
                Regex("(?i)presentation").containsMatchIn(text) -> "Presentation"
                Regex("(?i)analyst|investor (meet|conference|call)|earnings call|conference call|con\\.? ?call").containsMatchIn(text) -> "Investor meet"
                else -> return@mapNotNull null
            }
            val t = runCatching { java.time.LocalDate.parse(s("an_dt").substringBefore(' '), day) }.getOrNull() ?: return@mapNotNull null
            mapOf("t" to t.toString(), "lane" to lane, "label" to (Regex("""regarding ['"‘’]?([^'"‘’.]{4,60})""").find(s("attchmntText"))?.groupValues?.get(1)?.trim() ?: s("desc")))
        }.orEmpty()
        val lanes = listOf("Results", "Transcript", "Audio", "Presentation", "Investor meet").filter { l -> events.any { it["lane"] == l } }
        val c = Card("$sym · earnings calls · ${calls.size} filings", "violet")
            .headline(first.second.ifBlank { "Latest call filing" }, "filed ${first.first.substringBefore(' ')}")
        if (events.isNotEmpty()) c.viz("timeline", (64 + lanes.size * 34).coerceIn(150, 260), mapOf("lanes" to lanes, "yLabel" to "Filing", "xLabel" to "Filed on", "points" to events),
            "Each dot: one filing by $sym with NSE in the last four months, by kind — results, call transcript or audio, presentation, investor or analyst meet. Tap a dot for its subject.")
        return c
            .rows(null, calls.take(10).map { (at, desc, x) -> Card.Row(desc.ifBlank { "Filing" }, at.substringBefore(' ') + "\n" + x.first, "", "", action = x.second) })
            .note("Straight from the company's filings with NSE. Tap one to open the transcript, audio or slides.")
            .sources("NSE filings").put("links", calls.take(10).map { it.third.second })
            .pills("/why $sym", "/results $sym", "/flow $sym", "/news $sym")
            .json("$sym's latest call filings: " + calls.take(3).joinToString("; ") { "${it.second} (${it.first.substringBefore(' ')})" } + ". " + first.third.first + " Source: NSE filings.")
    }
}


/** /alert INFY above 1800 · /alert TCS below 3000 · /alert SBIN moves 5% · /alert (list) · /alert remove 2 · /alert clear */
object AlertFeature : Feature {
    override val id = "alert"; override val usage = "/alert INFY above 1800"; override val group = Group.TOOLS; override val needsWeb = false
    override val help = "Price alerts checked on the phone after each close: above, below, or a big move — with a notification"
    override val method = "Your alerts are kept on the phone. After each trading day's close (7 pm, Indian time) the phone fetches NSE's daily file — while the chat is " +
        "open, and in the background with Android's job scheduler every few hours — and checks each alert against the stock's close and day move. An alert fires once " +
        "per day it's true and shows as a notification and in the chat. Prices are end-of-day closes, not live ticks."
    override val triggers = listOf(Regex("""(?i)^((my |show )?(price )?alerts?|alert me when @?[A-Za-z][A-Za-z0-9&\-]{1,19} .+)$"""))

    override suspend fun run(arg: String, f: Fetch): String {
        val store = f.alerts ?: return Card.error("Alerts are only available on the phone.")
        val a = arg.trim().replace(Regex("""(?i)^(me )?when\s+"""), "")
        val p = f.market(30)
        when {
            a.equals("clear", true) -> { store.clear(); return Card("Price alerts", "blue").headline("All alerts cleared", "").sources("This phone").json("All price alerts cleared.") }
            a.lowercase().startsWith("remove") -> {
                val n = a.filter { it.isDigit() }.toIntOrNull() ?: return Card.error("Which one? e.g. /alert remove 2", "/alert")
                val r = store.remove(n - 1) ?: return Card.error("There's no alert number $n.", "/alert")
                return Card("Price alerts", "blue").headline("Removed: ${r.symbol} ${r.kind.name.lowercase()} ${r.value}", "").pills("/alert").sources("This phone").json("Removed the alert on ${r.symbol}.")
            }
            a.isNotBlank() -> {
                val r = com.quantonedge.app.ai.data.Alerts.parse(a, store.nextId(), f.today) ?: return Card.error("Try: /alert INFY above 1800, /alert TCS below 3000, or /alert SBIN moves 5%.")
                if (p != null && p.of(r.symbol) == null) return Card.error("${r.symbol} isn't in your NSE history, so it can't be checked.", "/data update")
                store.add(r)
            }
        }
        val rules = store.rules()
        if (rules.isEmpty()) return Card("Price alerts", "blue").headline("No alerts yet", "Set one: /alert INFY above 1800 · /alert TCS below 3000 · /alert SBIN moves 5%")
            .note(method).sources("This phone").pills("/alert INFY above 1800").json("No price alerts set.")
        val d = p?.let { it.days - 1 }
        val rows = rules.mapIndexed { i, r ->
            val s = p?.of(r.symbol); val close = if (s != null && d != null) p.adj[s][d].toDouble() else Double.NaN; val mv = if (s != null && d != null) p.ret[s][d].toDouble() else 0.0
            val txt = when (r.kind) { com.quantonedge.app.ai.data.Alerts.Kind.ABOVE -> "closes above ₹${"%,.2f".format(r.value)}"; com.quantonedge.app.ai.data.Alerts.Kind.BELOW -> "closes below ₹${"%,.2f".format(r.value)}"
                com.quantonedge.app.ai.data.Alerts.Kind.MOVE -> "moves ±${r.value}% in a day" }
            Card.Row("${i + 1}. ${r.symbol}", txt + (if (!close.isNaN()) " · last close ₹${"%,.2f".format(close)} · " + com.quantonedge.app.ai.data.Alerts.distance(r, close, mv) else ""), "", "") }
        return Card("Price alerts · ${rules.size}", "blue")
            .headline(if (a.isNotBlank()) "Alert set" else "${rules.size} alert${if (rules.size > 1) "s" else ""}", "Checked on the phone after each close; you'll get a notification")
            .rows(null, rows).note("End-of-day closes from NSE, checked on the phone. Remove one with /alert remove 2, or all with /alert clear.")
            .sources("This phone", "NSE (your copy)").pills("/alert remove ${rules.size}", "/alert clear", "/watch")
            .json("${rules.size} price alerts: " + rules.joinToString("; ") { "${it.symbol} ${it.kind.name.lowercase()} ${it.value}" } + ".")
    }
}
