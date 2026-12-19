package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.GmpData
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
import com.quantonedge.app.ai.term.packs.PrimaryIssues.round
import com.quantonedge.app.ai.term.packs.PrimaryIssues.times
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.TextStyle
import java.util.Locale

/** The primary market: what is coming, who is bidding, how big the issues are, and how listings have done. */
object PrimaryMarketPack : Pack {
    override val name = "Primary market"
    override val features: List<Feature> = listOf(PrimaryPipe, PrimaryDemand, PrimarySize, PrimaryCalendar, PrimaryListings, PrimaryGains, PrimaryYears, PrimaryVintage, PrimarySme)
}

private const val NSE_LISTS = "NSE's own issue lists, read by this phone: issues open now, forthcoming issues, and every past issue with its final price and listing date. " +
    "Only IPOs of shares are counted (main board and SME); bonds, InvITs, REITs, follow-on offers and withdrawn issues are left out."

private fun window(i: Issue) = when {
    i.opens == null || i.closes == null -> "—"
    i.opens.month == i.closes.month -> "${i.opens.dayOfMonth}–${day(i.closes)}"
    else -> "${day(i.opens)} – ${day(i.closes)}"
}

/** /ipopipe — the pipeline by stage, how much is on offer, and whether issuance is speeding up. */
internal object PrimaryPipe : Feature {
    override val id = "ipopipe"
    override val usage = "/ipopipe"
    override val help = "IPO pipeline: issues upcoming, open, awaiting listing and just listed, with book size and monthly pace"
    override val group = Group.MARKET
    override val method = NSE_LISTS + " An issue is upcoming before its opening date, open until its closing date, then awaiting listing (shown for three weeks) until NSE " +
        "publishes a listing date. Book size = shares on offer × the top of the price band; NSE's share count leaves out the anchor portion. " +
        "Bids so far = that book × the times-subscribed figure NSE shows across both exchanges. The monthly chart counts issues by the month they opened."
    override val triggers = listOf(Regex("""(?i)\bipo (pipeline|funnel)\b"""))
    override val visuals = listOf(
        Visual("funnel", "IPO pipeline by stage", PRIMARY, "See how many issues are upcoming, open, awaiting listing and freshly listed", "Whether the primary market is crowded right now",
            keywords = listOf("ipo", "pipeline", "upcoming", "open", "listing", "primary")),
        Visual("groupbars", "IPOs opened each month", PRIMARY, "Compare this month's issue count with the eight before it, main board against SME", "Whether issuance is speeding up or drying up",
            keywords = listOf("ipo", "monthly", "issuance", "sme", "pace")),
        Visual("block:table", "Issues in play", PRIMARY, "Read each open and upcoming issue with its bid window, band and book", "Which issue to look at first"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val today = f.today
        val book = PrimaryIssues.book(f)
        val play = book.inPlay(today); val listed = PrimaryIssues.listings(book.past, today, 30)
        if (play.isEmpty() && listed.isEmpty()) return Card.error("Couldn't read NSE's IPO lists just now. Try again in a minute.", "/ipopipe", "/ipo")
        val upcoming = play.filter { it.stage(today) == Stage.UPCOMING }.sortedBy { it.opens ?: LocalDate.MAX }
        val open = play.filter { it.stage(today) == Stage.OPEN }.sortedBy { it.closes }
        val waiting = play.filter { it.stage(today) == Stage.WAITING }.sortedByDescending { it.closes }
        fun offer(rows: List<Issue>) = rows.mapNotNull { it.bookCr }.sum()
        fun onOffer(rows: List<Issue>) = offer(rows).takeIf { it > 0 }?.let { N.cr(it) + " on offer" }.orEmpty()
        val bidCr = open.sumOf { (it.bookCr ?: 0.0) * (it.times ?: 0.0) }
        fun stage(label: String, rows: List<Issue>, note: String) = mapOf("label" to label, "value" to rows.size, "parts" to listOf(rows.count { !it.sme }, rows.count { it.sme }), "note" to note)
        val funnel = mapOf("unit" to "issues", "parts" to listOf(listOf("Main board", "blue"), listOf("SME board", "green")), "stages" to listOf(
            stage("Upcoming", upcoming, onOffer(upcoming)),
            stage("Open for bids", open, onOffer(open) + if (bidCr > 0) ", ${N.cr(bidCr)} bid" else ""),
            stage("Awaiting listing", waiting, waiting.lastOrNull()?.closes?.let { "closed since ${day(it)}" }.orEmpty()),
            stage("Listed, 30 days", listed, listed.lastOrNull()?.listed?.let { "since ${day(it)}" }.orEmpty())))

        val months = (8 downTo 0).map { YearMonth.from(today).minusMonths(it.toLong()) }
        val launched = book.all.filter { it.opens != null && !it.opens.isAfter(today) }
        val counts = months.map { m -> launched.filter { YearMonth.from(it.opens!!) == m } }
        val monthly = months.indices.map { k -> mapOf("label" to months[k].month.getDisplayName(TextStyle.SHORT, Locale.ENGLISH), "values" to listOf(counts[k].count { !it.sme }, counts[k].count { it.sme })) }
        val thisMonth = counts.last().size; val lastMonth = counts[counts.size - 2].size

        val c = Card("IPO pipeline · NSE · ${day(today)}", "blue")
            .headline("${open.size} open · ${upcoming.size} upcoming · ${waiting.size} awaiting listing",
                listOfNotNull(onOffer(open).takeIf { it.isNotEmpty() }?.let { "$it in open books" }, if (bidCr > 0) "${N.cr(bidCr)} bid so far" else null, "${listed.size} listed in 30 days").joinToString(" · "), "blue")
            .viz("funnel", 250, funnel, "Issues at each stage today; bar width = number of issues, split into main board and SME. A stage is a count, not a conversion rate. Book size is shares on offer × top of the band, anchor excluded.")
        val bidding = open.filter { it.times != null }.sortedByDescending { it.times }
        if (bidding.isNotEmpty()) c.viz("subscribe", 62 + bidding.size * 36, mapOf("xLabel" to "Times the shares on offer have been bid for", "items" to bidding.map {
            mapOf("label" to it.short, "times" to round(it.times!!), "sub" to listOfNotNull(it.closes?.let { d -> "closes ${day(d)}" }, it.bookCr?.let(N::cr)).joinToString(" · ")) }),
            "Open issues by total subscription so far (NSE and BSE bids together). The tick on each bar is 1×: every share on offer has a bid.")
        c.viz("groupbars", 220, mapOf("unit" to "issues", "xLabel" to "Month opened", "series" to listOf("Main board", "SME board"), "items" to monthly),
            "Issues that opened for bids in each of the last nine months (${months.first().month.getDisplayName(TextStyle.SHORT, Locale.ENGLISH)} ${months.first().year} to now), main board against SME. The latest month is still running.")
        val rows = (open + upcoming + waiting).take(12).map { i ->
            val st = i.stage(today)
            Card.TableRow(listOf(i.short.take(24) + if (i.sme) " · SME" else "", window(i), i.band, when (st) {
                Stage.OPEN -> listOfNotNull(i.bookCr?.let(N::cr), i.times?.let(PrimaryIssues::times)).joinToString(" · ").ifEmpty { "Open" }
                Stage.UPCOMING -> listOfNotNull("Upcoming", i.bookCr?.let(N::cr)).joinToString(" · ")
                else -> "Awaiting listing"
            }), listOf("", if (st == Stage.OPEN) "blue" else "", "", if (st == Stage.OPEN && (i.times ?: 0.0) >= 1) "up" else ""),
                action = if (st == Stage.UPCOMING) "" else "/ipodemand ${i.symbol}", highlight = st == Stage.OPEN)
        }
        return c.table("In play (tap for the bids)", listOf("Issue", "Bids open", "Band", "Book · times bid"), rows)
            .pills("/ipodemand", "/ipocal", "/iposize", "/listings", "/ipo")
            .sources("NSE")
            .json("IPO pipeline on NSE, ${PrimaryIssues.dayYear(today)}: ${upcoming.size} upcoming" + onOffer(upcoming).let { if (it.isEmpty()) "" else " ($it)" } +
                ", ${open.size} open" + onOffer(open).let { if (it.isEmpty()) "" else " ($it at the top of the band, anchor excluded" + (if (bidCr > 0) "; ${N.cr(bidCr)} bid so far" else "") + ")" } +
                ", ${waiting.size} closed and awaiting listing, ${listed.size} listed in the last 30 days. $thisMonth issues have opened this month against $lastMonth last month.")
    }
}

/** /ipodemand [symbol] — who is bidding for an issue, category by category. */
internal object PrimaryDemand : Feature {
    override val id = "ipodemand"
    override val usage = "/ipodemand [symbol]"
    override val help = "IPO subscription by investor category: institutions, non-institutional, retail and employees"
    override val group = Group.MARKET
    override val method = "NSE's bid details for one issue, read by this phone. Main-board issues: the consolidated NSE + BSE table of shares reserved and shares bid for in " +
        "each category; times subscribed = bid ÷ reserved. SME issues: NSE publishes bids by category but not the reserved quantities, so only the whole issue has a multiple. " +
        "With no symbol it picks the most subscribed open issue, or the issue that closed most recently. Bids can be withdrawn or rejected; this is not the allotment."
    override val triggers = listOf(Regex("""(?i)\b(ipo|issue) (subscription|demand)\b"""), Regex("""(?i)\b(qib|nii|hni) (subscription|portion|quota|bids)\b"""))
    override val visuals = listOf(
        Visual("subscribe", "Subscription by investor category", PRIMARY, "See how many times each category's quota of an IPO has been bid for", "Whether institutions or retail are driving the demand",
            keywords = listOf("subscription", "qib", "nii", "retail", "oversubscribed", "ipo", "demand")),
        Visual("donut", "Who placed the bids", PRIMARY, "See which investor types account for the shares bid in an IPO", "Whether the book rests on funds, wealthy individuals or retail",
            keywords = listOf("bids", "fii", "mutual funds", "retail", "ipo", "investors")),
        Visual("block:table", "Shares on offer and bid for", PRIMARY, "Read the exact shares reserved and bid for in each category", "How far each category is from full subscription"),
    )

