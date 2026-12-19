package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.EventActs.Group as Kind
import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.NewsActsRead.Head
import com.quantonedge.app.ai.term.packs.NewsActsRead.code
import com.quantonedge.app.ai.term.packs.NewsActsRead.colour
import com.quantonedge.app.ai.term.packs.NewsActsRead.cut
import com.quantonedge.app.ai.term.packs.NewsActsRead.short
import com.quantonedge.app.ai.term.packs.NewsActsRead.sign
import com.quantonedge.app.ai.term.packs.NewsActsRead.stamp
import java.time.temporal.ChronoUnit
import kotlin.math.roundToInt

/** /newsacts — the acts in the news: bubbles by act, the tone of each kind of act, and the headlines by act. */
object NewsActsActs : Feature {
    override val id = "newsacts"
    override val usage = "/newsacts"
    override val help = "What companies did in the live news: acts sized by headline count, tone by kind, headlines by act"
    override val group = Group.MARKET
    override val method = NewsActsRead.LINKING + " A headline counts as a company act only when the rules find an act and the headline names a company; the rest is market talk and is left out."
    override val visuals = listOf(
        Visual("bubbles", "Company acts in the news, by kind", Family.NEWS, "See at a glance what companies were doing in the latest headlines",
            "Which kind of corporate news dominates right now", keywords = listOf("news", "acts", "headlines", "corporate", "what happened")),
        Visual("divbars", "Tone of the news by kind of act", Family.NEWS, "Check whether deal, capital or legal headlines read upbeat or downbeat",
            "Which kind of news is carrying the mood", keywords = listOf("tone", "sentiment", "acts", "news")),
        Visual("block:table", "Headlines sorted by act", Family.EVENTS, "Read the company headlines grouped by what the company did",
            "Which headline to open first"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val w = NewsActsRead.wire(f) ?: return Card.error(NewsActsRead.NO_FEEDS, "/news")
        val acts = w.acts
        if (acts.isEmpty()) return Card.error("None of the ${w.heads.size} headlines names a company doing something the app's act rules recognise.", "/news", "/acts")
        val byAct = acts.groupBy { it.act }.entries.sortedByDescending { it.value.size }
        val kinds = byAct.groupBy { it.key.group }.entries.sortedByDescending { e -> e.value.sumOf { it.value.size } }
        val top = byAct.first()
        val up = acts.count { it.tone > 0 }; val down = acts.count { it.tone < 0 }
        val bubbles = mapOf("unit" to "headlines", "colorBy" to "group", "groups" to kinds.map { (k, es) ->
            mapOf("name" to k.label, "color" to colour(k), "items" to es.map { (a, hs) -> mapOf("label" to a.label, "short" to NewsActsRead.word(a), "value" to hs.size, "note" to hs.first().title) })
        })
        val tone = kinds.map { (k, es) -> val hs = es.flatMap { it.value }
            val p = hs.count { it.tone > 0 }; val n = hs.count { it.tone < 0 }
            mapOf("label" to short(k), "value" to (p - n).toDouble(), "note" to "${k.label} · ${hs.size} headlines · $p upbeat · $n downbeat")
        }
        val picks = (0 until 3).flatMap { k -> byAct.mapNotNull { e -> e.value.sortedByDescending { it.at }.getOrNull(k) } }.take(16)
        val rows = picks.sortedBy { h -> byAct.indexOfFirst { it.key == h.act } }.map { h ->
            Card.TableRow(listOf(h.act.label, h.who, cut(h.title, 88) + " · " + h.source + (h.at?.let { " " + stamp(it) } ?: "")),
                tones = listOf("", "blue", N.tone(h.tone.toDouble())), action = h.link.takeIf { it.startsWith("https://") }.orEmpty())
        }
        val mix = byAct.take(3).joinToString(" · ") { "${it.key.label} ${it.value.size}" }
        return Card("News · company acts · ${w.outlets.size} outlets")
            .headline("${acts.size} company acts in ${w.heads.size} headlines", "Most often: $mix · $up upbeat, $down downbeat · ${w.span()} IST")
            .viz("bubbles", 300, bubbles, "Each bubble is one kind of act, sized by how many headlines show it (the number inside); rings and colours group the acts. Tap for the act and a headline.")
            .viz("divbars", 200, mapOf("unit" to "", "digits" to 0, "xLabel" to "Upbeat minus downbeat headlines", "yLabel" to "Kind of act",
                "legend" to listOf("More upbeat", "More downbeat", "Even"), "items" to tone), "Net tone per kind of act: upbeat headlines minus downbeat ones (word count on the headline).")
            .table("Headlines by act", listOf("Act", "Company", "Headline · outlet · IST"), rows)
            .pills("/dealflow", "/buzz", "/newsmap", "/acts")
            .sources(*NewsActsRead.SOURCES)
            .json("${acts.size} of ${w.heads.size} headlines (${w.span()} IST) name a company doing something; the most common act is ${top.key.label} with ${top.value.size} headlines, " +
                "and ${kinds.first().key.label} is the biggest group (${kinds.first().value.sumOf { it.value.size }}). $up read upbeat and $down downbeat.")
    }
}

/** /dealflow — who did deals with whom: an arc from the side that acts to its counterparty, only where a headline names both. */
object NewsActsDeals : Feature {
    override val id = "dealflow"
    override val usage = "/dealflow"
    override val help = "Who is dealing with whom in the news: stake buys, acquisitions, investments and pacts naming both sides"
    override val group = Group.MARKET
    override val method = NewsActsRead.LINKING + " A deal is drawn only when the headline is a deal, capital or partnership act and its wording names both sides " +
        "(\"X raises stake in Y\", \"X to acquire Y\", \"X to invest ₹… in Y\", \"Y to raise ₹… from X\", \"X signs pact with Y\"). Sizes and stakes are the first rupee amount or percentage the headline states."
    override val triggers = listOf(Regex("""(?i)\bwho (is )?(acquiring|buying stakes? in|investing in) (whom|which compan(y|ies))\b"""))
    override val visuals = listOf(
        Visual("arcs", "Who dealt with whom, from the headlines", Family.EVENTS, "See which companies and investors took stakes, acquired or signed with whom",
            "Which deal and counterparty to read about", keywords = listOf("deals", "acquisition", "stake", "investor", "partnership")),
        Visual("netbars", "Deal sizes named in the headlines", Family.EVENTS, "Compare the rupee size of the deals the news names",
            "Which deal is big enough to matter", keywords = listOf("deal size", "crore", "stake", "investment")),
        Visual("block:table", "Two-sided deals in the news", Family.EVENTS, "Read each deal with both sides, its size and when it was reported",
            "Which deal headline to open"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val w = NewsActsRead.wire(f) ?: return Card.error(NewsActsRead.NO_FEEDS, "/news")
        val deals = w.heads.mapNotNull { NewsActsRead.deal(it, w.linker) }.distinctBy { it.from.lowercase() to it.to.lowercase() }
        if (deals.isEmpty()) {
            val one = w.acts.filter { it.act.group == Kind.DEALS }
            val c = Card("News · deal flow · ${w.outlets.size} outlets").headline("No two-sided deals in ${w.heads.size} headlines",
                "${one.size} deal headlines name only one side · ${w.span()} IST")
            if (one.isNotEmpty()) c.table("One-sided deal headlines", listOf("Act", "Company", "Headline"), one.take(12).map {
                Card.TableRow(listOf(it.act.label, it.who, cut(it.title, 90)), action = it.link.takeIf { l -> l.startsWith("https://") }.orEmpty()) })
            return c.pills("/newsacts", "/mna", "/acts").sources(*NewsActsRead.SOURCES)
                .json("None of the ${w.heads.size} headlines (${w.span()} IST) names both sides of a deal; ${one.size} deal headlines name one company.")
        }
        fun id(name: String, sym: String?) = sym ?: name.lowercase()
        val nodes = LinkedHashMap<String, Map<String, Any?>>()
        for (d in deals) {
            nodes.putIfAbsent(id(d.from, d.fromSym), mapOf("id" to id(d.from, d.fromSym), "label" to d.from, "sub" to d.fromSym))
            nodes.putIfAbsent(id(d.to, d.toSym), mapOf("id" to id(d.to, d.toSym), "label" to d.to, "sub" to d.toSym))
        }
        fun size(d: NewsActsRead.Deal) = listOfNotNull(d.amount?.let { N.cr(it) }, d.stake?.let { "${fmt(it)}%" }).joinToString(" · ")
        val links = deals.map { d ->
            mapOf("from" to id(d.from, d.fromSym), "to" to id(d.to, d.toSym), "label" to d.act.label, "color" to colour(d.act.group), "value" to d.amount,
                "note" to listOfNotNull(size(d).ifBlank { null }, d.head.at?.let { stamp(it) }, cut(d.head.title, 110)).joinToString(" · "))
        }
        val kinds = deals.map { it.act.group }.distinct()
        val sized = deals.filter { it.amount != null }.sortedByDescending { it.amount }
        val big = sized.firstOrNull()
        val c = Card("News · deal flow · ${w.outlets.size} outlets")
            .headline("${deals.size} deals name both sides", (big?.let { "Largest named: ${it.from} → ${it.to} ${N.cr(it.amount!!)} · " } ?: "") + "${w.span()} IST")
            .viz("arcs", (60 + nodes.size * 22).coerceIn(180, 320), mapOf("unit" to "₹ Cr", "nodes" to nodes.values.toList(), "links" to links,
                "legend" to kinds.map { listOf(it.label, colour(it)) }),
                "Each arc runs from the side that acts (buys, invests, signs) to its counterparty; colour = kind of act, thicker = larger ₹ amount named, bold = NSE-listed. Tap an arc for the headline.")
        if (sized.isNotEmpty()) c.viz("netbars", (70 + sized.size * 26).coerceIn(160, 300), mapOf("unit" to "₹ Cr", "horizontal" to true, "color" to "blue",
            "yLabel" to "Deal (counterparty)", "xLabel" to "₹ crore named in the headline", "items" to sized.map { mapOf("label" to cut(it.to, 18), "value" to it.amount, "note" to "${it.from} → ${it.to} · ${it.act.label}") }),
            "Rupee size each headline states for its deal, in ₹ crore; deals that state no amount are left out.")
        return c.table("Two-sided deals", listOf("Who → whom", "Act", "Size", "Reported"), deals.map { d ->
                Card.TableRow(listOf("${d.from} → ${d.to}", d.act.label, size(d).ifBlank { "—" }, d.head.at?.let { stamp(it) } ?: "—"),
                    tones = listOf("blue", "", "", ""), action = d.head.link.takeIf { it.startsWith("https://") }.orEmpty())
            })
            .pills(*(listOfNotNull(deals.firstNotNullOfOrNull { it.toSym ?: it.fromSym }?.let { "/whatdoes $it" }) + listOf("/newsacts", "/mna", "/buzz")).toTypedArray())
            .sources(*NewsActsRead.SOURCES)
            .json("${deals.size} headlines (${w.span()} IST) name both sides of a deal: " + deals.take(4).joinToString("; ") { "${it.from} → ${it.to} (${it.act.label}${size(it).let { s -> if (s.isBlank()) "" else ", $s" }})" } + ".")
    }

    private fun fmt(v: Double) = if (v % 1.0 == 0.0) v.toInt().toString() else v.toString()
}

/** /newsriver — how the company news flows: outlet → kind of act → tone, and each kind through the feeds' window. */
object NewsActsRiver : Feature {
    override val id = "newsriver"
    override val usage = "/newsriver"
    override val help = "The flow of company news: outlet to kind of act to tone, and each kind through the last two days"
    override val group = Group.MARKET
    override val method = NewsActsRead.LINKING + " The river counts company-act headlines once, under the outlet that published first; the time chart counts them per six-hour block of IST."
    override val visuals = listOf(
        Visual("sankey", "Outlet → kind of act → tone", Family.NEWS, "See which outlets carry which kinds of company news and how it reads",
            "Where the upbeat and downbeat company news comes from", keywords = listOf("news flow", "sources", "tone", "acts")),
        Visual("multiline", "Company acts through the day", Family.NEWS, "See when deal, capital or business headlines broke over the last two days",
            "Whether a kind of news is building or fading", keywords = listOf("news timeline", "acts", "hourly", "flow")),
        Visual("block:table", "Latest headline per kind of act", Family.NEWS, "Read the newest headline for each kind of company act",
            "Which fresh headline to read first"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val w = NewsActsRead.wire(f) ?: return Card.error(NewsActsRead.NO_FEEDS, "/news")
        val acts = w.acts.filter { it.at != null }
        if (acts.size < 3) return Card.error("Only ${acts.size} company-act headlines in the feeds right now — too few for a river.", "/newsacts", "/news")
        val kinds = acts.groupBy { it.act.group }.entries.sortedByDescending { it.value.size }
        val outlets = acts.groupBy { it.source }.entries.sortedByDescending { it.value.size }
        val tones = listOf(Triple(1, "Upbeat", "green"), Triple(0, "Neutral", "muted"), Triple(-1, "Downbeat", "red"))
        val nodes = outlets.map { mapOf("id" to "o:" + it.key, "label" to it.key, "col" to 0, "color" to "blue") } +
            kinds.map { mapOf("id" to "k:" + it.key.name, "label" to short(it.key), "col" to 1, "color" to colour(it.key)) } +
            tones.map { mapOf("id" to "t:" + it.first, "label" to it.second, "col" to 2, "color" to it.third) }
        val links = acts.groupBy { it.source to it.act.group }.map { (k, hs) -> mapOf("from" to "o:" + k.first, "to" to "k:" + k.second.name, "value" to hs.size) } +
            acts.groupBy { it.act.group to it.tone }.map { (k, hs) -> mapOf("from" to "k:" + k.first.name, "to" to "t:" + k.second, "value" to hs.size) }
        val start = acts.minOf { it.at!! }.truncatedTo(ChronoUnit.DAYS).plusHours((acts.minOf { it.at!! }.hour / 6 * 6).toLong())
        val end = acts.maxOf { it.at!! }
        val slots = generateSequence(start) { it.plusHours(6) }.takeWhile { !it.isAfter(end) }.toList()
        val lines = kinds.take(4).map { (k, hs) ->
            mapOf("name" to short(k), "color" to colour(k), "v" to slots.map { s -> hs.count { !it.at!!.isBefore(s) && it.at.isBefore(s.plusHours(6)) } })
        }
        val c = Card("News · company acts river · ${outlets.size} outlets")
            .headline("${kinds.first().key.label} leads the flow", "${kinds.first().value.size} of ${acts.size} company-act headlines · ${acts.count { it.tone > 0 }} upbeat, ${acts.count { it.tone < 0 }} downbeat · ${w.span()} IST")
            .viz("sankey", 300, mapOf("unit" to "headlines", "nodes" to nodes, "links" to links),
                "Company-act headlines flowing from the outlet that ran them first to the kind of act and its tone (upbeat / neutral / downbeat by headline words).")
        if (slots.size >= 2) c.viz("multiline", 220, mapOf("t" to slots.map { it.toOffsetDateTime().toString() }, "series" to lines, "yLabel" to "Headlines per 6 h", "xLabel" to "IST"),
            "Company-act headlines per six-hour block (IST) for the ${lines.size} biggest kinds of act.")
        return c.table("Newest headline per kind", listOf("Kind", "Headlines", "Newest headline", "IST"), kinds.map { (k, hs) -> val h = hs.maxBy { it.at!! }
                Card.TableRow(listOf(short(k), "${hs.size}", cut(h.title, 80), stamp(h.at!!)), tones = listOf("", "", N.tone(h.tone.toDouble()), ""),
                    action = h.link.takeIf { it.startsWith("https://") }.orEmpty())
            })
            .pills("/newsacts", "/newspulse", "/newswho", "/dealflow")
            .sources(*NewsActsRead.SOURCES)
            .json("${acts.size} company-act headlines (${w.span()} IST): " + kinds.joinToString(", ") { "${it.key.label} ${it.value.size}" } +
                ". Busiest outlet: ${outlets.first().key} with ${outlets.first().value.size}.")
    }
}

/** /newspulse — when the news lands (by session of the day) and who publishes how much. */
object NewsActsPulse : Feature {
    override val id = "newspulse"
    override val usage = "/newspulse"
    override val help = "When company news lands — before the open, in market hours or after the close — and each outlet's output"
    override val group = Group.MARKET
    override val method = NewsActsRead.LINKING + " Headlines are counted by the IST time each outlet stamped, pooled over the feeds' window and split at NSE's 09:15 open and 15:30 close; outlet counts include stories several outlets ran."
    override val visuals = listOf(
        Visual("lollipop", "Headlines by time of day (IST)", Family.NEWS, "See whether company news breaks before the open, in market hours or after the close",
            "Whether the news is already in the price or lands for the next open", keywords = listOf("news timing", "after hours", "market hours", "pulse")),
        Visual("donut", "Each outlet's share of the headlines", Family.NEWS, "See which outlets supply most of the headlines being read",
            "Which outlet to follow for volume", keywords = listOf("sources", "outlets", "news share")),
        Visual("block:table", "Outlet output and freshness", Family.NEWS, "Compare how much each outlet published and how fresh its feed is",
            "Which feed is most current"),
    )
    private data class Block(val label: String, val from: Int, val to: Int, val session: String)
    private val BLOCKS = listOf(Block("00–07", 0, 420, "after"), Block("07–09:15", 420, 555, "pre"), Block("09:15–11", 555, 660, "market"), Block("11–13", 660, 780, "market"),
        Block("13–15:30", 780, 930, "market"), Block("15:30–18", 930, 1080, "after"), Block("18–21", 1080, 1260, "after"), Block("21–24", 1260, 1440, "after"))

