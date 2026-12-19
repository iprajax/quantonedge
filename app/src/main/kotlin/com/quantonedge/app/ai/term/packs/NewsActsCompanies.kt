package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.StockOntology
import com.quantonedge.app.ai.data.EventActs.Act
import com.quantonedge.app.ai.data.News
import com.quantonedge.app.ai.data.Sectors
import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.N
import com.quantonedge.app.ai.term.NewsRead
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.NewsActsRead.Head
import com.quantonedge.app.ai.term.packs.NewsActsRead.colour
import com.quantonedge.app.ai.term.packs.NewsActsRead.cut
import com.quantonedge.app.ai.term.packs.NewsActsRead.day
import com.quantonedge.app.ai.term.packs.NewsActsRead.short
import com.quantonedge.app.ai.term.packs.NewsActsRead.sign
import com.quantonedge.app.ai.term.packs.NewsActsRead.stamp
import kotlin.math.roundToInt

/** symbol → the headlines that name it, most-named first (ties: the newer headline first). */
private fun newsActsNamed(heads: List<Head>): List<Pair<String, List<Head>>> =
    heads.flatMap { h -> h.symbols.map { it to h } }.groupBy({ it.first }, { it.second }).entries
        .sortedWith(compareByDescending<Map.Entry<String, List<Head>>> { it.value.size }.thenByDescending { e -> e.value.mapNotNull { it.at }.maxOrNull() })
        .map { it.key to it.value }

private fun newsActsNet(hs: List<Head>) = hs.count { it.tone > 0 } - hs.count { it.tone < 0 }