    private val CATEGORY = mapOf("1" to "Institutions (QIB)", "2" to "Non-institutional", "2.1" to "· above ₹10 lakh", "2.2" to "· ₹2–10 lakh", "3" to "Retail", "4" to "Employees")
    private val BIDDER = mapOf("1" to "Institutions", "1(a)" to "Foreign (FIIs)", "1(b)" to "Banks, insurers", "1(c)" to "Mutual funds", "1(d)" to "Other QIBs",
        "2" to "Non-institutional", "3" to "Retail", "4" to "Employees")
    private val COLOUR = mapOf("1" to "blue", "1(a)" to "blue", "1(b)" to "pink", "1(c)" to "violet", "1(d)" to "muted", "2" to "saffron", "3" to "green", "4" to "pink")

    override suspend fun run(arg: String, f: Fetch): String {
        val today = f.today
        val want = arg.trim().removePrefix("@").trim()
        fun match(list: List<Issue>) = list.firstOrNull { it.symbol.equals(want, true) } ?: list.firstOrNull { want.length >= 3 && it.name.contains(want, true) }
        val live = PrimaryIssues.book(f, past = false).live
        val open = live.filter { it.stage(today) == Stage.OPEN }
        var issue = if (want.isEmpty()) open.filter { (it.times ?: 0.0) > 0 }.maxByOrNull { it.times!! } else match(live)
        if (issue == null) {
            val past = PrimaryIssues.parsePast(runCatching { f.nse("public-past-issues") }.getOrDefault(""))
            issue = if (want.isEmpty()) past.filter { it.closes != null && !it.closes.isAfter(today) }.maxByOrNull { it.closes!! } else match(past)
        }
        if (issue == null) return if (want.isEmpty()) Card.error("Couldn't read NSE's IPO lists just now. Try again in a minute.", "/ipodemand", "/ipopipe")
            else Card.error("No IPO matching \"$want\" is on NSE's issue lists. Use the symbol NSE gives the issue.", "/ipopipe", "/ipocal")
        if (issue.stage(today) == Stage.UPCOMING) return Card.error("${issue.short} opens for bids on ${issue.opens?.let(PrimaryIssues::day) ?: "a date NSE has not set"}; there are no bids to show yet.", "/ipocal", "/ipopipe")
        val detail = PrimaryIssues.parseDetail(runCatching { f.nse(PrimaryIssues.detailPath(issue)) }.getOrDefault(""), issue.sme)?.takeIf { it.bid > 0 }
            ?: return Card.error("NSE shows no bids for ${issue.short} yet.", "/ipopipe", "/ipocal")

        fun both(bid: Double, offered: Double?) = PrimaryIssues.count(bid) + " bid" + (offered?.let { " · " + PrimaryIssues.count(it) + " on offer" } ?: "")
        val quota = detail.cats.filter { it.offered != null && Regex("""\d+(\.\d+)?""").matches(it.key) }
        val meter = quota.map { mapOf("label" to (CATEGORY[it.key] ?: it.name.take(22)), "times" to round(it.times ?: (it.bid / it.offered!!)), "sub" to both(it.bid, it.offered)) } +
            listOfNotNull(detail.times?.let { mapOf("label" to "Whole issue", "times" to round(it), "sub" to both(detail.bid, detail.offered), "bold" to true) })
        if (meter.isEmpty()) return Card.error("NSE has not published the shares on offer for ${issue.short}, so a subscription multiple cannot be worked out.", "/ipopipe")

        val split = detail.cats.any { it.key.startsWith("1(") && it.bid > 0 }
        val bidders = detail.cats.filter { c -> c.bid > 0 && (if (split) c.key.startsWith("1(") else c.key == "1") || (c.bid > 0 && c.key != "1" && c.key.all(Char::isDigit)) }
        val lakh = detail.bid >= 1e7
        val who = bidders.map { mapOf("label" to (BIDDER[it.key]?.let { n -> if (issue.sme && it.key == "3") "Individuals" else n } ?: it.name.take(22)),
            "value" to round(it.bid / if (lakh) 1e5 else 1e3, 1), "color" to (COLOUR[it.key] ?: "muted")) }
        val top = bidders.maxByOrNull { it.bid }

        val heads = quota.filter { !it.key.contains('.') }.sortedByDescending { it.times ?: 0.0 }
        val closes = issue.closes?.let { if (it.isBefore(today)) "closed ${day(it)}" else "closes ${day(it)}" }
        val total = detail.times
        val prices = detail.atPrice.filter { it.first.toDoubleOrNull() != null }
        val cutOff = detail.atPrice.firstOrNull { it.first.startsWith("Cut", true) }?.second ?: 0.0
        val atTop = if (prices.size >= 2) (cutOff + prices.maxBy { it.first.toDouble() }.second) / (prices.sumOf { it.second } + cutOff) * 100 else null

        val c = Card("${issue.symbol} · IPO demand" + (closes?.let { " · $it" } ?: ""), "blue")
            .headline("${issue.short}: " + (total?.let { "${times(it)} subscribed" } ?: "${PrimaryIssues.count(detail.bid)} shares bid"),
                (heads.take(4).joinToString(" · ") { "${(CATEGORY[it.key] ?: it.name).substringBefore(" (")} ${times(it.times ?: 0.0)}" }.ifEmpty { "${issue.board} issue: NSE gives one multiple for the whole issue" }) +
                    detail.asOf.takeIf { it.isNotBlank() }?.let { " · $it" }.orEmpty(), if ((total ?: 0.0) >= 1) "up" else "warn")
            .viz("subscribe", 64 + meter.size * 36, mapOf("xLabel" to "Times the shares on offer were bid for", "items" to meter),
                "Each bar is shares bid ÷ shares reserved for that category" + (if (issue.sme) " (NSE publishes no category quotas for SME issues, so only the whole issue is shown)" else ", NSE and BSE bids together") +
                    ". The tick on each bar is 1×: the quota is fully bid.")
        if (who.isNotEmpty()) c.viz("donut", 210, mapOf("centre" to (total?.let(PrimaryIssues::times) ?: PrimaryIssues.count(detail.bid)), "centreLabel" to if (total != null) "subscribed" else "shares bid",
            "nameLabel" to "Who", "valueLabel" to if (lakh) "Lakh shares" else "'000 shares", "unit" to "", "items" to who),
            "Shares bid for, by who placed the bid. A category can be small here and still be oversubscribed: its quota may be small.")
        c.stats(*listOfNotNull("Price band" to issue.band, (detail.info["Bid Lot"] ?: detail.info["Lot Size"])?.let { "Lot" to it.substringBefore(" Equity").trim() + " shares" },
            "Bidding" to window(issue), atTop?.let { "At cut-off or top of band" to String.format(Locale.US, "%.1f%%", it) }).toTypedArray())
        val table = (quota.map { Triple(CATEGORY[it.key] ?: it.name.take(26), it, it.times ?: (it.bid / it.offered!!)) }).map { (label, cat, t) ->
            Card.TableRow(listOf(label, PrimaryIssues.count(cat.offered!!), PrimaryIssues.count(cat.bid), times(t)), listOf("", "", "", if (t >= 1) "up" else "warn"))
        } + listOfNotNull(total?.let { Card.TableRow(listOf("Whole issue", PrimaryIssues.count(detail.offered!!), PrimaryIssues.count(detail.bid), times(it)), listOf("", "", "", if (it >= 1) "up" else "warn"), highlight = true) })
        if (quota.isNotEmpty()) c.table("Shares on offer and bid for", listOf("Category", "On offer", "Bid for", "Times"), table)
        else c.table("Shares bid for, by bidder", listOf("Bidder", "Bid for", "Share of bids"), bidders.map {
            Card.TableRow(listOf(BIDDER[it.key]?.let { n -> if (it.key == "3") "Individuals" else n } ?: it.name.take(26), PrimaryIssues.count(it.bid), String.format(Locale.US, "%.1f%%", it.bid / bidders.sumOf { b -> b.bid } * 100))) })
        val others = open.filter { it.symbol != issue.symbol }
        if (others.isNotEmpty()) c.rows("Also open", others.sortedByDescending { it.times ?: 0.0 }.map {
            Card.Row(it.short, listOfNotNull(it.board, it.closes?.let { d -> "closes ${day(d)}" }, it.band).joinToString(" · "), it.times?.let(PrimaryIssues::times).orEmpty(), if ((it.times ?: 0.0) >= 1) "up" else "warn", action = "/ipodemand ${it.symbol}") })
        return c.note("Bids are not allotment: they can be withdrawn or rejected until the issue closes, and the final figures come with the basis of allotment.")
            .pills(*(others.take(1).map { "/ipodemand ${it.symbol}" } + listOf("/gmp ${issue.short}", "/ipopipe", "/ipocal", "/iposize")).toTypedArray())
            .sources("NSE")
            .json("${issue.short} (${issue.symbol}, ${issue.board}) IPO: " + (total?.let { "subscribed ${times(it)} overall" } ?: "${PrimaryIssues.count(detail.bid)} shares bid") +
                heads.joinToString("") { ", ${(CATEGORY[it.key] ?: it.name).substringBefore(" (").lowercase()} ${times(it.times ?: 0.0)}" } +
                " (${PrimaryIssues.count(detail.bid)} shares bid" + (detail.offered?.let { " for ${PrimaryIssues.count(it)} on offer" } ?: "") + ")" +
                (top?.let { ". Largest block of bids: ${(BIDDER[it.key] ?: it.name).lowercase()}, ${String.format(Locale.US, "%.0f%%", it.bid / bidders.sumOf { b -> b.bid } * 100)} of shares bid" } ?: "") +
                ". Price band ${issue.band}" + (closes?.let { ", $it" } ?: "") + ". Source: NSE" + detail.asOf.takeIf { it.isNotBlank() }?.let { ", $it" }.orEmpty() + ".")
    }
}

/** /iposize — how big the issues around now are, main board against SME, and where the money being raised sits. */
internal object PrimarySize : Feature {
    override val id = "iposize"
    override val usage = "/iposize"
    override val help = "IPO sizes in ₹ crore: every recent and upcoming issue as a dot, main board against SME"
    override val group = Group.MARKET
    override val method = "Issue sizes as listed by ${GmpData.NAME}'s public IPO table (total issue in ₹ crore, anchor portion included; main board, NSE SME and BSE SME), " +
        "read by this phone. It covers share issues from the last few weeks and those announced; InvITs and REITs are left out. Stage comes from the table's open, close and listing dates; Closed means bidding is over and the share is not yet listed. " +
        "The tracker is not an exchange: check the offer document for the final size."
    override val triggers = listOf(Regex("""(?i)\b(ipo|issue) sizes?\b"""))
    override val visuals = listOf(
        Visual("dotplot", "Issue sizes, main board vs SME", PRIMARY, "See every recent and upcoming IPO placed by size on one scale", "How large an issue is next to its peers",
            keywords = listOf("ipo", "size", "crore", "sme", "main board", "largest")),
        Visual("donut", "Money being raised, by stage", PRIMARY, "See how much paper is upcoming, open, awaiting listing or just listed", "How much supply the market still has to absorb",
            keywords = listOf("ipo", "supply", "raise", "upcoming", "money")),
        Visual("block:table", "Largest issues", PRIMARY, "Read the biggest issues with their size, stage and subscription", "Which large issues set the tone for the rest"),
    )

    private val STAGES = listOf("Upcoming" to "saffron", "Open now" to "blue", "Closed" to "violet", "Listed" to "muted")
    private val TRUST = Regex("""(?i)\b(InvIT|REIT)\b""")
    private fun stageOf(g: GmpData.Gmp, today: LocalDate) = when (g.stage(today)) { "Upcoming" -> STAGES[0]; "Open for bids" -> STAGES[1]; "Listed" -> STAGES[3]; else -> STAGES[2] }

    override suspend fun run(arg: String, f: Fetch): String {
        val today = f.today
        val sized = runCatching { GmpData.parseList(f.get(GmpData.LIST_URL), today) }.getOrDefault(emptyList()).filter { !TRUST.containsMatchIn(it.name) }.mapNotNull { g ->
            Regex("""([\d,]+(?:\.\d+)?)\s*Cr""").find(g.size)?.groupValues?.get(1)?.replace(",", "")?.toDoubleOrNull()?.takeIf { it > 0 }?.let { g to it } }
        if (sized.size < 3) return Card.error("Couldn't read issue sizes from ${GmpData.NAME} just now. NSE's own pipeline is on /ipopipe.", "/ipopipe", "/iposize")
        fun note(g: GmpData.Gmp) = listOfNotNull(stageOf(g, today).first, g.subscribed.takeIf { it.isNotBlank() }?.let { "bid $it" }, g.price?.let { PrimaryIssues.rupee(it) + " a share" },
            if (g.opens != null && g.closes != null) "${day(g.opens)} – ${day(g.closes)}" else null).joinToString(" · ")
        val lanes = listOf("Main board" to sized.filter { it.first.board != "SME" }, "SME board" to sized.filter { it.first.board == "SME" }).filter { it.second.isNotEmpty() }
        val medians = lanes.associate { it.first to PrimaryIssues.median(it.second.map { p -> p.second }) }
        val dots = mapOf("scale" to "log", "unit" to "₹ Cr", "xLabel" to "Issue size (₹ crore, log scale)", "yLabel" to "Board", "markLabel" to "median", "valueLabel" to "Median",
            "legend" to STAGES.filter { st -> sized.any { stageOf(it.first, today) == st } }.map { listOf(it.first, it.second) },
            "rows" to lanes.map { (lane, rows) -> mapOf("label" to lane, "value" to N.cr(medians[lane]!!), "mark" to medians[lane], "note" to "${rows.size} issue" + if (rows.size == 1) "" else "s",
                "dots" to rows.map { (g, cr) -> mapOf("v" to cr, "label" to g.name, "note" to note(g), "tone" to stageOf(g, today).second) }) })
        val total = sized.sumOf { it.second }
        val byStage = STAGES.mapNotNull { st -> sized.filter { stageOf(it.first, today) == st }.takeIf { it.isNotEmpty() }?.let { st to it } }
        val donut = mapOf("centre" to N.cr(total), "centreLabel" to "${sized.size} issues", "nameLabel" to "Stage", "valueLabel" to "Size", "unit" to "₹ Cr",
            "items" to byStage.map { (st, rows) -> mapOf("label" to st.first, "value" to round(rows.sumOf { it.second }, 0), "color" to st.second) })
        val big = sized.sortedByDescending { it.second }
        val ahead = byStage.filter { it.first.first != "Listed" }.sumOf { p -> p.second.sumOf { it.second } }
        return Card("IPO sizes · ${sized.size} issues · ${day(today)}", "blue")
            .headline("${N.cr(total)} across ${sized.size} issues", lanes.joinToString(" · ") { "${it.first}: ${it.second.size}, median ${N.cr(medians[it.first]!!)}" } + " · largest ${big.first().first.name} ${N.cr(big.first().second)}", "blue")
            .viz("dotplot", 210, dots, "Each dot is one issue placed by its size; colour is its stage (Closed = bidding over, not yet listed), the tick is the board's median. The scale is logarithmic: each gridline is ten times the one before.")
            .viz("donut", 190, donut, "Total issue size by stage (" + byStage.joinToString(", ") { "${it.second.size} ${it.first.first.lowercase()}" } + "). Upcoming, open and closed-but-unlisted money is supply the market has yet to absorb.")
            .table("Largest issues", listOf("Issue", "Board", "Size", "Stage · bids"), big.take(8).map { (g, cr) ->
                Card.TableRow(listOf(g.name.take(26), g.board, N.cr(cr), listOfNotNull(stageOf(g, today).first, g.subscribed.takeIf { it.isNotBlank() }).joinToString(" · ")),
                    listOf("", "", "blue", ""), action = "/gmp ${g.name}") })
            .pills("/ipopipe", "/ipodemand", "/ipocal", "/gmp ${big.first().first.name}", "/ipogains")
            .sources(GmpData.NAME)
            .json("IPO sizes on ${GmpData.NAME}'s table (${PrimaryIssues.dayYear(today)}): ${sized.size} issues worth ${N.cr(total)} in all, of which ${N.cr(ahead)} is upcoming, open or awaiting listing. " +
                lanes.joinToString("; ") { "${it.first}: ${it.second.size} issues, median ${N.cr(medians[it.first]!!)}" } + ". Largest: " +
                big.take(3).joinToString(", ") { "${it.first.name} ${N.cr(it.second)}" } + ".")
    }
}

/** /ipocal — bid windows, allotment and listing dates of every issue in play, and how crowded each day is. */
internal object PrimaryCalendar : Feature {
    override val id = "ipocal"
    override val usage = "/ipocal"
    override val help = "IPO calendar: bid windows, allotment and listing dates of the issues in play, day by day"
    override val group = Group.MARKET
    override val method = NSE_LISTS + " Bid windows and past listing dates are NSE's. Allotment and expected listing dates of issues not yet listed are matched by company name " +
        "from ${GmpData.NAME}'s public IPO table when it can be read, and can change. The day grid counts openings, closings and listings on each date."
    override val triggers = listOf(Regex("""(?i)\bipo (calendar|dates|schedule|timetable)\b"""))
    override val visuals = listOf(
        Visual("dotplot", "Bid windows and listing dates", PRIMARY, "See when each issue opens, closes, allots and lists on one date line", "Which windows overlap and when blocked money comes back",
            keywords = listOf("ipo", "calendar", "dates", "allotment", "listing", "window")),
        Visual("heatgrid", "IPO events per day", PRIMARY, "See how many issues open, close and list on each trading day ahead", "Which days are crowded with listings or closings",
            keywords = listOf("ipo", "calendar", "busy", "days", "listing")),
        Visual("block:table", "IPO dates", PRIMARY, "Read each issue's bidding, allotment and listing dates in one row", "What to act on this week and by when"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val today = f.today
        val book = PrimaryIssues.book(f)
        val issues = (book.inPlay(today) + PrimaryIssues.listings(book.past, today, 7)).filter { it.opens != null && it.closes != null }.distinctBy { it.symbol }
            .sortedWith(compareBy({ it.opens }, { it.closes })).takeLast(12)
        if (issues.isEmpty()) return Card.error("NSE lists no issue that is upcoming, open, awaiting listing or listed this week (or its lists could not be read).", "/ipocal", "/ipopipe")
        val tracker = runCatching { GmpData.parseList(f.get(GmpData.LIST_URL), today) }.getOrDefault(emptyList())
        class Dates(val issue: Issue, val stage: Stage, val allot: LocalDate?, val lists: LocalDate?)
        val rows = issues.map { i -> val g = if (i.listed == null) GmpData.find(tracker, i.name) else null
            Dates(i, i.stage(today), g?.allotment?.takeIf { it >= i.closes!! }, i.listed ?: g?.listing?.takeIf { it > i.closes!! }) }
        val fromTracker = rows.any { it.issue.listed == null && (it.allot != null || it.lists != null) }
        val tone = mapOf(Stage.UPCOMING to "saffron", Stage.OPEN to "blue", Stage.WAITING to "muted", Stage.LISTED to "muted")
        val line = mapOf("scale" to "time", "today" to today.toString(), "xLabel" to "Date", "yLabel" to "Issue",
            "legend" to listOfNotNull(listOf("Bids open", "blue"), listOf("Upcoming", "saffron"), listOf("Closed", "muted"), if (rows.any { it.allot != null }) listOf("Allotment", "violet") else null,
                if (rows.any { it.lists != null }) listOf("Listing", "green") else null).filter { e -> e[1] !in tone.values || rows.any { tone[it.stage] == e[1] } },
            "rows" to rows.map { r -> mapOf("label" to r.issue.short, "from" to r.issue.opens.toString(), "to" to r.issue.closes.toString(), "tone" to tone[r.stage],
                "note" to "${r.issue.board} · bids ${window(r.issue)} · ${r.stage.label.lowercase()}",
                "dots" to listOfNotNull(r.allot?.let { mapOf("v" to it.toString(), "tone" to "violet", "label" to "${r.issue.short} · allotment") },
                    r.lists?.let { mapOf("v" to it.toString(), "tone" to "green", "label" to r.issue.short + if (r.stage == Stage.LISTED) " · listed" else " · expected listing") })) })
        val kinds = listOf("Opens" to rows.map { it.issue.opens!! }, "Closes" to rows.map { it.issue.closes!! }, "Lists" to rows.mapNotNull { it.lists })
        val days = (-2L..11L).map { today.plusDays(it) }.filter { d -> d.dayOfWeek.value <= 5 || kinds.any { d in it.second } }.take(8)
        val grid = mapOf("rows" to kinds.map { it.first }, "cols" to days.map(PrimaryIssues::day), "cells" to kinds.map { k -> days.map { d -> k.second.count { it == d }.takeIf { it > 0 } } },
            "min" to 0, "digits" to 0, "unit" to "issues on that day", "xLabel" to "Trading day", "yLabel" to "Event")
        val week = today..today.plusDays(7)
        val opening = rows.filter { it.issue.opens!! in week && it.issue.opens > today }; val closing = rows.filter { it.issue.closes!! in week }; val listing = rows.filter { it.lists != null && it.lists in week }
        fun next(label: String, list: List<Dates>, cut: Int = 60, at: (Dates) -> LocalDate) = list.minOfOrNull(at)?.let { d -> "$label ${day(d)}: " + list.filter { at(it) == d }.joinToString(", ") { it.issue.short.take(cut) } }
        val c = Card("IPO calendar · ${day(today)}", "blue")
            .headline("Next 7 days: ${opening.size} open · ${closing.size} close · ${listing.size} list",
                listOfNotNull(next("Closes", closing, 22) { it.issue.closes!! }, next("Lists", listing, 22) { it.lists!! }, next("Opens", opening, 22) { it.issue.opens!! }).take(2).joinToString(" · ").ifEmpty { "No opening, closing or listing is dated in the next week" }, "blue")
            .viz("dotplot", (74 + rows.size * 22).coerceIn(180, 330), line, "One row per issue: the bar is the bidding window, dots are the allotment and listing dates, the dashed line is today.")
        if (kinds.any { k -> days.any { it in k.second } }) c.viz("heatgrid", 190, grid, "How many issues open for bids, close and list on each trading day, from two days back to about a week ahead. Blank means none.")
        return c.table("Dates (tap for the bids)", listOf("Issue", "Bids", "Allotment", "Listing"), rows.sortedBy { listOf(Stage.OPEN, Stage.UPCOMING, Stage.WAITING, Stage.LISTED).indexOf(it.stage) }.map { r ->
                Card.TableRow(listOf(r.issue.short.take(24) + if (r.issue.sme) " · SME" else "", window(r.issue), r.allot?.let(PrimaryIssues::day) ?: "—", r.lists?.let(PrimaryIssues::day) ?: "—"),
                    listOf("", if (r.stage == Stage.OPEN) "blue" else ""), action = if (r.stage == Stage.UPCOMING) "" else "/ipodemand ${r.issue.symbol}", highlight = r.stage == Stage.OPEN) })
            .note(if (fromTracker) "Allotment and expected listing dates come from ${GmpData.NAME} and can move; bid windows and past listings are NSE's." else "Bid windows and listing dates are NSE's. Expected listing dates were not available just now.")
            .pills("/ipopipe", "/ipodemand", "/listings", "/iposize", "/calendar")
            .sources(*listOfNotNull("NSE", if (fromTracker) GmpData.NAME else null).toTypedArray())
            .json("IPO calendar from ${PrimaryIssues.dayYear(today)}, next 7 days: ${opening.size} issues open, ${closing.size} close, ${listing.size} list. " +
                listOfNotNull(next("Closing", closing) { it.issue.closes!! }, next("Listing", listing) { it.lists!! }, next("Opening", opening) { it.issue.opens!! }).joinToString(". ") + ".")
    }
}