    override suspend fun run(arg: String, f: Fetch): String {
        val w = NewsActsRead.wire(f) ?: return Card.error(NewsActsRead.NO_FEEDS, "/news")
        val dated = w.heads.filter { it.at != null }
        if (dated.isEmpty()) return Card.error("The feeds sent headlines without times, so there is nothing to place on the clock.", "/news")
        fun block(h: Head) = h.at!!.let { t -> BLOCKS.first { t.hour * 60 + t.minute < it.to } }
        val acts = dated.filter { it.isAct }
        val outside = acts.count { block(it).session != "market" }
        val colours = mapOf("pre" to "pink", "market" to "blue", "after" to "saffron")
        val items = BLOCKS.map { b -> val hs = dated.filter { block(it) == b }
            mapOf("label" to b.label, "value" to hs.size, "color" to colours[b.session], "sub" to "${hs.count { it.isAct }} acts",
                "note" to "${hs.size} headlines, ${hs.count { it.isAct }} company acts · " + hs.groupingBy { code(it.source) }.eachCount().entries.joinToString(" ") { "${it.key} ${it.value}" })
        }
        val carried = dated.flatMap { it.outlets }.groupingBy { it }.eachCount().entries.sortedByDescending { it.value }
        val pct = if (acts.isEmpty()) 0 else (outside * 100.0 / acts.size).roundToInt()
        return Card("News · pulse · ${carried.size} outlets")
            .headline("$pct% of company acts landed outside market hours", "$outside of ${acts.size} company-act headlines came before 09:15 or after 15:30 IST · ${dated.size} headlines in all · ${w.span()} IST",
                if (pct >= 50) "warn" else "")
            .viz("lollipop", 260, mapOf("unit" to "headlines", "xLabel" to "Headlines (all days in the window)", "items" to items,
                "legend" to listOf(listOf("Pre-open", "pink"), listOf("Market hours", "blue"), listOf("After close", "saffron"))),
                "Headlines by IST time of day, pooled over ${w.span()}; colour = market session. The note beside each stem counts company acts.")
            .viz("donut", 190, mapOf("centre" to "${carried.sumOf { it.value }}", "centreLabel" to "headlines", "nameLabel" to "Outlet", "valueLabel" to "Headlines",
                "items" to carried.map { mapOf("label" to it.key, "value" to it.value) }), "Headlines each outlet ran; a story several outlets carried counts once for each.")
            .table("Outlets", listOf("Outlet", "Headlines", "Company acts", "Newest IST"), carried.map { (o, n) -> val mine = dated.filter { o in it.outlets }
                Card.TableRow(listOf(o, "$n", "${mine.count { it.isAct }}", mine.maxOf { it.at!! }.let { stamp(it) }))
            })
            .pills("/newsriver", "/newswho", "/newsacts", "/news")
            .sources(*NewsActsRead.SOURCES)
            .json("$outside of ${acts.size} company-act headlines ($pct%) came outside NSE market hours (before 09:15 or after 15:30 IST), over ${w.span()}. " +
                "Outlets: " + carried.joinToString(", ") { "${it.key} ${it.value}" } + ".")
    }
}

/** /newswho — which outlets carry which kinds of company acts, against the average outlet. */
object NewsActsWho : Feature {
    override val id = "newswho"
    override val usage = "/newswho"
    override val help = "Which outlets carry which company acts — each outlet's mix against the average, and how much is company news"
    override val group = Group.MARKET
    override val method = NewsActsRead.LINKING + " For each outlet, the share of its company-act headlines in each kind of act minus that share across all outlets, in percentage points; a story several outlets ran counts for each."
    override val visuals = listOf(
        Visual("matrix", "Outlets × kinds of act, against the average", Family.NEWS, "See which outlet leans to deals, capital raising, results or legal news",
            "Which outlet to read for a kind of company news", keywords = listOf("sources", "outlets", "coverage", "acts")),
        Visual("percentbars", "How much of each outlet is company news", Family.NEWS, "Compare how much of each outlet's feed is about companies doing things",
            "Which feed is least market chatter", keywords = listOf("sources", "company news", "share")),
        Visual("block:table", "Outlet coverage of company acts", Family.NEWS, "Read each outlet's headline count, act count and strongest lean",
            "Which outlet fits what you follow"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val w = NewsActsRead.wire(f) ?: return Card.error(NewsActsRead.NO_FEEDS, "/news")
        val outlets = w.heads.flatMap { it.outlets }.groupingBy { it }.eachCount().entries.sortedByDescending { it.value }.map { it.key }
        val carry = outlets.associateWith { o -> w.acts.filter { o in it.outlets } }.filterValues { it.isNotEmpty() }
        if (carry.size < 2) return Card.error("Company acts came from ${carry.size} outlet just now — at least two are needed to compare.", "/newsacts", "/news")
        val all = carry.values.flatten()
        val kinds = all.groupBy { it.act.group }.entries.sortedByDescending { it.value.size }.map { it.key }.take(6)
        fun share(hs: List<Head>, k: Kind) = hs.count { it.act.group == k } * 100.0 / hs.size
        val lean = carry.mapValues { (_, hs) -> kinds.associateWith { k -> share(hs, k) - share(all, k) } }
        val rows = carry.keys.map { o -> mapOf("label" to code(o), "values" to kinds.map { k -> (lean.getValue(o).getValue(k) * 10).roundToInt() / 10.0 }) }
        val ofAll = outlets.map { o -> val hs = w.heads.filter { o in it.outlets }; o to hs.count { it.isAct } * 100.0 / hs.size }
        val top = ofAll.maxBy { it.second }
        val leans = carry.keys.associateWith { o -> lean.getValue(o).maxBy { it.value } }
        return Card("News · who carries what · ${carry.size} outlets")
            .headline("${top.first}: ${top.second.roundToInt()}% company acts", "Share of each feed's headlines that name a company doing something · ${w.span()} IST")
            .viz("matrix", 64 + carry.size * 26, mapOf("cols" to kinds.map { NewsActsRead.tiny(it) }, "rows" to rows, "unit" to "", "xLabel" to "Kind of act", "yLabel" to "Outlet"),
                "Each cell: the outlet's share of its company acts in that kind minus the all-outlet share, in percentage points (green = carries more, red = less). " +
                    carry.keys.joinToString(", ") { code(it) + " = " + it } + "; " + kinds.joinToString(", ") { NewsActsRead.tiny(it) + " = " + it.label } + ".")
            .viz("percentbars", 50 + ofAll.size * 26, mapOf("label" to "% of the outlet's headlines", "items" to ofAll.map { mapOf("label" to it.first, "value" to (it.second * 10).roundToInt() / 10.0) }),
                "Share of each outlet's headlines that are company acts; the rest is market talk, macro and commodities.")
            .table("Outlet coverage", listOf("Outlet", "Headlines", "Acts", "Leans to"), outlets.filter { it in carry }.map { o -> val l = leans.getValue(o)
                Card.TableRow(listOf(o, "${w.heads.count { o in it.outlets }}", "${carry.getValue(o).size}", "${short(l.key)} ${sign(l.value.roundToInt())} pt"))
            })
            .pills("/newspulse", "/newsriver", "/newsacts", "/news")
            .sources(*NewsActsRead.SOURCES)
            .json("Share of headlines that are company acts: " + ofAll.joinToString(", ") { "${it.first} ${it.second.roundToInt()}%" } + ". Leans: " +
                leans.entries.joinToString(", ") { "${it.key} ${short(it.value.key)} ${sign(it.value.value.roundToInt())} pt" } + " (${w.span()} IST).")
    }
}