/** /newsmap — the companies in the news, grouped by NSE sector and coloured by tone, and how their stocks moved. */
object NewsActsMap : Feature {
    override val id = "newsmap"
    override val usage = "/newsmap"
    override val help = "Companies in the news by NSE sector, coloured by headline tone, with how their stocks moved last session"
    override val group = Group.MARKET
    override val method = NewsActsRead.LINKING + " Each company sits in the first NSE sector index (in NSE's own order) whose official members include it; others are 'Not in a sector index'. " +
        "Stock moves are the last session's change in the phone's own NSE price history."
    override val visuals = listOf(
        Visual("bubbles", "Companies in the news, by sector and tone", Family.NEWS, "See which companies and sectors the headlines are about and how they read",
            "Which sector's news to look into", keywords = listOf("news map", "companies", "sectors", "tone")),
        Visual("treemap", "How the stocks in the news moved", Family.NEWS, "Check whether the companies in the headlines actually moved last session",
            "Which news already shows in the price", keywords = listOf("news", "stock move", "reaction", "heatmap")),
        Visual("block:table", "Sectors in the news", Family.SECTORS, "Compare sectors by companies named, headlines and net tone",
            "Which sector has the most news flow"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val w = NewsActsRead.wire(f) ?: return Card.error(NewsActsRead.NO_FEEDS, "/news")
        val named = newsActsNamed(w.heads)
        if (named.isEmpty()) return Card.error("None of the ${w.heads.size} headlines names a listed NSE company.", "/news")
        val sec = NewsActsRead.sectors(f)
        fun sector(sym: String) = sec[sym]?.short ?: OTHER
        val shown = named.take(16)
        val groups = shown.groupBy { sector(it.first) }.entries.sortedWith(compareBy<Map.Entry<String, List<Pair<String, List<Head>>>>> { it.key == OTHER }.thenByDescending { e -> e.value.sumOf { it.second.size } })
        val bubbles = mapOf("unit" to "headlines", "colorBy" to "tone", "groups" to groups.map { (s, cs) ->
            mapOf("name" to s, "items" to cs.map { (sym, hs) -> mapOf("label" to sym, "value" to hs.size, "tone" to newsActsNet(hs).toDouble() / hs.size, "note" to hs.first().title) })
        })
        val panel = f.market(30)
        val moved = panel?.let { p -> named.mapNotNull { (sym, hs) -> val i = p.of(sym) ?: return@mapNotNull null
            val r = p.ret[i].last().takeIf { !it.isNaN() } ?: return@mapNotNull null
            Triple(sym, hs.size, (r * 10000).roundToInt() / 100.0) } }.orEmpty().take(20)
        val bySector = named.groupBy { sector(it.first) }.entries
            .sortedWith(compareBy<Map.Entry<String, List<Pair<String, List<Head>>>>> { it.key == OTHER }.thenByDescending { e -> e.value.flatMap { it.second }.distinct().size })
        val lead = bySector.first()
        val leadHeads = lead.value.flatMap { it.second }.distinct()
        val c = Card("News · company map · ${named.size} companies")
            .headline("${lead.key} is the most-covered sector", "${lead.value.size} companies in ${leadHeads.size} headlines, net tone ${sign(newsActsNet(leadHeads))} · " +
                "${named.size} listed companies named · ${w.span()} IST")
            .viz("bubbles", 320, bubbles, "Each bubble is a listed company, sized by headlines naming it, inside its NSE sector ring; colour = net headline tone (green upbeat, red downbeat). Top ${shown.size} companies; tap a bubble for its sector and headline.")
        if (moved.isNotEmpty()) c.viz("treemap", 240, mapOf("items" to moved.map { mapOf("label" to it.first, "value" to it.second, "change" to it.third) }),
            "Companies in the news that trade in the phone's NSE history: tile size = headlines, colour = the stock's change on ${panel!!.dates.last()}.")
        return c.table("Sectors in the news", listOf("Sector", "Companies", "Headlines", "Net tone", "Most named"), bySector.take(12).map { (s, cs) -> val hs = cs.flatMap { it.second }.distinct()
                val net = newsActsNet(hs)
                Card.TableRow(listOf(s, "${cs.size}", "${hs.size}", sign(net), cs.first().first), tones = listOf("", "", "", N.tone(net.toDouble()), "blue"),
                    action = if (s == OTHER) "" else "/sector $s")
            })
            .pills("/buzz", "/tonemap", "/newsacts", "/sectors")
            .sources(*NewsActsRead.SOURCES, "NSE sector indices", "NSE bhavcopy")
            .json("${named.size} listed companies are named in ${w.heads.size} headlines (${w.span()} IST). ${lead.key} leads with ${lead.value.size} companies in ${leadHeads.size} headlines " +
                "(net tone ${sign(newsActsNet(leadHeads))}); most named overall: ${named.take(3).joinToString(", ") { "${it.first} ${it.second.size}" }}.")
    }

    private const val OTHER = "No sector index"
}

/** /buzz — the most-named companies, their tone, and their price path. */
object NewsActsBuzz : Feature {
    override val id = "buzz"
    override val usage = "/buzz"
    override val help = "The most-mentioned companies in the live news, with headline tone and their last month's price path"
    override val group = Group.MARKET
    override val method = NewsActsRead.LINKING + " A company's count is the number of folded stories whose headline names it. Price paths are the phone's own NSE history, rebased to 100 twenty sessions ago."
    override val triggers = listOf(Regex("""(?i)\bmost (talked|mentioned|discussed)[- ]about (stocks|compan(y|ies)|shares)\b"""))
    override val visuals = listOf(
        Visual("lollipop", "Most-mentioned companies and their tone", Family.NEWS, "See which companies the news keeps naming and whether it reads well or badly",
            "Which company in the news to look up", keywords = listOf("buzz", "most mentioned", "trending", "news")),
        Visual("sparkgrid", "Price path of the most-mentioned stocks", Family.NEWS, "See whether the companies in the news had already been moving",
            "Whether the buzz follows a move or comes before one", keywords = listOf("buzz", "price", "trend", "trending stocks")),
        Visual("block:table", "Most-mentioned companies", Family.NEWS, "Read each buzzing company's headline count, tone and latest headline",
            "Which story to open first"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val w = NewsActsRead.wire(f) ?: return Card.error(NewsActsRead.NO_FEEDS, "/news")
        val named = newsActsNamed(w.heads)
        if (named.isEmpty()) return Card.error("None of the ${w.heads.size} headlines names a listed NSE company.", "/news")
        val top = named.take(10)
        val items = top.map { (sym, hs) -> val net = newsActsNet(hs)
            mapOf("label" to sym, "value" to hs.size, "tone" to net.toDouble() / hs.size, "sub" to hs.flatMap { it.outlets }.distinct().size.let { if (it == 1) "1 outlet" else "$it outlets" },
                "note" to "${hs.count { it.tone > 0 }} upbeat · ${hs.count { it.tone < 0 }} downbeat · " + cut(hs.first().title, 90))
        }
        val panel = f.market(30)
        val paths = panel?.let { p -> top.mapNotNull { (sym, _) -> val i = p.of(sym) ?: return@mapNotNull null
            val days = p.dates.indices.toList().takeLast(21).filter { !p.adj[i][it].isNaN() }
            if (days.size < 5) return@mapNotNull null
            val base = p.adj[i][days.first()].toDouble()
            mapOf("label" to sym, "t" to days.map { p.dates[it].toString() }, "v" to days.map { (p.adj[i][it] / base * 1000).roundToInt() / 10.0 },
                "digits" to 1, "change" to ((p.adj[i][days.last()] / base - 1) * 1000).roundToInt() / 10.0)
        }.take(6) }.orEmpty()
        val (lead, leadHeads) = top.first()
        val c = Card("News · buzz · ${w.heads.size} headlines")
            .headline("$lead is the most-named company", "${leadHeads.size} headlines, net tone ${sign(newsActsNet(leadHeads))} · ${named.size} companies named · ${w.span()} IST")
            .viz("lollipop", (40 + top.size * 24).coerceIn(180, 290), mapOf("unit" to "headlines", "xLabel" to "Headlines naming the company", "items" to items,
                "legend" to listOf(listOf("Upbeat", "green"), listOf("Mixed", "dim"), listOf("Downbeat", "red"))),
                "Headlines naming each company; dot colour = net tone of those headlines; beside it, how many outlets ran them.")
        if (paths.isNotEmpty()) c.viz("sparkgrid", (30 + (paths.size + 1) / 2 * 64).coerceIn(140, 230), mapOf("cols" to 2, "yLabel" to "Price, rebased to 100", "xLabel" to "Last 20 sessions", "items" to paths),
            "Each most-named stock's close over its last 20 sessions in the phone's NSE history, rebased to 100; the tag is the change over the period.")
        return c.table("Most-mentioned", listOf("Company", "Headlines", "Tone", "Latest headline"), top.map { (sym, hs) -> val net = newsActsNet(hs)
                Card.TableRow(listOf(sym, "${hs.size}", sign(net), cut(hs.first().title, 80)), tones = listOf("blue", "", N.tone(net.toDouble()), ""), action = "/whatdoes $sym")
            })
            .pills("/whatdoes $lead", "/newsmap", "/news $lead", "/newsacts")
            .sources(*NewsActsRead.SOURCES, "NSE bhavcopy")
            .json("Most-named companies in ${w.heads.size} headlines (${w.span()} IST): " + top.take(5).joinToString(", ") { "${it.first} ${it.second.size} (net tone ${sign(newsActsNet(it.second))})" } + ".")
    }
}

/** /tonemap — the tone of each sector's headlines, and whether the sector index moved the same way. */
object NewsActsTone : Feature {
    override val id = "tonemap"
    override val usage = "/tonemap"
    override val help = "Headline tone by NSE sector, set against how each sector index moved last session"
    override val group = Group.MARKET
    override val method = NewsActsRead.LINKING + " A headline counts once for each sector of the companies it names (first NSE sector index in NSE's order). " +
        "Net tone = upbeat minus downbeat headlines; the index move is the sector index's last close against the one before, from the phone's NSE index history."
    override val visuals = listOf(
        Visual("divbars", "Net headline tone by sector", Family.NEWS, "See which sectors are getting upbeat or downbeat headlines",
            "Which sector's news mood stands out", keywords = listOf("tone", "sentiment", "sectors", "news mood")),
        Visual("quadrant", "News tone against the sector index move", Family.SECTORS, "Check whether a sector's index moved the way its headlines read",
            "Where news and price disagree", keywords = listOf("tone", "sector", "reaction", "news vs price")),
        Visual("block:table", "Sector tone and index move", Family.SECTORS, "Read each sector's headline count, tone split and index move",
            "Which sector to open next"),
    )
    private data class Row(val s: Sectors.Sector, val heads: List<Head>, val move: Double?) {
        val up get() = heads.count { it.tone > 0 }
        val down get() = heads.count { it.tone < 0 }
        val net get() = up - down
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val w = NewsActsRead.wire(f) ?: return Card.error(NewsActsRead.NO_FEEDS, "/news")
        val sec = NewsActsRead.sectors(f)
        if (sec.isEmpty()) return Card.error("Sector members aren't on this phone yet — download market data to map companies to sectors.", "/data 1y")
        val series = f.sectors()?.series.orEmpty()
        val rows = Sectors.ALL.mapNotNull { s -> val hs = w.heads.filter { h -> h.symbols.any { sec[it] == s } }
            if (hs.isEmpty()) return@mapNotNull null
            val pts = series[s.index]?.points.orEmpty()
            Row(s, hs, if (pts.size >= 2) (pts.last().second / pts[pts.size - 2].second - 1) * 100 else null)
        }.sortedByDescending { it.heads.size }
        if (rows.isEmpty()) return Card.error("None of the ${w.heads.size} headlines names a company in an NSE sector index.", "/newsmap")
        val on = series.values.firstOrNull { it.points.isNotEmpty() }?.last?.first?.let { day(it.atStartOfDay(NewsActsRead.IST)) }
        val mapped = rows.filter { it.move != null && it.heads.size >= 2 }
        val best = rows.maxBy { it.net }; val worst = rows.minBy { it.net }
        val c = Card("News · tone by sector · ${rows.size} sectors")
            .headline(if (best.net > 0) "${best.s.short} has the most upbeat news" else "No sector's news nets upbeat",
                "${best.s.short} ${sign(best.net)} · ${worst.s.short} ${sign(worst.net)} · ${rows.sumOf { it.heads.size }} sector-linked headlines · ${w.span()} IST")
            .viz("divbars", (40 + rows.size * 20).coerceIn(160, 300), mapOf("unit" to "", "digits" to 0, "xLabel" to "Upbeat minus downbeat headlines", "yLabel" to "Sector",
                "legend" to listOf("More upbeat", "More downbeat", "Even"), "items" to rows.sortedByDescending { it.net }.map { mapOf("label" to it.s.short, "value" to it.net.toDouble(), "note" to "${it.heads.size} headlines · ${it.up} upbeat · ${it.down} downbeat") }),
                "Net tone of the headlines naming each sector's companies (upbeat minus downbeat, word count on the headline).")
        if (mapped.isNotEmpty()) c.viz("quadrant", 280, mapOf("xLabel" to "Net tone, % of headlines", "yLabel" to "Index move on $on", "xUnit" to "%", "yUnit" to "%", "xMid" to 0, "yMid" to 0,
            "quads" to listOf("Grim · up", "Good · up", "Grim · down", "Good · down"),
            "points" to mapped.map { r -> mapOf("label" to r.s.short, "x" to (r.net * 1000.0 / r.heads.size).roundToInt() / 10.0, "y" to (r.move!! * 100).roundToInt() / 100.0,
                "size" to r.heads.size, "color" to if (r.net >= 0 == r.move >= 0) "blue" else "saffron", "note" to "${r.heads.size} headlines · index ${N.pct(r.move)}") }),
            "Sectors with 2+ headlines: across = net tone as % of their headlines, up = the sector index's change on $on; saffron = news and index disagree. Bubble = headlines.")
        return c.table("Sectors", listOf("Sector", "Headlines", "Up / down", "Index ${on.orEmpty()}"), rows.map { r ->
                Card.TableRow(listOf(r.s.short, "${r.heads.size}", "${r.up} / ${r.down}", r.move?.let { N.pct(it, 2) } ?: "—"),
                    tones = listOf("", "", N.tone(r.net.toDouble()), r.move?.let { N.tone(it) }.orEmpty()), action = "/sector ${r.s.short}")
            })
            .pills("/newsmap", "/sectormovers", "/buzz", "/newsacts")
            .sources(*NewsActsRead.SOURCES, "NSE sector indices")
            .json("Headline tone by sector (${w.span()} IST): " + rows.take(6).joinToString(", ") { "${it.s.short} ${sign(it.net)} of ${it.heads.size}" + (it.move?.let { m -> " (index ${N.pct(m, 2)})" } ?: "") } + ".")
    }
}

/** /whatdoes SYMBOL — what one company has been doing lately, from its own headlines, and what kind of company it is. */
object NewsActsWhat : Feature {
    override val id = "whatdoes"
    override val usage = "/whatdoes BHEL"
    override val help = "What a company has been doing lately: its own headlines sorted into acts by date, with its sector"
    override val group = Group.STOCK
    override val method = "Headlines naming the company over about 30 days: the public Google News and Yahoo Finance news for its name and symbol plus the five Indian business RSS feeds, " +
        "folded so one event counts once, kept only when the headline itself names the company, then sorted into acts by the app's fixed keyword rules (no model). " +
        "Its sector is the NSE sector indices whose official members include it."
    override val visuals = listOf(
        Visual("timeline", "What the company did, by date and kind", Family.COMPANY, "See a company's recent deals, orders, results and legal news on one time line",
            "What has been happening at this company lately", arg = "BHEL", keywords = listOf("company news", "timeline", "what happened", "acts")),
        Visual("lollipop", "The company's acts, counted", Family.EVENTS, "See which kinds of act dominate a company's recent headlines",
            "Whether the story is orders, deals, people or legal trouble", arg = "BHEL", keywords = listOf("company acts", "orders", "deals", "news")),
        Visual("block:table", "The company's act headlines", Family.COMPANY, "Read the company's dated act headlines in order",
            "Which headline to open", arg = "BHEL"),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val q = arg.trim().removePrefix("@")
        if (q.isBlank()) return Card.error("Name a company, e.g. /whatdoes BHEL or /whatdoes tata power.", "/whatdoes BHEL")
        val sym = f.resolve(q) ?: return Card.error("Couldn't find an NSE company for \"$q\". Try its symbol, e.g. /whatdoes BHEL.", "/buzz")
        val names = f.names()
        val name = names[sym] ?: sym
        val plain = name.replace(Regex("""(?i)\b(limited|ltd\.?)$"""), "").trim()
        val linker = NewsActsRead.Linker(names)
        val items = (f.newsItems("$plain $sym") + NewsRead.stories(f, 400).map { it.item }).filter { sym in linker.link(it.title) }
        val heads = News.stories(items, News.matcher(names), names.keys, 200).map { NewsActsRead.head(it, linker) }
        if (heads.isEmpty()) return Card.error("No recent headline names $sym. Try again later or read its exchange filings.", "/news $sym", "/acts $sym")
        val acts = heads.filter { it.act != Act.OTHER && it.act != Act.ROUTINE && it.at != null }.sortedByDescending { it.at }
        val sectors = f.sectors()?.members.orEmpty().filterValues { sym in it }.keys.mapNotNull { k -> Sectors.ALL.firstOrNull { it.index == k }?.short }
        val ent = StockOntology.resolve(sym)?.takeIf { it.symbol == sym }
        val kind = listOfNotNull(sectors.firstOrNull()?.let { "NSE sector: $it" + if (sectors.size > 1) " (also ${sectors.drop(1).joinToString(", ")})" else "" },
            ent?.sector?.let { "app's sector tag: $it" }).joinToString(" · ").ifBlank { "Not in an NSE sector index" }
        if (acts.isEmpty()) return Card.error("${heads.size} recent headlines name $sym, but none reads as a company act (deal, order, results, people, legal…).", "/news $sym", "/acts $sym")
        val byAct = acts.groupBy { it.act }.entries.sortedByDescending { it.value.size }
        val kinds = acts.groupBy { it.act.group }.entries.sortedByDescending { it.value.size }.map { it.key }
        val first = acts.minOf { it.at!! }; val last = acts.maxOf { it.at!! }
        val days = java.time.temporal.ChronoUnit.DAYS.between(first.toLocalDate(), last.toLocalDate()) + 1
        val (topAct, topHeads) = byAct.first()
        return Card("$sym · ${cut(plain, 30)} · what it's been doing")
            .headline("${topAct.label}: ${topHeads.size} of ${acts.size} acts", "${acts.size} act headlines in $days days (${day(first)} → ${day(last)}) · $kind")
            .viz("timeline", (40 + kinds.size * 34).coerceIn(150, 280), mapOf("lanes" to kinds.map { short(it) }, "yLabel" to "Kind of act", "xLabel" to "Date (IST)",
                "points" to acts.map { mapOf("t" to it.at!!.toLocalDate().toString(), "label" to "${it.act.label}: ${it.title}", "lane" to short(it.act.group)) }),
                "Each dot is one headline naming $sym, on the day it was published, in the lane of its kind of act. Tap a dot for the headline.")
            .viz("lollipop", (40 + byAct.size * 24).coerceIn(150, 280), mapOf("unit" to "headlines", "xLabel" to "Headlines", "items" to byAct.map { (a, hs) ->
                mapOf("label" to a.label, "value" to hs.size, "color" to colour(a.group), "sub" to day(hs.first().at!!), "note" to cut(hs.first().title, 100)) }),
                "Headlines per act for $sym; colour = kind of act; beside each, the date of the newest one.")
            .table("$sym act headlines", listOf("Date", "Act", "Headline · source"), acts.take(16).map { h ->
                Card.TableRow(listOf(day(h.at!!), h.act.label, cut(h.title, 90) + " · " + cut(h.source, 22)), tones = listOf("", "", N.tone(h.tone.toDouble())),
                    action = h.link.takeIf { it.startsWith("https://") }.orEmpty())
            })
            .pills("/acts $sym", "/news $sym", "/peers $sym", "/buzz")
            .sources("Google News", "Yahoo Finance", *NewsActsRead.SOURCES)
            .json("$sym ($plain, $kind): ${acts.size} act headlines between ${day(first)} and ${day(last)} — " +
                byAct.take(4).joinToString(", ") { "${it.key.label} ${it.value.size}" } + ". Newest: ${acts.first().title} (${stamp(acts.first().at!!)} IST).")
    }
}
