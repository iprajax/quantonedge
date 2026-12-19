package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.Fmt
import com.quantonedge.app.ai.data.Sectors
import com.quantonedge.app.ai.term.ArtifactCatalog.Family.PRIMARY
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.PrimaryIssues.Issue
import com.quantonedge.app.ai.term.packs.PrimaryIssues.Stage
import com.quantonedge.app.ai.term.packs.PrimaryIssues.day
import com.quantonedge.app.ai.term.packs.PrimaryIssues.median
import com.quantonedge.app.ai.term.packs.PrimaryIssues.round
import com.quantonedge.app.ai.term.packs.PrimaryIssues.rupee
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.TextStyle
import java.time.temporal.ChronoUnit
import java.util.Locale

private const val PAST_LIST = "IPOs are taken from NSE's list of past issues (final issue price and listing date), read by this phone; a row counts as an IPO listing when the " +
    "share listed within 30 days of the issue closing, which leaves out SME companies NSE later re-dated on moving to the main board."
private const val ADJUSTED = "Issue prices are divided by any split or bonus since listing, read from NSE's corporate actions, so old and new shares compare like with like."
private const val NO_ACTIONS = "Couldn't read NSE's corporate actions, which are needed to adjust issue prices for splits and bonuses. Try again in a minute."
private fun listings(n: Int) = "$n listing" + if (n == 1) "" else "s"
private fun sides(moves: List<Double>) = listOfNotNull(if (moves.any { it >= 0 }) listOf("At or above issue", "up") else null, if (moves.any { it < 0 }) listOf("Below issue", "down") else null)
/** "₹80.8 → ₹89.12", and what the issue price was before a split or bonus. */
private fun journey(issue: Issue, shares: Double, close: Double) = "${rupee(issue.price!! / shares)} → ${rupee(close)}" + if (shares != 1.0) " (issue ${rupee(issue.price)} ÷ ${Fmt.qty(round(shares))})" else ""
private val BOARDS = listOf(listOf("Main board", "blue"), listOf("SME board", "violet"))
private fun mon(m: YearMonth) = m.month.getDisplayName(TextStyle.SHORT, Locale.ENGLISH)
private fun tag(i: Issue) = i.symbol + if (i.sme) " · SME" else ""
private suspend fun pastIssues(f: Fetch) = PrimaryIssues.parsePast(runCatching { f.nse("public-past-issues") }.getOrDefault(""))

/** /listings — the newest listings: where each opened, how its first day ended and where it is now. */
internal object PrimaryListings : Feature {
    override val id = "listings"
    override val usage = "/listings"
    override val help = "Latest IPO listings: where each opened, closed its first day and trades now, against issue price"
    override val group = Group.MARKET
    override val method = PAST_LIST + " For the eight newest listings of the last 30 days, NSE's daily price history for the share gives the first day's open, close, traded value " +
        "and the part taken for delivery, and every close since. Moves are measured from the issue price (where NSE's list has none yet, the previous close NSE shows on " +
        "listing day, which is the issue price), divided by any split or bonus since listing."
    override val triggers = listOf(Regex("""(?i)\b(recent|latest|new) (ipo )?listings\b"""), Regex("""(?i)\blisting[- ]day (gains?|pop|moves?)\b"""))
    override val visuals = listOf(
        Visual("dotplot", "Listing journey vs issue price", PRIMARY, "See where each new listing opened, ended day one and trades now", "Whether listing pops are holding or fading",
            keywords = listOf("listing", "ipo", "debut", "first day", "listing gain")),
        Visual("divbars", "Listing day, open to close", PRIMARY, "See whether each new listing rose or fell after its opening trade on day one", "Whether a debut kept climbing after the bell or was sold into",
            keywords = listOf("listing", "debut", "opening", "intraday", "delivery")),
        Visual("block:table", "Listing by listing", PRIMARY, "Read issue price, open, first-day close and latest move for each listing", "Which new listing to look into next"),
    )

    private class Debut(val issue: Issue, val price: Double, val first: PrimaryIssues.Day, val last: PrimaryIssues.Day, val sessions: Int, val shares: Double) {
        val open get() = (first.open / price - 1) * 100
        val day1 get() = (first.close / price - 1) * 100
        val now get() = (last.close * shares / price - 1) * 100
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val today = f.today
        val recent = PrimaryIssues.listings(pastIssues(f), today, 30).take(8)
        if (recent.isEmpty()) return Card.error("NSE shows no IPO listing in the last 30 days, or its issue list could not be read just now.", "/ipogains", "/ipopipe")
        val (paths, splits) = coroutineScope {
            val actions = async { PrimaryIssues.splits(f, today.minusDays(30)) }
            recent.map { i -> async { i to PrimaryIssues.parseHistory(runCatching { f.nse(PrimaryIssues.historyPath(i.symbol, i.listed!!, today)) }.getOrDefault("")) } }.map { it.await() } to actions.await()
        }
        if (splits == null) return Card.error(NO_ACTIONS, "/listings", "/ipopipe")
        val debuts = paths.mapNotNull { (i, days) ->
            val first = days.firstOrNull()?.takeIf { it.date == i.listed } ?: return@mapNotNull null
            val price = i.price ?: first.prev
            if (price <= 0) null else Debut(i, price, first, days.last(), days.size, PrimaryIssues.multiplied(splits, i, days.last().date))
        }
        if (debuts.isEmpty()) return Card.error("NSE's price history for the latest listings could not be read just now.", "/listings", "/ipogains")

        val journey = mapOf("scale" to "linear", "unit" to "%", "digits" to 1, "zero" to 0, "zeroLabel" to "Issue price", "link" to true, "join" to true, "valueLabel" to "Now", "xLabel" to "Change from issue price", "yLabel" to "Listing",
            "legend" to listOf(listOf("Opened", "muted", true), listOf("First-day close", "blue"), listOf("Latest close", "text")),
            "rows" to debuts.map { d -> mapOf("label" to d.issue.symbol, "value" to N.pct(d.now), "tone" to N.tone(d.now), "dots" to listOfNotNull(
                mapOf("v" to round(d.open), "tone" to "muted", "ring" to true, "label" to "${d.issue.symbol} opened at ${rupee(d.first.open)}"),
                mapOf("v" to round(d.day1), "tone" to "blue", "label" to "${d.issue.symbol} closed day one at ${rupee(d.first.close)}"),
                if (d.sessions > 1) mapOf("v" to round(d.now), "tone" to "text", "big" to true, "label" to "${d.issue.symbol} closed ${day(d.last.date)} at ${rupee(d.last.close)}") else null)) })
        val session = debuts.sortedByDescending { it.first.close / it.first.open }
        val afterBell = mapOf("unit" to "%", "digits" to 1, "xLabel" to "First-day close vs opening trade", "yLabel" to "Listing", "legend" to listOf("Rose after the open", "Fell after the open"),
            "items" to session.map { d -> mapOf("label" to d.issue.symbol, "value" to round((d.first.close / d.first.open - 1) * 100, 1),
                "note" to "opened ${rupee(d.first.open)}, closed ${rupee(d.first.close)} · ${N.cr(d.first.valueCr)} traded" + (d.first.delivery?.let { " · ${Fmt.qty(it)}% taken for delivery" } ?: "")) })

        val pops = debuts.map { it.day1 }; val mid = median(pops)
        val best = debuts.maxBy { it.day1 }; val worst = debuts.minBy { it.day1 }
        val opened = debuts.count { it.open > 0 }; val holding = debuts.count { it.now > 0 }
        return Card("New listings · NSE · ${day(debuts.minOf { it.issue.listed!! })} – ${day(debuts.maxOf { it.issue.listed!! })}", "blue")
            .headline("$opened of ${debuts.size} opened above issue price", "median first-day close ${N.pct(mid)} · best ${best.issue.symbol} ${N.pct(best.day1)} · weakest ${worst.issue.symbol} ${N.pct(worst.day1)}", N.tone(mid))
            .viz("dotplot", (78 + debuts.size * 24).coerceIn(180, 300), journey, "Each row is one listing, measured from its issue price (the vertical line): the ring is the opening trade, the blue dot the first day's close, the large dot the latest close.")
            .viz("divbars", (64 + session.size * 22).coerceIn(180, 260), afterBell, "How each share moved on its first day after the opening trade. Tap a bar for the value traded and the part taken for delivery rather than squared off the same day.")
            .table("Listing by listing", listOf("Listing", "Issue", "Open", "Day-1 close", "Now"), debuts.map { d ->
                Card.TableRow(listOf(tag(d.issue), rupee(d.price), N.pct(d.open), N.pct(d.day1), if (d.sessions > 1) N.pct(d.now) else "—"),
                    listOf("", "", N.tone(d.open), N.tone(d.day1), if (d.sessions > 1) N.tone(d.now) else ""), action = "/quote ${d.issue.symbol}") })
            .pills("/ipogains", "/quote ${best.issue.symbol}", "/ipodemand ${debuts.first().issue.symbol}", "/ipopipe", "/smeipo")
            .sources("NSE")
            .json("Of the ${debuts.size} newest IPO listings on NSE (since ${day(debuts.minOf { it.issue.listed!! })}), $opened opened above issue price and the median first-day close was ${N.pct(mid)} against issue. " +
                "Best first day: ${best.issue.short} ${N.pct(best.day1)} (issue ${rupee(best.price)}, close ${rupee(best.first.close)}); weakest: ${worst.issue.short} ${N.pct(worst.day1)}. " +
                "At the latest close $holding of ${debuts.size} are above issue price. Source: NSE.")
    }
}

/** /ipogains — the last six months of listings against their issue price. */
internal object PrimaryGains : Feature {
    override val id = "ipogains"
    override val usage = "/ipogains"
    override val help = "IPOs of the last 180 days against issue price: how many are above it, by board and by listing month"
    override val group = Group.MARKET
    override val method = PAST_LIST + " Each IPO listed in the last 180 days is compared with its close in NSE's latest full bhavcopy (every equity series, main board and SME). " +
        "Shares with no trade that day are left out and counted. " + ADJUSTED
    override val triggers = listOf(Regex("""(?i)\bipo (gains?|returns?|performance)\b"""), Regex("""(?i)\bipos? (above|below) (the )?issue price\b"""))
    override val visuals = listOf(
        Visual("funnel", "How many recent IPOs are still up", PRIMARY, "See how many of the last six months' IPOs hold issue price, are up 25%, or doubled", "What the odds have looked like for recent listings",
            keywords = listOf("ipo", "gains", "issue price", "returns", "listing", "odds")),
        Visual("dotplot", "Every recent IPO vs issue price", PRIMARY, "See each recent listing as a dot by its change from issue price, by board", "Whether main-board or SME issues have done better",
            keywords = listOf("ipo", "performance", "sme", "main board", "issue price")),
        Visual("divbars", "Median IPO gain by listing month", PRIMARY, "Compare the typical change from issue price for each month's batch of listings", "Whether newer batches are doing worse than older ones",
            keywords = listOf("ipo", "cohort", "monthly", "median", "gain")),
        Visual("block:table", "Best and worst since listing", PRIMARY, "Read the strongest and weakest recent IPOs with issue and current price", "Which listings to study on either end"),
    )

    private class Gain(val issue: Issue, val shares: Double, val close: Double) { val pct get() = (close * shares / issue.price!! - 1) * 100 }

    override suspend fun run(arg: String, f: Fetch): String {
        val today = f.today
        val recent = PrimaryIssues.listings(pastIssues(f), today, 180).filter { it.price != null }
        if (recent.isEmpty()) return Card.error("NSE's list of past issues could not be read just now, or nothing listed in the last 180 days.", "/ipogains", "/ipopipe")
        val (asOf, quotes) = PrimaryIssues.quotes(f) ?: return Card.error("Couldn't read NSE's latest closing prices just now. Try again in a minute.", "/ipogains", "/listings")
        val splits = PrimaryIssues.splits(f, today.minusDays(180)) ?: return Card.error(NO_ACTIONS, "/ipogains", "/listings")
        val gains = recent.mapNotNull { i -> quotes[i.symbol]?.let { Gain(i, PrimaryIssues.multiplied(splits, i, asOf), it.close) } }
        if (gains.size < 3) return Card.error("Too few of the recent IPOs traded on ${day(asOf)} to compare them.", "/listings", "/ipopipe")
        val untraded = recent.size - gains.size

        fun stage(label: String, rows: List<Gain>, note: String = "") = mapOf("label" to label, "value" to rows.size, "parts" to listOf(rows.count { !it.issue.sme }, rows.count { it.issue.sme }), "note" to note)
        val above = gains.filter { it.pct >= 0 }; val up25 = gains.filter { it.pct >= 25 }; val doubled = gains.filter { it.pct >= 100 }
        val funnel = mapOf("unit" to "listings", "share" to true, "parts" to BOARDS, "stages" to listOf(
            stage("Listed, 180 days", gains, if (untraded > 0) "$untraded more had no trade" else ""), stage("At or above issue", above), stage("Up 25% or more", up25), stage("Doubled or more", doubled)))

        val lanes = listOf("Main board" to gains.filter { !it.issue.sme }, "SME board" to gains.filter { it.issue.sme }).filter { it.second.isNotEmpty() }
        val mids = lanes.associate { it.first to median(it.second.map { g -> g.pct }) }
        val dots = mapOf("scale" to "linear", "unit" to "%", "digits" to 1, "zero" to 0, "zeroLabel" to "Issue price", "clamp" to listOf(-100, 200), "markLabel" to "median", "valueLabel" to "Median",
            "xLabel" to "Change from issue price", "yLabel" to "Board", "legend" to sides(gains.map { it.pct }),
            "rows" to lanes.map { (lane, rows) -> mapOf("label" to lane, "value" to N.pct(mids[lane]!!), "tone" to N.tone(mids[lane]!!), "mark" to round(mids[lane]!!), "note" to listings(rows.size),
                "dots" to rows.map { g -> mapOf("v" to round(g.pct), "tone" to if (g.pct >= 0) "up" else "down", "label" to g.issue.symbol,
                    "note" to "${journey(g.issue, g.shares, g.close)} · listed ${day(g.issue.listed!!)}") }) })
        val cohorts = gains.groupBy { YearMonth.from(it.issue.listed!!) }.toSortedMap()
        val byMonth = mapOf("unit" to "%", "digits" to 1, "xLabel" to "Median change from issue price", "yLabel" to "Listed in", "legend" to listOf("Above issue", "Below issue"),
            "items" to cohorts.map { (m, rows) -> mapOf("label" to "${mon(m)} ${m.year}", "value" to round(median(rows.map { it.pct }), 1),
                "note" to "${listings(rows.size)}, ${rows.count { it.pct >= 0 }} at or above issue") })

        val mid = median(gains.map { it.pct })
        val sorted = gains.sortedByDescending { it.pct }
        val shown = if (sorted.size > 8) sorted.take(4) + sorted.takeLast(4) else sorted
        return Card("IPOs vs issue price · ${gains.size} listings · ${day(asOf)}", "blue")
            .headline("${above.size} of ${gains.size} recent IPOs trade at or above issue price",
                "median ${N.pct(mid)} · " + lanes.joinToString(" · ") { "${it.first} ${N.pct(mids[it.first]!!)} (${it.second.size})" }, N.tone(mid))
            .viz("funnel", 240, funnel, "IPOs listed on NSE in the last 180 days that traded on ${day(asOf)}, then how many of them clear each bar. Percentages are of the first row.")
            .viz("dotplot", 220, dots, "One dot per IPO: its close on ${day(asOf)} against issue price. The tick is each board's median; hollow markers at the right edge are beyond +200%.")
            .viz("divbars", (60 + cohorts.size * 24).coerceIn(180, 260), byMonth, "The middle IPO of each month's listings, measured from issue price to the latest close. Tap a bar for the count.")
            .table("Best and worst since listing", listOf("Listing", "Listed", "Issue → now", "Change"), shown.map { g ->
                Card.TableRow(listOf(tag(g.issue), day(g.issue.listed!!), "${rupee(g.issue.price!! / g.shares)} → ${rupee(g.close)}", N.pct(g.pct)), listOf("", "", "", N.tone(g.pct)), action = "/quote ${g.issue.symbol}") })
            .note(ADJUSTED + gains.count { it.shares != 1.0 }.let { if (it > 0) " ${listings(it)} here had one." else "" })
            .pills("/listings", "/ipovintage ${today.year}", "/smeipo", "/quote ${sorted.first().issue.symbol}", "/ipopipe")
            .sources("NSE")
            .json("Of ${gains.size} IPOs listed on NSE in the last 180 days that traded on ${PrimaryIssues.dayYear(asOf)}, ${above.size} are at or above issue price, ${up25.size} are up 25% or more and " +
                "${doubled.size} have at least doubled; the median change is ${N.pct(mid)}. " + lanes.joinToString("; ") { "${it.first}: median ${N.pct(mids[it.first]!!)} across ${it.second.size}" } +
                ". Best: ${sorted.first().issue.short} ${N.pct(sorted.first().pct)}; worst: ${sorted.last().issue.short} ${N.pct(sorted.last().pct)}. $ADJUSTED")
    }
}

/** /ipoyear — how many IPOs each year and month, and how old today's listed companies are. */
internal object PrimaryYears : Feature {
    override val id = "ipoyear"
    override val usage = "/ipoyear"
    override val help = "IPOs per year and month on NSE, main board against SME, and when today's listed companies listed"
    override val group = Group.MARKET
    override val method = NSE_YEARS
    override val triggers = listOf(Regex("""(?i)\bipos? (per|by|each|every) (year|month)\b"""), Regex("""(?i)\bhow many ipos\b"""))
    override val visuals = listOf(
        Visual("groupbars", "IPOs per year by board", PRIMARY, "Compare the number of IPOs each year, main board against SME", "Whether this year is a heavy or light year for new issues",
            keywords = listOf("ipo", "yearly", "count", "sme", "main board", "history")),
        Visual("heatgrid", "IPO launches by month", PRIMARY, "See which months of each year were crowded with IPO openings", "Whether the current month is busy by its own history",
            keywords = listOf("ipo", "month", "seasonality", "busy", "calendar")),
        Visual("donut", "Listed companies by listing decade", PRIMARY, "See how much of today's NSE main board listed in each decade", "How much of the market is recent paper",
            keywords = listOf("listing", "decade", "companies", "nse", "age")),
        Visual("block:table", "IPOs by year", PRIMARY, "Read the yearly IPO counts by board for the last six years", "How this year's pace compares with earlier years"),
    )

    private val MONTHS = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

    override suspend fun run(arg: String, f: Fetch): String {
        val today = f.today
        val (book, listCsv) = coroutineScope {
            val a = async { PrimaryIssues.book(f) }; val b = async { runCatching { f.get(Sectors.equityListUrl()) }.getOrDefault("") }
            a.await() to b.await()
        }
        val launched = book.all.filter { it.opens != null && !it.opens.isAfter(today) }
        if (launched.size < 10) return Card.error("NSE's list of past issues could not be read just now. Try again in a minute.", "/ipoyear", "/ipopipe")
        val byYear = launched.groupBy { it.opens!!.year }
        val years = (today.year - 9..today.year).filter { it in byYear }
        val perYear = mapOf("unit" to "IPOs", "xLabel" to "Year opened", "series" to listOf("Main board", "SME board"),
            "items" to years.map { y -> mapOf("label" to y.toString(), "values" to listOf(byYear[y]!!.count { !it.sme }, byYear[y]!!.count { it.sme })) })
        val gridYears = years.takeLast(6)
        val cells = (1..12).map { m -> gridYears.map { y -> if (y == today.year && m > today.monthValue) null else byYear[y]!!.count { it.opens!!.monthValue == m } } }
        val grid = mapOf("rows" to MONTHS, "cols" to gridYears.map { it.toString() }, "cells" to cells, "min" to 0, "digits" to 0, "unit" to "IPOs opened in the month", "xLabel" to "Year", "yLabel" to "Month")
        val busiest = gridYears.indices.flatMap { c -> (0..11).mapNotNull { m -> cells[m][c]?.let { Triple(gridYears[c], m, it) } } }.maxBy { it.third }

        val decades = Regex("""\b\d{2}-[A-Z]{3}-(\d{4})\b""").findAll(listCsv).map { it.groupValues[1].toInt() / 10 * 10 }.groupingBy { it }.eachCount().toSortedMap()
        val companies = decades.values.sum()
        val recentShare = if (companies > 0) decades.filterKeys { it >= 2020 }.values.sum() * 100.0 / companies else null

        val thisYear = byYear[today.year].orEmpty(); val lastYear = byYear[today.year - 1].orEmpty()
        val lastToDate = lastYear.count { !it.opens!!.isAfter(today.minusYears(1)) }
        val c = Card("IPOs by year · NSE · to ${day(today)}", "blue")
            .headline("${today.year}: ${thisYear.size} IPOs so far", "$lastToDate by this date in ${today.year - 1} (${lastYear.size} in the full year) · main board ${thisYear.count { !it.sme }} · SME ${thisYear.count { it.sme }}", "blue")
            .viz("groupbars", 220, perYear, "Equity IPOs that opened for bids on NSE in each year, main board against SME. ${today.year} is the year so far.")
            .viz("heatgrid", 300, grid, "Number of IPOs that opened in each month (rows) of each year (columns). Brighter cells are busier months; months still to come are blank.")
        if (companies > 0) c.viz("donut", 190, mapOf("centre" to Fmt.amount(companies.toDouble()), "centreLabel" to "companies", "nameLabel" to "Decade", "valueLabel" to "Listed", "unit" to "",
            "items" to decades.map { (dec, n) -> mapOf("label" to "${dec}s", "value" to n) }),
            "Companies on NSE's main board today, by the decade of the listing date NSE records for them. It counts survivors only, and includes demergers and transfers as well as IPOs.")
        return c.table("By year", listOf("Year", "Main board", "SME", "All"), gridYears.reversed().map { y ->
                Card.TableRow(listOf(if (y == today.year) "$y so far" else y.toString(), byYear[y]!!.count { !it.sme }.toString(), byYear[y]!!.count { it.sme }.toString(), byYear[y]!!.size.toString()),
                    listOf("", "", "", "blue"), action = "/ipovintage $y", highlight = y == today.year) })
            .pills("/ipovintage ${today.year - 1}", "/ipopipe", "/ipogains", "/smeipo", "/listings")
            .sources("NSE")
            .json("IPOs opened on NSE in ${today.year} to ${day(today)}: ${thisYear.size} (${thisYear.count { !it.sme }} main board, ${thisYear.count { it.sme }} SME), against $lastToDate by the same date in ${today.year - 1} " +
                "and ${lastYear.size} in all of ${today.year - 1}. Busiest month of the last ${gridYears.size} years: ${MONTHS[busiest.second]} ${busiest.first} with ${busiest.third}." +
                (recentShare?.let { " Of ${Fmt.amount(companies.toDouble())} companies on NSE's main board, ${String.format(Locale.US, "%.0f%%", it)} have a listing date in the 2020s." } ?: ""))
    }
}

private const val NSE_YEARS = "Counts come from NSE's own issue lists, read by this phone: every IPO of shares (main board and SME) by the date it opened for bids; bonds, InvITs, REITs, " +
    "follow-on offers and withdrawn issues are left out. NSE's list is thin before 2016, so only the last ten years are drawn. The decade chart reads the listing date of every company in NSE's " +
    "main-board securities list (EQUITY_L): it counts companies still listed, and a listing date can be a demerger or a transfer as well as an IPO."

/** /ipovintage YEAR — how one year's IPOs have done since, on the phone's own split-adjusted price history. */
internal object PrimaryVintage : Feature {
    override val id = "ipovintage"
    override val usage = "/ipovintage 2025"
    override val help = "How one year's IPOs have done since listing: first-day pop against the return after it"
    override val group = Group.MARKET
    override val requires = "market"
    override val method = PAST_LIST + " Prices come from the NSE history on this phone, which is chained from NSE's adjusted previous close, so splits and bonuses are " +
        "already allowed for. An IPO is measured only if its first day in that history is its listing date. First-day move = first close ÷ issue price; move since = " +
        "latest close ÷ first close; the Nifty 50 comparison covers the same dates. Only shares liquid enough to be in the phone's history are covered, so most SME issues are not."
    override val triggers = listOf(Regex("""(?i)\bipo (vintage|class)( of)? (?<sym>20\d\d)\b"""), Regex("""(?i)\b(?<sym>20\d\d) ipos?\b"""))
    override val visuals = listOf(
        Visual("quadrant", "First-day pop vs return since", PRIMARY, "See whether a year's IPOs that popped on listing kept rising or faded afterwards", "Whether chasing a strong listing day has paid for that vintage",
            arg = "2025", keywords = listOf("ipo", "vintage", "listing pop", "faded", "class of")),
        Visual("dotplot", "Vintage returns by listing quarter", PRIMARY, "See each IPO of the year as a dot by its total change from issue price", "Which part of the year produced the better listings",
            arg = "2025", keywords = listOf("ipo", "vintage", "quarter", "issue price", "returns")),
        Visual("divbars", "Best and worst of the vintage", PRIMARY, "Rank a year's IPOs by their change from issue price to now", "Which names made or lost the most for allottees",
            arg = "2025", keywords = listOf("ipo", "winners", "losers", "vintage", "ranking")),
        Visual("block:verdict", "Vintage scorecard", PRIMARY, "Read how many of the year's IPOs are above issue price and beat the Nifty 50", "Whether that year's IPOs were worth holding", arg = "2025"),
    )

    private class Member(val issue: Issue, val pop: Double, val since: Double, val total: Double, val edge: Double?)
    private val QUARTERS = listOf("Jan–Mar", "Apr–Jun", "Jul–Sep", "Oct–Dec")

    override suspend fun run(arg: String, f: Fetch): String {
        val today = f.today
        val year = Regex("""\b(19|20)\d\d\b""").find(arg)?.value?.toInt() ?: (today.year - 1)
        val p = f.market(740) ?: return Card.error("Vintage returns are measured on the NSE price history kept on your phone. Run /data 3y to install it.", "/data 3y")
        val past = pastIssues(f)
        if (past.isEmpty()) return Card.error("NSE's list of past issues could not be read just now. Try again in a minute.", "/ipovintage $year", "/ipogains")
        val cohort = past.filter { it.ipoListing && it.listed!!.year == year && it.price != null }
        val nifty = f.indexHistory(listOf("Nifty 50"))["Nifty 50"].orEmpty()
        fun index(d: LocalDate) = nifty.lastOrNull { !it.date.isAfter(d) }?.close
        val members = cohort.mapNotNull { i ->
            val s = p.of(i.symbol) ?: return@mapNotNull null
            val a = p.adj[s]; val first = a.indexOfFirst { !it.isNaN() }; val last = a.indexOfLast { !it.isNaN() }
            if (first < 0 || p.dates[first] != i.listed) return@mapNotNull null
            val since = (a[last] / a[first] - 1.0) * 100
            val base = index(i.listed!!); val end = index(p.dates[last])
            Member(i, (a[first] / i.price!! - 1) * 100, since, (a[last] / i.price - 1) * 100, if (base != null && end != null && base > 0) since - (end / base - 1) * 100 else null)
        }
        if (members.isEmpty()) return Card.error(
            if (cohort.isEmpty()) "NSE lists no IPO that listed in $year." else "None of the ${cohort.size} IPOs listed in $year has its listing day in the price history on this phone, " +
                "which runs from ${PrimaryIssues.dayYear(p.dates.first())} to ${PrimaryIssues.dayYear(p.dates.last())}.", "/ipovintage ${p.dates.last().year - 1}", "/ipovintage ${p.dates.last().year}", "/data 3y")

        val sorted = members.sortedByDescending { it.total }
        val map = mapOf("xLabel" to "First-day move vs issue price", "yLabel" to "Move since first-day close", "xUnit" to "%", "yUnit" to "%", "xMid" to 0, "yMid" to 0,
            "quads" to listOf("Dipped, rose", "Popped, rose", "Dipped, fell", "Popped, faded"),
            "points" to members.map { m -> mapOf("label" to m.issue.symbol, "x" to round(m.pop, 1), "y" to round(m.since, 1),
                "note" to "Issue ${rupee(m.issue.price!!)} · listed ${day(m.issue.listed!!)} · ${N.pct(m.total)} vs issue") })
        val quarters = members.groupBy { (it.issue.listed!!.monthValue - 1) / 3 }.toSortedMap()
        val swarm = mapOf("scale" to "linear", "unit" to "%", "digits" to 1, "zero" to 0, "zeroLabel" to "Issue price", "clamp" to listOf(-100, 300), "markLabel" to "median", "valueLabel" to "Median",
            "xLabel" to "Change from issue price to now", "yLabel" to "Listed in", "legend" to sides(members.map { it.total }),
            "rows" to quarters.map { (q, rows) -> val mid = median(rows.map { it.total })
                mapOf("label" to "${QUARTERS[q]} $year", "value" to N.pct(mid), "tone" to N.tone(mid), "mark" to round(mid), "note" to listings(rows.size),
                    "dots" to rows.map { m -> mapOf("v" to round(m.total), "tone" to if (m.total >= 0) "up" else "down", "label" to m.issue.symbol,
                        "note" to "listed ${day(m.issue.listed!!)} · first day ${N.pct(m.pop)} · since ${N.pct(m.since)}") }) })
        val ranked = if (sorted.size > 12) sorted.take(6) + sorted.takeLast(6) else sorted
        val rank = mapOf("unit" to "", "digits" to 1, "xLabel" to "Change from issue price (%)", "yLabel" to "Listing", "legend" to listOf("Above issue", "Below issue"),
            "items" to ranked.map { m -> mapOf("label" to m.issue.symbol, "value" to round(m.total, 1),
                "note" to "first day ${N.pct(m.pop)}, since ${N.pct(m.since)}" + (m.edge?.let { ", ${N.pct(it).removeSuffix("%")} points vs Nifty 50" } ?: "")) })

        val above = members.count { it.total >= 0 }; val popped = members.count { it.pop > 0 }; val faded = members.count { it.pop > 0 && it.since < 0 }
        val judged = members.filter { it.edge != null }; val beat = judged.count { it.edge!! > 0 }
        val mid = median(members.map { it.total })
        val summary = "$above of ${members.size} IPOs of $year in your history trade at or above issue price; the median is ${N.pct(mid)} from issue. $popped closed their first day above issue" +
            (if (popped > 0) ", and $faded of those have since slipped below that first close" else "") + "." +
            (if (judged.isNotEmpty()) " $beat of ${judged.size} have beaten the Nifty 50 since their first close." else "")
        return Card("IPO class of $year · ${members.size} of ${cohort.size} listings · to ${day(p.dates.last())}", "blue")
            .headline("$above of ${members.size} above issue price", "median ${N.pct(mid)} from issue · best ${sorted.first().issue.symbol} ${N.pct(sorted.first().total)} · worst ${sorted.last().issue.symbol} ${N.pct(sorted.last().total)}", N.tone(mid))
            .viz("quadrant", 280, map, "Each IPO of $year: across, how its first day closed against issue price; up, how it has moved since that close. Bottom right popped and then gave it back.")
            .viz("dotplot", (96 + quarters.size * 40).coerceIn(180, 280), swarm, "One dot per IPO by its total change from issue price, grouped by listing quarter. The tick is the quarter's median; hollow markers at the right edge are beyond +300%.")
            .viz("divbars", (60 + ranked.size * 20).coerceIn(180, 320), rank, "Change from issue price to the latest close, in per cent" + (if (sorted.size > 12) ", the six best and six worst" else "") + ". Tap a bar for the first-day move and the gap to the Nifty 50.")
            .verdict("Class of $year", "$above of ${members.size} above issue", if (above * 2 >= members.size) "up" else "down", summary, listOfNotNull(
                Card.VerdictItem("Median from issue", N.pct(mid), N.tone(mid)),
                Card.VerdictItem("First day above issue", "$popped of ${members.size}", if (popped * 2 >= members.size) "up" else "down"),
                if (popped > 0) Card.VerdictItem("Popped, then faded", "$faded of $popped", if (faded * 2 > popped) "warn" else "") else null,
                if (judged.isNotEmpty()) Card.VerdictItem("Beat Nifty 50 since listing", "$beat of ${judged.size}", if (beat * 2 >= judged.size) "up" else "down") else null,
                Card.VerdictItem("Coverage", "${members.size} of ${cohort.size} listings", if (members.size * 2 < cohort.size) "warn" else "")))
            .pills(*listOfNotNull(if (year < today.year) "/ipovintage ${year + 1}" else null, "/ipovintage ${year - 1}", "/ipogains", "/quote ${sorted.first().issue.symbol}", "/ipoyear").toTypedArray())
            .sources("NSE", "NSE history on this phone")
            .json("IPO class of $year (${members.size} of the ${cohort.size} NSE listings that year are in the phone's price history, to ${PrimaryIssues.dayYear(p.dates.last())}): $summary " +
                "Best: ${sorted.first().issue.short} ${N.pct(sorted.first().total)} from issue; worst: ${sorted.last().issue.short} ${N.pct(sorted.last().total)}.")
    }
}

/** /smeipo — the SME board on its own: what is in play, how recent listings have done, and how thinly they trade. */
internal object PrimarySme : Feature {
    override val id = "smeipo"
    override val usage = "/smeipo"
    override val help = "SME IPOs on NSE: issues in play, recent listings against issue price, and how thinly they trade"
    override val group = Group.MARKET
    override val method = PAST_LIST + " Only SME-board issues are kept. Each SME IPO listed in the last 180 days is matched to NSE's latest full bhavcopy for its close, " +
        "traded value and number of trades; a share missing from that file did not trade that day and is counted, not plotted. " + ADJUSTED
    override val triggers = listOf(Regex("""(?i)\bsme (ipos?|issues?|listings?)\b"""))
    override val visuals = listOf(
        Visual("dotplot", "How thinly SME listings trade", PRIMARY, "See the last session's traded value of each recent SME listing, by time since listing", "Whether you could get out of an SME share after it lists",
            keywords = listOf("sme", "liquidity", "turnover", "exit", "ipo", "emerge")),
        Visual("divbars", "Best and worst SME listings", PRIMARY, "Rank recent SME IPOs by their change from issue price", "How wide the gap between SME winners and losers is",
            keywords = listOf("sme", "ipo", "gains", "issue price", "listing")),
        Visual("block:table", "Latest SME listings", PRIMARY, "Read each new SME listing with issue price, latest close and traded value", "Which SME listings are both up and tradable"),
    )

    private class Row(val issue: Issue, val quote: PrimaryIssues.Quote, val shares: Double) { val pct get() = (quote.close * shares / issue.price!! - 1) * 100 }
    private val AGES = listOf(30L to "Up to 30 days", 90L to "31–90 days", 180L to "91–180 days")
    private fun lakh(v: Double) = "₹" + PrimaryIssues.count(v * 1e5)

    override suspend fun run(arg: String, f: Fetch): String {
        val today = f.today
        val book = PrimaryIssues.book(f)
        val recent = PrimaryIssues.listings(book.past, today, 180).filter { it.sme && it.price != null }
        val play = book.inPlay(today).filter { it.sme }
        if (recent.isEmpty()) return Card.error("NSE's list of past issues could not be read just now, or no SME IPO listed in the last 180 days.", "/smeipo", "/ipopipe")
        val (asOf, quotes) = PrimaryIssues.quotes(f) ?: return Card.error("Couldn't read NSE's latest closing prices just now. Try again in a minute.", "/smeipo", "/ipopipe")
        val splits = PrimaryIssues.splits(f, today.minusDays(180)) ?: return Card.error(NO_ACTIONS, "/smeipo", "/ipopipe")
        val rows = recent.mapNotNull { i -> quotes[i.symbol]?.let { Row(i, it, PrimaryIssues.multiplied(splits, i, asOf)) } }
        if (rows.size < 3) return Card.error("Too few recent SME listings traded on ${day(asOf)} to compare them.", "/ipopipe", "/ipogains")
        val untraded = recent.size - rows.size

        val lanes = AGES.mapIndexedNotNull { k, (limit, label) ->
            val from = if (k == 0) -1L else AGES[k - 1].first
            rows.filter { ChronoUnit.DAYS.between(it.issue.listed, today) in (from + 1)..limit && it.quote.turnoverLakh > 0 }.takeIf { it.isNotEmpty() }?.let { label to it }
        }
        val thin = mapOf("scale" to "log", "unit" to "₹ L", "markLabel" to "median", "valueLabel" to "Median", "xLabel" to "Traded value on ${day(asOf)} (₹ lakh, log scale)", "yLabel" to "Since listing",
            "rows" to lanes.map { (label, rs) -> val mid = median(rs.map { it.quote.turnoverLakh })
                mapOf("label" to label, "value" to lakh(mid), "mark" to round(mid), "note" to listings(rs.size),
                    "dots" to rs.map { r -> mapOf("v" to r.quote.turnoverLakh, "tone" to "blue", "label" to r.issue.symbol, "note" to "${r.quote.trades} trades · ${N.pct(r.pct)} vs issue · listed ${day(r.issue.listed!!)}") }) })
        val sorted = rows.sortedByDescending { it.pct }
        val ends = if (sorted.size > 10) sorted.take(5) + sorted.takeLast(5) else sorted
        val rank = mapOf("unit" to "", "digits" to 1, "xLabel" to "Change from issue price (%)", "yLabel" to "SME listing", "legend" to listOf("Above issue", "Below issue"),
            "items" to ends.map { r -> mapOf("label" to r.issue.symbol, "value" to round(r.pct, 1), "note" to "${journey(r.issue, r.shares, r.quote.close)} · listed ${day(r.issue.listed!!)}") })

        val above = rows.count { it.pct >= 0 }; val mid = median(rows.map { it.pct }); val flow = median(rows.map { it.quote.turnoverLakh })
        val c = Card("SME IPOs · NSE · ${day(asOf)}", "violet")
            .headline("$above of ${rows.size} recent SME IPOs trade at or above issue price", listOfNotNull("median ${N.pct(mid)}", "median traded value ${lakh(flow)}",
                if (untraded > 0) "$untraded had no trade" else null, if (play.isNotEmpty()) "${play.size} in play" else null).joinToString(" · "), N.tone(mid))
            .viz("dotplot", (100 + lanes.size * 44).coerceIn(180, 260), thin, "One dot per SME IPO of the last 180 days: the value of its shares traded in the last session, grouped by how long ago it listed. The tick is the median.")
            .viz("divbars", (60 + ends.size * 21).coerceIn(180, 290), rank, "Change from issue price to the latest close, in per cent" + (if (sorted.size > 10) ", the five best and five worst" else "") + " of the last 180 days' SME listings.")
            .table("Latest SME listings", listOf("Listing", "Listed", "Issue → now", "Change", "Traded"), rows.take(8).map { r ->
                Card.TableRow(listOf(r.issue.symbol, day(r.issue.listed!!), "${rupee(r.issue.price!! / r.shares)} → ${rupee(r.quote.close)}", N.pct(r.pct), lakh(r.quote.turnoverLakh)),
                    listOf("", "", "", N.tone(r.pct), if (r.quote.turnoverLakh < 10) "warn" else ""), action = "/quote ${r.issue.symbol}") })
        if (play.isNotEmpty()) c.rows("SME issues in play", play.sortedBy { it.opens ?: LocalDate.MAX }.take(8).map { i ->
            val st = i.stage(today)
            Card.Row(i.short, listOfNotNull(st.label, if (i.opens != null && i.closes != null) "${day(i.opens)} – ${day(i.closes)}" else null, i.band).joinToString(" · "),
                i.times?.let { PrimaryIssues.times(it) } ?: i.bookCr?.let { N.cr(it) }.orEmpty(), if (st == Stage.OPEN) "blue" else "", action = if (st == Stage.UPCOMING) "" else "/ipodemand ${i.symbol}") })
        return c.note("SME shares trade in fixed lots and often in a handful of trades a day: a quoted gain may not be a price you can sell at. $ADJUSTED")
            .pills("/ipogains", "/ipopipe", "/listings", "/quote ${sorted.first().issue.symbol}", "/ipoyear")
            .sources("NSE")
            .json("SME IPOs on NSE listed in the last 180 days: $above of ${rows.size} that traded on ${PrimaryIssues.dayYear(asOf)} are at or above issue price, median ${N.pct(mid)}. " +
                "Median traded value that day was ${lakh(flow)}" + (if (untraded > 0) "; $untraded more did not trade at all" else "") + ". Best: ${sorted.first().issue.short} ${N.pct(sorted.first().pct)}; " +
                "worst: ${sorted.last().issue.short} ${N.pct(sorted.last().pct)}. ${play.size} SME issues are upcoming, open or awaiting listing.")
    }
}
