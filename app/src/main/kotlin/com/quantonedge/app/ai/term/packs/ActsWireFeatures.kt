package com.quantonedge.app.ai.term.packs

import com.quantonedge.app.ai.data.EventActs.Act
import com.quantonedge.app.ai.data.EventActs.Group as Kind
import com.quantonedge.app.ai.term.ArtifactCatalog.Family
import com.quantonedge.app.ai.term.Card
import com.quantonedge.app.ai.term.Feature
import com.quantonedge.app.ai.term.Fetch
import com.quantonedge.app.ai.term.Group
import com.quantonedge.app.ai.term.J
import com.quantonedge.app.ai.term.J.s
import com.quantonedge.app.ai.term.Visual
import com.quantonedge.app.ai.term.packs.ActsWire.Filing
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.time.temporal.TemporalAdjusters
import java.util.Locale

/** /acts — what listed companies did in the last three days of NSE filings. "/acts buyback" narrows to one act; "/acts RELIANCE" opens that company's year. */
object ActsWireActs : Feature {
    override val id = "acts"
    override val usage = "/acts [buyback]"
    override val help = "What companies did in the last 3 days of NSE filings: every act counted, the busiest companies named"
    override val group = Group.MARKET
    override val method = ActsWire.METHOD
    override val triggers = listOf(Regex("""(?i)\bwhat (are|did|have) (listed )?companies (doing|do|done|been doing)\b"""), Regex("""(?i)\b(corporate|company) acts\b"""))
    override val visuals = listOf(
        Visual("actwheel", "Wheel of company acts in NSE filings", Family.EVENTS, "To see at a glance what listed companies have been doing over the last three days",
            "Which kinds of corporate act are running hot right now", keywords = listOf("acts", "filings", "announcements", "events", "wheel")),
        Visual("netbars", "Companies with the most material filings", Family.EVENTS, "To find the companies with the most going on in their exchange filings",
            "Which companies to read up on first", keywords = listOf("busiest", "companies", "filings", "active")),
        Visual("block:table", "Newest material filings, one line each", Family.EVENTS, "To read the latest non-routine filings without opening each PDF",
            "Which filing is worth opening next", keywords = listOf("latest", "filings", "announcements", "list")),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val q = arg.trim().removePrefix("@")
        val focus = if (q.isEmpty()) null else ActsWire.actOf(q).takeUnless { q.uppercase() in f.names() } ?: return ActsWireLanes.run(q, f)
        val from = f.today.minusDays(2)
        return build(ActsWire.market(f, from, f.today), from, f.today, focus)
    }

    fun build(all: List<Filing>, from: LocalDate, to: LocalDate, focus: Act? = null): String {
        if (all.isEmpty()) return Card.error(ActsWire.NO_REPLY)
        val material = all.filter { it.material }
        val shown = if (focus == null) material else material.filter { it.act == focus }
        val span = ActsWire.span(from, to)
        if (shown.isEmpty()) return Card.error("NSE lists ${all.size} announcements for $span, but none is ${focus?.label?.let { "a filing about: $it" } ?: "more than a routine filing"}.", "/acts", "/actsmix")
        val counts = material.groupingBy { it.act }.eachCount()
        val groups = ActsWire.LANES.map { l ->
            mapOf("label" to l.label, "color" to l.color, "items" to Act.entries.filter { it.group == l.kind }.mapNotNull { a -> counts[a]?.let { mapOf("label" to ActsWire.short(a), "name" to a.label, "value" to it) } })
        }
        val busiest = shown.groupBy { it.symbol }.entries.sortedWith(compareByDescending<Map.Entry<String, List<Filing>>> { it.value.size }.thenBy { it.key }).take(8)
        val top = ActsWire.tally(counts.map { ActsWire.short(it.key) to it.value }, 3)
        val days = ChronoUnit.DAYS.between(from, to) + 1
        val what = focus?.label?.let { "$it filings" } ?: "material filings"
        return Card("Company acts · $span · NSE filings", "blue")
            .headline("${ActsWire.count(shown.size)} $what in $days days", "of ${ActsWire.count(all.size)} NSE announcements · most common: $top")
            .viz("actwheel", 250, mapOf("centre" to ActsWire.count(material.size), "centreLabel" to "material", "unit" to "filings", "listLabel" to "Top acts", "groups" to groups),
                "One spoke per act, as long as its number of filings · ${ActsWire.count(all.size - material.size)} routine and investor-meet filings are left out")
            .viz("netbars", 70 + 24 * busiest.size, mapOf("unit" to "", "horizontal" to true, "color" to "blue", "yLabel" to "Company", "xLabel" to "${what.replaceFirstChar { it.uppercase() }} in $days days",
                "items" to busiest.map { (symbol, list) -> mapOf("label" to symbol, "value" to list.size, "note" to list.map { ActsWire.short(it.act) }.distinct().take(4).joinToString(", ")) }),
                "Companies that filed the most ${if (focus == null) "non-routine news" else focus.label.lowercase() + " filings"} · tap a bar for what it was")
            .table("Newest first", listOf("Company", "What it filed"), ActsWire.rows(shown))
            .pills("/actsmix", "/exits", "/mna", "/orderwins", "/radar")
            .sources("NSE")
            .json("NSE company filings $span: ${all.size} announcements, ${material.size} material (the rest routine or investor-meet notices). Most common acts: $top. " +
                "Most filings: ${busiest.take(4).joinToString(", ") { "${it.key} (${it.value.size})" }}. Acts are assigned on the phone by keyword rules. Source: NSE.")
    }
}

/** /actsmix — six days of NSE filings as a grid (kind of act × day) and by the time of day they were filed. */
object ActsWireMix : Feature {
    override val id = "actsmix"
    override val usage = "/actsmix"
    override val help = "Six days of NSE filings: which kinds of act were filed on which day, and how many land after the close"
    override val group = Group.MARKET
    override val method = ActsWire.METHOD + " Time slots use the time NSE received the filing (IST): pre-open before 09:15, market hours to 15:30, evening to 20:00, night after that."
    override val visuals = listOf(
        Visual("heatgrid", "Kinds of company act by day (6 days)", Family.EVENTS, "To see which kinds of corporate news clustered on which day this week",
            "Whether deal, capital or people news is building up or fading", keywords = listOf("acts", "week", "days", "heat", "filings")),
        Visual("groupbars", "Filings by time of day: material vs routine", Family.EVENTS, "To see when in the day companies send their filings to the exchange",
            "How much news arrives after the close, to read before the next open", keywords = listOf("time", "after hours", "close", "filings")),
        Visual("block:verdict", "When the news lands: the week in four facts", Family.EVENTS, "To get the busiest day, the commonest act and the after-close share in one box",
            "When to check filings so that nothing material is missed", keywords = listOf("busiest", "after close", "summary")),
    )
    private val SLOTS = listOf("Pre-open" to LocalTime.of(9, 15), "Market" to LocalTime.of(15, 30), "Evening" to LocalTime.of(20, 0), "Night" to LocalTime.MAX)
    private val COLUMN = DateTimeFormatter.ofPattern("EEE d", Locale.ENGLISH)
    private val LONG_DAY = DateTimeFormatter.ofPattern("EEE d MMM", Locale.ENGLISH)

    override suspend fun run(arg: String, f: Fetch): String = coroutineScope {
        val latest = async { ActsWire.market(f, f.today.minusDays(2), f.today) }
        val earlier = async { ActsWire.market(f, f.today.minusDays(5), f.today.minusDays(3)) }
        build(latest.await() + earlier.await())
    }

    private fun slot(f: Filing) = SLOTS.indexOfFirst { f.at.toLocalTime() < it.second }.coerceAtLeast(0)

    fun build(all: List<Filing>): String {
        val material = all.filter { it.material }
        if (material.isEmpty()) return Card.error(if (all.isEmpty()) ActsWire.NO_REPLY else "NSE lists ${all.size} announcements for these days, all of them routine.")
        val days = all.map { it.day }.distinct().sorted().takeLast(7)
        val cells = ActsWire.LANES.map { l -> days.map { d -> material.count { it.act.group == l.kind && it.day == d } } }
        val kinds = ActsWire.LANES.mapIndexed { i, l -> l.label to cells[i].sum() }
        val afterClose = material.count { slot(it) >= 2 }
        val share = Math.round(afterClose * 100.0 / material.size)
        val busiest = days.maxBy { d -> all.count { it.day == d } }
        val topAct = material.groupingBy { it.act }.eachCount().maxBy { it.value }
        val span = ActsWire.span(days.first(), days.last())
        return Card("Acts mix · $span · NSE filings", "violet")
            .headline("${ActsWire.count(material.size)} material of ${ActsWire.count(all.size)} filings", "${days.size} days · ${ActsWire.tally(kinds)}")
            .viz("heatgrid", 290, mapOf("rows" to ActsWire.LANES.map { it.label }, "cols" to days.map { it.format(COLUMN) }, "cells" to cells, "min" to 0, "max" to (cells.flatten().maxOrNull() ?: 0).coerceAtLeast(1),
                "unit" to "filings", "xLabel" to "Day", "yLabel" to "Kind of act", "digits" to 0), "Material filings of each kind on each day · routine and investor-meet filings left out")
            .viz("groupbars", 230, mapOf("unit" to "filings", "xLabel" to "Time NSE received it (IST)", "series" to listOf("Material", "Routine"),
                "items" to SLOTS.indices.map { i -> mapOf("label" to SLOTS[i].first, "values" to listOf(material.count { slot(it) == i }, all.count { !it.material && slot(it) == i })) }),
                "Pre-open: before 09:15 · market: to 15:30 · evening: to 20:00 · night: later")
            .verdict("When the news lands", "$share% after close", "blue",
                "$afterClose of ${material.size} material filings in ${days.size} days reached NSE after the 15:30 close, so the market first trades on them in the next session.",
                listOf(
                    Card.VerdictItem("Busiest day", "${busiest.format(LONG_DAY)} · ${all.count { it.day == busiest }} filings"),
                    Card.VerdictItem("Most common act", "${topAct.key.label} · ${topAct.value}"),
                    Card.VerdictItem("Material share", "${Math.round(material.size * 100.0 / all.size)}% of ${ActsWire.count(all.size)} filings"),
                    Card.VerdictItem("Filed at night", "${material.count { slot(it) == 3 }} material after 20:00"),
                ))
            .pills("/acts", "/exits", "/capitalacts", "/mna", "/radar")
            .sources("NSE")
            .json("NSE filings $span: ${all.size} announcements, ${material.size} material. By kind: ${ActsWire.tally(kinds, 7)}. Busiest day ${busiest.format(LONG_DAY)} (${all.count { it.day == busiest }} filings). " +
                "$afterClose of ${material.size} material filings ($share%) arrived after the 15:30 close. Most common act: ${topAct.key.label} (${topAct.value}). Source: NSE.")
    }
}

/** /mna — a month of acquisitions, mergers and demergers, stake sales and open offers, from the filings made under those subjects. */
object ActsWireMna : Feature {
    override val id = "mna"
    override val usage = "/mna"
    override val help = "Deals in the last 30 days of NSE filings: acquisitions, mergers, stake sales and open offers, with sizes"
    override val group = Group.MARKET
    override val method = ActsWire.METHOD + " Reads the filings made under NSE's subjects Acquisition, Amalgamation/Merger, Scheme of Arrangement, Sale or disposal and Public Announcement-Open Offer. " +
        "A new subsidiary being set up, filed under Acquisition, is not counted as a deal."
    override val triggers = listOf(Regex("""(?i)\b(m&a|mergers? (and|&) acquisitions?) (deals?|activity|filings|this month|now)\b"""))
    override val visuals = listOf(
        Visual("swimlane", "Deal lanes: a month of M&A filings", Family.EVENTS, "To see who is buying, merging, selling a stake or facing an open offer, day by day",
            "Whether deal activity is picking up, and which deals are the big ones", keywords = listOf("acquisition", "merger", "stake sale", "open offer", "deals", "takeover")),
        Visual("netbars", "Largest deal sizes stated in filings", Family.EVENTS, "To rank the month's deals by the rupee size the company itself disclosed",
            "Which deals are large enough to matter for the company", keywords = listOf("deal size", "consideration", "acquisition", "biggest")),
        Visual("block:table", "Latest deal filings with what was said", Family.EVENTS, "To read the newest acquisition, merger and stake-sale filings in one line each",
            "Which deal filing to open and read in full", keywords = listOf("deals", "latest", "acquisition", "merger")),
    )
    private val SUBJECTS = listOf("Acquisition", "Amalgamation/Merger", "Scheme of Arrangement", "Sale or disposal", "Public Announcement-Open Offer")
    private val TYPES = listOf(Triple("Acquisition", "blue", setOf(Act.ACQUISITION, Act.STAKE_BUY)), Triple("Merger/demerger", "violet", setOf(Act.MERGER)),
        Triple("Stake sale", "saffron", setOf(Act.STAKE_SALE)), Triple("Open offer", "pink", setOf(Act.OPEN_OFFER)))

    override suspend fun run(arg: String, f: Fetch): String = build(ActsWire.bySubject(f, SUBJECTS), f.today)

    fun build(all: List<Filing>, today: LocalDate): String {
        if (all.isEmpty()) return Card.error(ActsWire.NO_REPLY)
        fun type(f: Filing) = TYPES.indexOfFirst { f.act in it.third }
        val deals = all.filter { type(it) >= 0 }
        if (deals.isEmpty()) return Card.error("No acquisition, merger, stake-sale or open-offer filing on NSE in the last 30 days.", "/acts")
        val sized = ActsWire.sized(deals)
        val counts = TYPES.mapIndexed { i, t -> t.first to deals.count { type(it) == i } }
        val from = today.minusDays(30)
        val card = Card("Deals · ${ActsWire.span(from, today)} · NSE filings", "blue")
            .headline("${deals.size} deal filings in 30 days", ActsWire.tally(counts) + (sized.firstOrNull()?.let { " · largest stated: ${it.symbol} ${ActsWire.cr(it.sizeCr!!)}" } ?: ""))
            .viz("swimlane", 260, mapOf("from" to from.toString(), "to" to today.toString(), "yLabel" to "Deal type", "xLabel" to "Filing date", "unit" to "₹ Cr",
                "lanes" to TYPES.map { mapOf("label" to it.first, "color" to it.second) }, "items" to deals.map { ActsWire.dot(it, type(it)) }),
                "One dot per filing · ${all.size - deals.size} filings under these subjects that set up or fund a subsidiary are left out · tap a dot")
        if (sized.isNotEmpty()) card.viz("netbars", 70 + 24 * sized.size, ActsWire.sizeBars(sized) { "${ActsWire.short(it.act)} · ${ActsWire.day(it.day)}" },
            "The first rupee total each filing states: a price paid, an investment or an issue made for the deal — read the filing before relying on it")
        return card.table("Newest first", listOf("Company", "What it filed"), ActsWire.rows(deals))
            .pills("/fundraise", "/capitalacts", "/orderwins", "/deals", "/acts")
            .sources("NSE")
            .json("NSE deal filings ${ActsWire.span(from, today)}: ${deals.size} in all — ${counts.joinToString(", ") { "${it.first} ${it.second}" }}. " +
                (if (sized.isEmpty()) "" else "Largest sizes stated: ${sized.take(4).joinToString(", ") { "${it.symbol} ${ActsWire.cr(it.sizeCr!!)}" }}. ") +
                "Latest: ${deals.take(3).joinToString("; ") { "${it.symbol} (${ActsWire.short(it.act)}, ${ActsWire.day(it.day)})" }}. Source: NSE.")
    }
}

/** /fundraise — a month of capital raising: QIPs, preferential issues and warrants, rights issues and debt, by route and by size. */
object ActsWireFundRaise : Feature {
    override val id = "fundraise"
    override val usage = "/fundraise"
    override val help = "Who is raising money: 30 days of QIP, preferential, rights and debt filings on NSE, by route and size"
    override val group = Group.MARKET
    override val method = ActsWire.METHOD + " Reads the filings made under NSE's subjects Issue of Securities, Qualified Institutional Placement, Preferential issue and Rights Issue. " +
        "A size is the issue size or the 'up to' limit the filing states: an approval or a plan, not money already raised. Staff stock-option filings are left out."
    override val triggers = listOf(Regex("""(?i)\bwho is raising (money|funds|capital)\b"""), Regex("""(?i)\b(qip|rights issue|preferential issue)s? (this month|filings|pipeline)\b"""))
    override val visuals = listOf(
        Visual("donut", "Fund-raising filings by route", Family.PRIMARY, "To see how listed companies are raising money this month: QIP, preferential, rights or debt",
            "Whether fresh equity or debt is the route companies are choosing", keywords = listOf("qip", "preferential", "rights issue", "ncd", "fund raise", "dilution")),
        Visual("netbars", "Largest fund raises by stated size", Family.PRIMARY, "To rank the month's fund-raising plans by the size each company disclosed",
            "Which raises are big enough to change a company's capital base", keywords = listOf("fund raise", "issue size", "qip", "biggest")),
        Visual("block:table", "Latest fund-raising filings in one line", Family.EVENTS, "To read the newest QIP, preferential, rights and debt filings one line each",
            "Which fund-raising filing to open and read in full", keywords = listOf("fund raise", "latest", "issue")),
    )
    private val SUBJECTS = listOf("Issue of Securities", "Qualified Institutional Placement", "Preferential issue", "Rights Issue")
    private val ROUTES = listOf(Triple(Act.QIP, "QIP placement", "blue"), Triple(Act.PREFERENTIAL, "Preferential", "violet"), Triple(Act.RIGHTS_ISSUE, "Rights issue", "saffron"),
        Triple(Act.DEBT_RAISE, "Debt / NCD", "green"), Triple(Act.IPO, "IPO / listing", "pink"), Triple(Act.FUND_RAISE, "Route not named", "muted"))

    override suspend fun run(arg: String, f: Fetch): String = build(ActsWire.bySubject(f, SUBJECTS), f.today)

    fun build(all: List<Filing>, today: LocalDate): String {
        if (all.isEmpty()) return Card.error(ActsWire.NO_REPLY)
        val raises = all.filter { it.act.group == Kind.CAPITAL }
        if (raises.isEmpty()) return Card.error("No fund-raising filing on NSE in the last 30 days.", "/acts")
        val routes = ROUTES.map { it to raises.count { r -> r.act == it.first } }.filter { it.second > 0 }
        val sized = ActsWire.sized(raises)
        val from = today.minusDays(30)
        val card = Card("Fund raising · ${ActsWire.span(from, today)} · NSE filings", "violet")
            .headline("${raises.size} fund-raising filings in 30 days", ActsWire.tally(routes.map { it.first.second to it.second }, 3) + (sized.firstOrNull()?.let { " · largest: ${it.symbol} ${ActsWire.cr(it.sizeCr!!)}" } ?: ""))
            .viz("donut", 220, mapOf("centre" to raises.size, "centreLabel" to "filings", "nameLabel" to "Route", "valueLabel" to "Filings", "unit" to "",
                "items" to routes.map { (r, n) -> mapOf("label" to r.second, "value" to n, "color" to r.third) }), "How companies say they will raise money · one slice per route, by number of filings")
        if (sized.isNotEmpty()) card.viz("netbars", 70 + 24 * sized.size, ActsWire.sizeBars(sized) { "${ActsWire.short(it.act)} · ${ActsWire.day(it.day)}" },
            "Issue size or 'up to' limit stated in the filing: an approval or a plan, not money already raised")
        return card.table("Newest first", listOf("Company", "What it filed"), ActsWire.rows(raises))
            .pills("/capitalacts", "/mna", "/ipo", "/exits", "/acts")
            .sources("NSE")
            .json("NSE fund-raising filings ${ActsWire.span(from, today)}: ${raises.size} — ${routes.joinToString(", ") { "${it.first.second} ${it.second}" }}. " +
                (if (sized.isEmpty()) "" else "Largest sizes stated (limits or plans, not money raised): ${sized.take(4).joinToString(", ") { "${it.symbol} ${ActsWire.cr(it.sizeCr!!)}" }}. ") + "Source: NSE.")
    }
}

/** /exits — who left and who joined: three days of resignations, retirements and appointments, by role. */
object ActsWireExits : Feature {
    override val id = "exits"
    override val usage = "/exits"
    override val help = "Who left and who joined: 3 days of resignations and appointments in NSE filings, by role"
    override val group = Group.MARKET
    override val method = ActsWire.METHOD + " The role is the first one named in the filing, then in NSE's summary, checked in this order: CFO, company secretary, auditor, " +
        "independent or non-executive director, MD / CEO / chair, other director, senior management. An exit is a resignation, retirement, end of term or death in office."
    override val triggers = listOf(Regex("""(?i)\b(who|which) (cfo|ceo|md|director|auditor)s? (resigned|quit|left)\b"""), Regex("""(?i)\b(management|top[- ]level|cfo|ceo|auditor) (exits|resignations)\b"""))
    override val visuals = listOf(
        Visual("swimlane", "Exits and appointments by role, day by day", Family.EVENTS, "To see which companies lost or named a CEO, CFO, auditor or director in the last three days",
            "Whether a company's management change needs a closer look", keywords = listOf("resignation", "cfo", "ceo", "auditor", "director", "management change")),
        Visual("donut", "Who is leaving: exits by role", Family.EVENTS, "To see what share of the latest exits are top management, auditors or board members",
            "How serious the current wave of exits is", keywords = listOf("exits", "resignation", "roles", "management")),
        Visual("block:table", "Exits to know, most senior role first", Family.EVENTS, "To read the latest exits with the role and the company's own line",
            "Which exit to investigate before trusting the company's story", keywords = listOf("exits", "resignation", "cfo", "auditor")),
    )
    private class Role(val label: String, val rank: Int, pattern: String) { val re = Regex(pattern) }
    private val ROLES = listOf(
        Role("CFO (finance)", 1, """chief financial officer|\bcfo\b"""), Role("Co. secretary", 3, """company secretary|compliance officer"""), Role("Auditor", 2, """auditor"""),
        Role("Indep. director", 4, """independent director|non[- ]*executive|nominee director"""), Role("MD / CEO", 0, """managing director|chief executive|\bceo\b|chairman|chairperson"""),
        Role("Director", 5, """director"""), Role("Senior mgmt", 6, """senior management|\bsmp\b|key managerial|\bkmp\b|chief [a-z&, ]{3,40}officer|president|\bhead\b"""),
    )
    private val UNNAMED = Role("Not stated", 7, """\b\B""")
    private val LEFT = Regex("""resign|cessation|ceas|vacancy|retire""")

    override suspend fun run(arg: String, f: Fetch): String {
        val from = f.today.minusDays(2)
        return build(ActsWire.market(f, from, f.today), from, f.today)
    }

    private fun role(f: Filing): Role {
        if (f.act == Act.AUDITOR) return ROLES[2]
        for (words in listOfNotNull(f.own, f.voice, f.subject.takeUnless { it.contains("KMP") })) ROLES.firstOrNull { it.re.containsMatchIn(words.lowercase()) }?.let { return it }
        return UNNAMED
    }
    private fun left(f: Filing) = f.act == Act.RESIGNATION || f.act == Act.AUDITOR && LEFT.containsMatchIn("${f.subject} ${f.text}".lowercase())

    fun build(all: List<Filing>, from: LocalDate, to: LocalDate): String {
        if (all.isEmpty()) return Card.error(ActsWire.NO_REPLY)
        val people = all.filter { it.act.group == Kind.PEOPLE }.map { it to role(it) }
        val exits = people.filter { left(it.first) }
        if (exits.isEmpty()) return Card.error("No resignation or other exit in NSE filings for ${ActsWire.span(from, to)}.", "/acts")
        val lanes = people.map { it.second }.distinct().sortedBy { it.rank }
        val byRole = lanes.map { r -> r to exits.count { it.second == r } }.filter { it.second > 0 }
        val joins = people.size - exits.size
        val span = ActsWire.span(from, to)
        return Card("Exits & appointments · $span · NSE filings", "saffron")
            .headline("${exits.size} exits · $joins appointments", "in ${ChronoUnit.DAYS.between(from, to) + 1} days · exits: " + byRole.take(4).joinToString(" · ") { "${it.second} ${it.first.label}" })
            .viz("swimlane", 60 + 30 * lanes.size, mapOf("from" to from.toString(), "to" to to.toString(), "yLabel" to "Role", "xLabel" to "When it was filed",
                "legend" to listOf(listOf("Exit", "red"), listOf("Appointment", "green")), "lanes" to lanes.map { mapOf("label" to it.label) },
                "items" to people.map { (f, r) -> ActsWire.dot(f, lanes.indexOf(r), tone = if (left(f)) "down" else "up", sized = false) }),
                "One dot per filing, placed at the time NSE received it · the number on the right counts the lane · tap a dot")
            .viz("donut", 210, mapOf("centre" to exits.size, "centreLabel" to "exits", "nameLabel" to "Role", "valueLabel" to "Exits", "unit" to "",
                "items" to byRole.map { (r, n) -> mapOf("label" to r.label, "value" to n) }), "Resignations, retirements, ends of term and deaths in office, by the role named in the filing")
            .table("Exits, most senior role first", listOf("Company", "Who left"), ActsWire.rows(exits.sortedBy { it.second.rank }.map { it.first }) { f -> people.first { it.first === f }.second.label })
            .pills("/acts", "/actsmix", "/mna", "/redflags", "/radar")
            .sources("NSE")
            .json("NSE filings $span: ${exits.size} exits and $joins appointments. Exits by role: ${byRole.joinToString(", ") { "${it.first.label} ${it.second}" }}. " +
                "Most senior: ${exits.sortedBy { it.second.rank }.take(4).joinToString("; ") { "${it.first.symbol} (${it.second.label})" }}. Source: NSE.")
    }
}

/** /orderwins — a month of orders and contracts won, ranked by the value the filing states and laid on a calendar. */
object ActsWireOrders : Feature {
    override val id = "orderwins"
    override val usage = "/orderwins"
    override val help = "Orders and contracts won in the last 30 days of NSE filings: the biggest by stated value, day by day"
    override val group = Group.MARKET
    override val method = ActsWire.METHOD + " Reads the filings made under NSE's subjects Bagging/Receiving of orders/contracts and Awarding of order(s)/contract(s); an order that was " +
        "terminated or cancelled is left out. The size is what the filing states: usually the order value, sometimes a project cost or a premium."
    override val triggers = listOf(Regex("""(?i)\b(who|which compan(y|ies)) (won|bagged|got) (new |big )?(orders?|contracts?)\b"""), Regex("""(?i)\b(new|latest|recent|big(gest)?) order wins\b"""))
    override val visuals = listOf(
        Visual("netbars", "Biggest orders won, by stated value", Family.EVENTS, "To rank the month's order wins by the rupee value each company disclosed",
            "Which order wins are large enough to move a company's revenue", keywords = listOf("order win", "contract", "order book", "biggest", "letter of award")),
        Visual("calheat", "Order-win calendar: filings per day", Family.EVENTS, "To see on which days order announcements came in, and how many",
            "Whether order flow is steady or bunched into a few days", keywords = listOf("orders", "calendar", "daily", "contracts")),
        Visual("block:table", "Largest order filings with what was won", Family.EVENTS, "To read who won what from whom, largest stated value first",
            "Which order filing to open and read in full", keywords = listOf("orders", "contracts", "latest")),
    )
    private val SUBJECTS = listOf("Bagging/Receiving of orders/contracts", "Awarding of order(s)/contract(s)")

    override suspend fun run(arg: String, f: Fetch): String = build(ActsWire.bySubject(f, SUBJECTS), f.today)

    fun build(all: List<Filing>, today: LocalDate): String {
        if (all.isEmpty()) return Card.error(ActsWire.NO_REPLY)
        val orders = all.filter { it.act == Act.ORDER_WIN }
        if (orders.isEmpty()) return Card.error("No order or contract win in NSE filings in the last 30 days.", "/acts")
        val sized = ActsWire.sized(orders)
        val stated = orders.count { it.sizeCr != null }
        val from = today.minusDays(30)
        val byDay = orders.groupBy { it.day }
        val card = Card("Order wins · ${ActsWire.span(from, today)} · NSE filings", "green")
            .headline("${orders.size} order filings in 30 days", "$stated state a value" + (sized.firstOrNull()?.let { " · largest: ${it.symbol} ${ActsWire.cr(it.sizeCr!!)}" } ?: "") + " · ${byDay.size} days with orders")
        if (sized.isNotEmpty()) card.viz("netbars", 70 + 24 * sized.size, ActsWire.sizeBars(sized) { "${ActsWire.day(it.day)} · ${ActsWire.clip(it.gist, 44)}" },
            "The value each filing states — usually the order value, sometimes a project cost or a premium; tap a bar for the order")
        return card.viz("calheat", 280, mapOf("from" to from.toString(), "to" to today.toString(), "unit" to "filings", "color" to "green",
                "days" to byDay.map { (d, list) -> mapOf("date" to d.toString(), "value" to list.size, "note" to list.map { it.symbol }.distinct().take(5).joinToString(", ")) }),
                "Order and contract filings received by NSE each day · tap a day for the companies")
            .table("Largest stated value first", listOf("Company", "What it won"), ActsWire.rows(orders.distinctBy { it.symbol to it.sizeCr }.sortedByDescending { it.sizeCr ?: -1.0 }) { "" })
            .pills(*listOfNotNull("/acts", "/mna", "/fundraise", sized.firstOrNull()?.let { "/actlanes ${it.symbol}" }, "/radar").toTypedArray())
            .sources("NSE")
            .json("NSE order-win filings ${ActsWire.span(from, today)}: ${orders.size}, of which $stated state a value. " +
                (if (sized.isEmpty()) "" else "Largest stated: ${sized.take(5).joinToString(", ") { "${it.symbol} ${ActsWire.cr(it.sizeCr!!)}" }}. ") +
                "Busiest day: ${byDay.maxBy { it.value.size }.let { "${ActsWire.day(it.key)} (${it.value.size} filings)" }}. Source: NSE.")
    }
}

/** /ratingacts — a month of credit-rating actions reported to NSE: reaffirmed, upgraded, downgraded, new or withdrawn. */
object ActsWireRatings : Feature {
    override val id = "ratingacts"
    override val usage = "/ratingacts"
    override val help = "Credit-rating actions reported to NSE in 30 days: upgrades, downgrades, new and withdrawn, by grade"
    override val group = Group.MARKET
    override val method = "NSE's credit-rating disclosures for the last 30 days, as filed by issuers of listed debt. NSE repeats an action for every bond (ISIN) it covers, so the rows are " +
        "reduced to one per issuer, agency, action, rating, outlook and day. The action is NSE's own field; an 'Other' action uses the issuer's note (withdrawn, affirmed, assigned). " +
        "The grade band is read from the rating symbol, ignoring the agency's prefix."
    override val triggers = listOf(Regex("""(?i)\b(credit )?rating (upgrades?|downgrades?|actions|changes)\b"""))
    override val visuals = listOf(
        Visual("donut", "Credit-rating actions by type", Family.EVENTS, "To see how many ratings were reaffirmed, upgraded, downgraded, newly assigned or withdrawn this month",
            "Whether credit quality among debt issuers is improving or slipping", keywords = listOf("credit rating", "upgrade", "downgrade", "withdrawn", "crisil", "icra")),
        Visual("netbars", "Rating actions by grade band", Family.EVENTS, "To see which rating grades the month's actions sit in, from AAA down",
            "How much of the rating activity is in top-grade versus weaker paper", keywords = listOf("rating grade", "aaa", "credit quality", "bonds")),
        Visual("block:table", "Rating changes: issuer, agency, was and now", Family.EVENTS, "To read the upgrades, downgrades, new ratings and withdrawals with the old and new grade",
            "Which issuer's credit standing changed and in which direction", keywords = listOf("rating change", "upgrade", "downgrade", "issuer")),
    )
    class Action(val issuer: String, val agency: String, val kind: String, val now: String, val was: String, val outlook: String, val on: LocalDate)
    private val KINDS = listOf("Reaffirmed" to "blue", "Upgraded" to "green", "Downgraded" to "red", "New rating" to "violet", "Withdrawn" to "saffron", "Other" to "muted")
    private val CHANGE_ORDER = listOf("Downgraded", "Upgraded", "New rating", "Withdrawn", "Other")
    private val BANDS = listOf("AAA", "AA", "A", "BBB", "Below BBB", "Short-term", "No grade")
    private val AGENCY = Regex("""\[?ICRA]?|CRISIL|CARE|IND|IVR|ACUITE|BWR|PP-?MLD""")
    private val GRADE = Regex("""(?<![A-Z])(AAA|AA|A[1-4]|A|BBB|BB|B|C|D)(?![A-Z])""")
    private val SUFFIX = Regex("""\b(ltd|limited|the)\b\.?""")

    override suspend fun run(arg: String, f: Fetch): String {
        val from = f.today.minusDays(30)
        val json = runCatching { f.nse("corporate-credit-rating?index=equities" + ActsWire.window(from, f.today)) }.getOrDefault("")
        return build(json, from, f.today, f.names())
    }

    private fun kind(action: String, note: String) = when {
        action.startsWith("Reaffirm", true) || note.startsWith("Affirm", true) || note.startsWith("Reaffirm", true) -> "Reaffirmed"
        action.startsWith("Upgrade", true) -> "Upgraded"
        action.startsWith("Downgrade", true) -> "Downgraded"
        action.equals("New", true) || note.startsWith("Assign", true) -> "New rating"
        note.startsWith("Withdraw", true) -> "Withdrawn"
        else -> "Other"
    }

    fun band(rating: String): String = when (val g = GRADE.find(rating.uppercase().replace(AGENCY, " "))?.value) {
        null -> "No grade"
        "AAA", "AA", "A", "BBB" -> g
        "BB", "B", "C", "D" -> "Below BBB"
        else -> "Short-term"
    }

    /** NSE's rows → one action per issuer, agency, action, rating, outlook and day, newest first. */
    fun actions(rows: List<com.google.gson.JsonObject>): List<Action> = rows.mapNotNull { o ->
        val on = runCatching { LocalDateTime.parse(o.s("BroadcastDateTime"), ActsWire.STAMP).toLocalDate() }.getOrNull() ?: return@mapNotNull null
        Action(o.s("CompanyName"), o.s("NameOfCRAgency"), kind(o.s("RatingAction"), o.s("SpecifyOthRatingActn")), o.s("CreditRating"), o.s("CreditRatingEarlier"), o.s("Outlook"), on)
    }.distinctBy { listOf(it.issuer, it.agency, it.kind, it.now, it.outlook, it.on) }.sortedByDescending { it.on }

    private fun agency(a: Action) = a.agency.substringBefore(' ').let { if (it == "India") "India Ratings" else it }
    private fun key(name: String) = name.lowercase().replace(SUFFIX, "").replace(Regex("""[^a-z0-9]+"""), " ").trim()

    fun build(json: String, from: LocalDate, to: LocalDate, names: Map<String, String> = emptyMap()): String {
        val rows = J.arr(json, "data")
        val actions = actions(rows)
        if (actions.isEmpty()) return Card.error("NSE didn't send its credit-rating disclosures just now. Try again in a minute.")
        val kinds = KINDS.map { it to actions.count { a -> a.kind == it.first } }.filter { it.second > 0 }
        val bands = BANDS.map { b -> b to actions.filter { band(it.now.ifBlank { it.was }) == b } }.filter { it.second.isNotEmpty() }
        val symbols = names.entries.associate { key(it.value) to it.key }
        val changed = actions.filter { it.kind != "Reaffirmed" }
        val changes = changed.sortedBy { c -> CHANGE_ORDER.indexOf(c.kind) }.ifEmpty { actions }
        fun n(kind: String) = actions.count { it.kind == kind }
        val span = ActsWire.span(from, to)
        return Card("Credit-rating actions · $span · NSE", if (n("Downgraded") > n("Upgraded")) "red" else "blue")
            .headline("${actions.size} rating actions in 30 days", "${n("Upgraded")} upgraded · ${n("Downgraded")} downgraded · ${n("New rating")} new · ${n("Withdrawn")} withdrawn · ${n("Reaffirmed")} reaffirmed")
            .viz("donut", 220, mapOf("centre" to actions.size, "centreLabel" to "actions", "nameLabel" to "Action", "valueLabel" to "Count", "unit" to "",
                "items" to kinds.map { (k, c) -> mapOf("label" to k.first, "value" to c, "color" to k.second) }),
                "One action per issuer, agency, rating and day · NSE's ${ActsWire.count(rows.size)} rows repeat it for every bond")
            .viz("netbars", 70 + 24 * bands.size, mapOf("unit" to "", "horizontal" to true, "color" to "violet", "yLabel" to "Grade now", "xLabel" to "Rating actions in 30 days",
                "items" to bands.map { (b, list) -> mapOf("label" to b, "value" to list.size, "note" to list.map { it.issuer }.distinct().take(2).joinToString(", ") { ActsWire.clip(it, 22) }) }),
                "Long-term grades from AAA down · short-term covers A1 to A4 · no grade: withdrawn or not stated")
            .table(if (changed.isEmpty()) "Latest actions" else "Changes: downgrades and upgrades first", listOf("Issuer", "Agency", "Was → now", "Action"), changes.take(12).map { a ->
                Card.TableRow(listOf(symbols[key(a.issuer)] ?: ActsWire.clip(a.issuer.replace(SUFFIX, "").trim(), 26), agency(a),
                    "${ActsWire.clip(a.was.ifBlank { "—" }, 12)} → ${ActsWire.clip(a.now.ifBlank { "—" }, 12)}", a.kind),
                    listOf("", "", "", when (a.kind) { "Upgraded" -> "up"; "Downgraded" -> "down"; "Withdrawn" -> "warn"; "New rating" -> "blue"; else -> "" }))
            })
            .pills("/acts", "/fundraise", "/capitalacts", "/redflags", "/sebi")
            .sources("NSE")
            .json("Credit-rating actions reported to NSE $span: ${actions.size} — ${kinds.joinToString(", ") { "${it.first.first} ${it.second}" }}. By grade now: ${bands.joinToString(", ") { "${it.first} ${it.second.size}" }}. " +
                "Changes: ${changes.take(4).joinToString("; ") { "${it.issuer} ${it.kind.lowercase()} by ${agency(it)}${if (it.was.isNotBlank() && it.now.isNotBlank() && it.was != it.now) " (${it.was} → ${it.now})" else ""}" }}. Source: NSE.")
    }
}

/** /actlanes SYMBOL — one company's year of filings as swim lanes: what it did, of which kind, and when. */
object ActsWireLanes : Feature {
    override val id = "actlanes"
    override val usage = "/actlanes RELIANCE"
    override val help = "One company's year of acts from its NSE filings: deals, capital, people, business and legal, on a timeline"
    override val group = Group.STOCK
    override val method = ActsWire.METHOD + " Covers the company's NSE announcements of the last twelve months."
    override val triggers = listOf(Regex("""(?i)\bwhat (has|did) (?<sym>@?[A-Za-z][A-Za-z0-9&\- ]{1,24}?) (been doing|do|done) (this|last|in the) (past )?year\b"""))
    override val visuals = listOf(
        Visual("swimlane", "A company's year of acts, lane by lane", Family.EVENTS, "To see what one company actually did over twelve months: deals, fund raises, exits, orders, legal",
            "Whether the company's own filings back the story told about it", "RELIANCE", listOf("company", "timeline", "acts", "year", "filings", "history")),
        Visual("actwheel", "A company's acts by kind (12 months)", Family.EVENTS, "To see which kinds of act dominate one company's filings over a year",
            "What the company spends its announcements on: deals, capital or compliance", "RELIANCE", listOf("company", "acts", "mix", "wheel")),
        Visual("block:table", "A company's latest material filings", Family.EVENTS, "To read one company's newest non-routine filings in one line each",
            "Which of the company's filings to open and read in full", "RELIANCE", listOf("company", "latest", "filings")),
    )

    override suspend fun run(arg: String, f: Fetch): String {
        val symbol = f.resolve(arg) ?: return Card.error("Which company? Try /actlanes RELIANCE.", "/actlanes RELIANCE", "/acts")
        return build(symbol, ActsWire.company(f, symbol), f.today)
    }

    fun build(symbol: String, all: List<Filing>, today: LocalDate): String {
        val material = all.filter { it.material }
        if (material.isEmpty()) return Card.error(if (all.isEmpty()) "NSE lists no announcements for $symbol in the last 12 months. Check the symbol, or try again in a minute."
            else "$symbol made ${all.size} NSE filings in 12 months, all of them routine or investor-meet notices.", "/announcements $symbol")
        val lanes = ActsWire.LANES.filter { l -> material.any { it.act.group == l.kind } }
        val counts = material.groupingBy { it.act }.eachCount()
        val kinds = lanes.map { l -> l.label to material.count { it.act.group == l.kind } }
        val from = today.minusMonths(12)
        val latest = material.first()
        return Card("$symbol · acts · ${ActsWire.dayYear(from)} – ${ActsWire.dayYear(today)} · NSE filings", "blue")
            .headline("${material.size} material filings in 12 months", "${ActsWire.tally(kinds)} · latest ${ActsWire.day(latest.day)}: ${latest.act.label}")
            .viz("swimlane", 60 + 30 * lanes.size, mapOf("from" to from.toString(), "to" to today.toString(), "yLabel" to "Kind of act", "xLabel" to "Filing date", "tickers" to false,
                "lanes" to lanes.map { mapOf("label" to it.label, "color" to it.color) },
                "items" to material.map { m -> ActsWire.dot(m, lanes.indexOfFirst { it.kind == m.act.group }, ActsWire.short(m.act), sized = false) }),
                "One dot per filing · the latest few are named · ${all.size - material.size} routine and investor-meet filings left out · tap a dot")
            .viz("actwheel", 250, mapOf("centre" to material.size, "centreLabel" to "material", "unit" to "filings", "listLabel" to "Top acts", "groups" to lanes.map { l ->
                mapOf("label" to l.label, "color" to l.color, "items" to Act.entries.filter { it.group == l.kind }.mapNotNull { a -> counts[a]?.let { mapOf("label" to ActsWire.short(a), "name" to a.label, "value" to it) } }) }),
                "One spoke per act, as long as its number of filings in the twelve months")
            .table("Newest first", listOf("Filed", "What it said"), material.take(8).map { Card.TableRow(listOf(ActsWire.dayYear(it.day), "${it.act.label} — ${ActsWire.clip(it.gist, 100)}")) })
            .pills("/actcal $symbol", "/why $symbol", "/announcements $symbol", "/insider $symbol", "/concall $symbol")
            .sources("NSE")
            .json("$symbol on NSE, ${ActsWire.dayYear(from)} – ${ActsWire.dayYear(today)}: ${all.size} filings, ${material.size} material. By kind: ${ActsWire.tally(kinds, 7)}. " +
                "Most common acts: ${ActsWire.tally(counts.map { it.key.label to it.value }, 4)}. Latest: ${material.take(3).joinToString("; ") { "${ActsWire.day(it.day)} ${it.act.label}" }}. Source: NSE.")
    }
}

/** /actcal SYMBOL — one company's year of filings on a calendar: which days it had news, and what kind each month. */
object ActsWireCal : Feature {
    override val id = "actcal"
    override val usage = "/actcal RELIANCE"
    override val help = "A company's filing calendar: the days it had material news in 12 months, and the kind of act each month"
    override val group = Group.STOCK
    override val method = ActsWire.METHOD + " Covers the company's NSE announcements of the last twelve months; a day's number is its count of material filings."
    override val visuals = listOf(
        Visual("calheat", "Filing calendar: a company's news days", Family.EVENTS, "To see on which days of the year one company had material news, and how much",
            "Whether news comes in bursts around results or steadily through the year", "RELIANCE", listOf("calendar", "company", "filings", "news days", "year")),
        Visual("heatgrid", "A company's acts by month and kind", Family.EVENTS, "To see month by month what kind of act one company filed: deals, capital, numbers, legal",
            "Which months carried the deal or fund-raising activity", "RELIANCE", listOf("monthly", "company", "acts", "heat")),
        Visual("block:table", "A company's busiest filing days", Family.EVENTS, "To read what was filed on the days a company had the most material news",
            "Which days to look at on the price chart", "RELIANCE", listOf("busiest", "days", "company", "filings")),
    )
    private val MONTH = DateTimeFormatter.ofPattern("MMM yy", Locale.ENGLISH)

    override suspend fun run(arg: String, f: Fetch): String {
        val symbol = f.resolve(arg) ?: return Card.error("Which company? Try /actcal RELIANCE.", "/actcal RELIANCE", "/acts")
        return build(symbol, ActsWire.company(f, symbol), f.today)
    }

    fun build(symbol: String, all: List<Filing>, today: LocalDate): String {
        val material = all.filter { it.material }
        if (material.isEmpty()) return Card.error(if (all.isEmpty()) "NSE lists no announcements for $symbol in the last 12 months. Check the symbol, or try again in a minute."
            else "$symbol made ${all.size} NSE filings in 12 months, all of them routine or investor-meet notices.", "/announcements $symbol")
        val from = today.minusMonths(12)
        val byDay = material.groupBy { it.day }
        fun acts(list: List<Filing>) = list.groupingBy { ActsWire.short(it.act) }.eachCount().entries.joinToString(", ") { if (it.value > 1) "${it.key} ×${it.value}" else it.key }
        val months = generateSequence(YearMonth.from(from)) { it.plusMonths(1) }.takeWhile { it <= YearMonth.from(today) }.toList()
        val cells = months.map { m -> ActsWire.LANES.map { l -> material.count { YearMonth.from(it.day) == m && it.act.group == l.kind } } }
        val busiestMonth = months.maxBy { m -> material.count { YearMonth.from(it.day) == m } }
        val busiest = byDay.entries.sortedWith(compareByDescending<Map.Entry<LocalDate, List<Filing>>> { it.value.size }.thenByDescending { it.key }).take(6)
        return Card("$symbol · filing calendar · ${ActsWire.dayYear(from)} – ${ActsWire.dayYear(today)} · NSE", "blue")
            .headline("Material news on ${byDay.size} days", "${material.size} filings in 12 months · busiest month ${busiestMonth.format(MONTH)} (${material.count { YearMonth.from(it.day) == busiestMonth }}) · " +
                "busiest day ${ActsWire.dayYear(busiest.first().key)} (${busiest.first().value.size})")
            .viz("calheat", 320, mapOf("from" to from.toString(), "to" to today.toString(), "unit" to "filings", "color" to "blue",
                "days" to byDay.map { (d, list) -> mapOf("date" to d.toString(), "value" to list.size, "note" to acts(list)) }),
                "Each square is a day; darker = more material filings · tap a day for what was filed")
            .viz("heatgrid", 320, mapOf("rows" to months.map { it.format(MONTH) }, "cols" to ActsWire.LANES.map { if (it.kind == Kind.BUSINESS) "Ops" else it.label }, "cells" to cells, "min" to 0,
                "max" to (cells.flatten().maxOrNull() ?: 0).coerceAtLeast(1), "unit" to "filings", "xLabel" to "Kind of act", "yLabel" to "Month", "digits" to 0),
                "Material filings of each kind in each month · Ops = business and operations")
            .table("Busiest days", listOf("Day", "What was filed"), busiest.map { (d, list) -> Card.TableRow(listOf(ActsWire.dayYear(d), "${list.size} ${if (list.size == 1) "filing" else "filings"} — ${acts(list)}")) })
            .pills("/actlanes $symbol", "/why $symbol", "/filings $symbol", "/concall $symbol", "/acts")
            .sources("NSE")
            .json("$symbol filing calendar, ${ActsWire.dayYear(from)} – ${ActsWire.dayYear(today)}: ${material.size} material filings on ${byDay.size} days. Busiest month ${busiestMonth.format(MONTH)} " +
                "(${material.count { YearMonth.from(it.day) == busiestMonth }}). Busiest days: ${busiest.take(3).joinToString("; ") { "${ActsWire.dayYear(it.key)} (${acts(it.value)})" }}. Source: NSE.")
    }
}

/** /capitalacts — capital coming in against capital going back: a month of fund raises next to buybacks and dividends. */
object ActsWireCapital : Feature {
    override val id = "capitalacts"
    override val usage = "/capitalacts"
    override val help = "Raising or returning: 30 days of fund-raise filings against buybacks and dividends on NSE, week by week"
    override val group = Group.MARKET
    override val method = ActsWire.METHOD + " Reads the filings made under NSE's subjects Issue of Securities, Qualified Institutional Placement, Preferential issue, Rights Issue, Buyback and " +
        "Dividend. Raising = QIP, preferential, rights, debt and other issues; returning = buybacks, dividends, bonus issues and splits. Counts are filings, not rupees."
    override val triggers = listOf(Regex("""(?i)\b(buybacks?|dividends?) (vs|versus|or|against) (fund ?rais\w+|qips?|dilution)\b"""))
    override val visuals = listOf(
        Visual("divbars", "Raising vs returning capital, act by act", Family.ACTIONS, "To compare how many companies are raising money with how many are paying it back",
            "Whether companies are in a cash-raising or a cash-returning phase", keywords = listOf("buyback", "dividend", "qip", "rights issue", "capital", "payout")),
        Visual("groupbars", "Raising vs returning filings, week by week", Family.ACTIONS, "To see how the balance between fund raises and payouts moved over the last five weeks",
            "Whether fund raising is speeding up while payouts slow, or the reverse", keywords = listOf("weekly", "buyback", "fund raise", "dividend", "trend")),
        Visual("block:table", "Latest capital filings: raises and payouts", Family.ACTIONS, "To read the newest buyback, dividend, QIP, rights and debt filings in one line each",
            "Which capital action to open and read in full", keywords = listOf("buyback", "dividend", "fund raise", "latest")),
    )
    private val SUBJECTS = listOf("Issue of Securities", "Qualified Institutional Placement", "Preferential issue", "Rights Issue", "Buyback", "Dividend")
    private val WEEK = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH)

    override suspend fun run(arg: String, f: Fetch): String = build(ActsWire.bySubject(f, SUBJECTS), f.today)

    fun build(all: List<Filing>, today: LocalDate): String {
        if (all.isEmpty()) return Card.error(ActsWire.NO_REPLY)
        val moves = all.filter { it.act.group == Kind.CAPITAL || it.act.group == Kind.PAYOUT }
        if (moves.isEmpty()) return Card.error("No fund-raising, buyback or dividend filing on NSE in the last 30 days.", "/acts")
        fun raising(f: Filing) = f.act.group == Kind.CAPITAL
        val acts = moves.groupBy { it.act }.entries.sortedWith(compareBy<Map.Entry<Act, List<Filing>>> { it.key.group != Kind.CAPITAL }.thenByDescending { it.value.size })
        val from = today.minusDays(30)
        fun monday(d: LocalDate) = d.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
        val weeks = generateSequence(monday(from)) { it.plusWeeks(1) }.takeWhile { it <= today }.toList()
        val raised = moves.count(::raising); val returned = moves.size - raised
        return Card("Capital acts · ${ActsWire.span(from, today)} · NSE filings", "violet")
            .headline("Raising $raised · returning $returned", "filings in 30 days · " + ActsWire.tally(acts.map { ActsWire.short(it.key) to it.value.size }, 5))
            .viz("divbars", 60 + 26 * acts.size, mapOf("unit" to "", "digits" to 0, "xLabel" to "Filings in 30 days", "yLabel" to "Act", "legend" to listOf("Returning cash", "", "Raising capital"),
                "items" to acts.map { (a, list) -> mapOf("label" to ActsWire.short(a), "value" to list.size, "tone" to if (a.group == Kind.CAPITAL) "flat" else "up", "note" to list.map { it.symbol }.distinct().take(4).joinToString(", ")) }),
                "Blue: money coming into companies · green: money or shares going back to holders · tap a bar for names")
            .viz("groupbars", 230, mapOf("unit" to "filings", "xLabel" to "Week starting", "series" to listOf("Raising", "Returning"),
                "items" to weeks.map { w -> mapOf("label" to w.format(WEEK), "values" to listOf(moves.count { raising(it) && monday(it.day) == w }, moves.count { !raising(it) && monday(it.day) == w })) }),
                "Filings each week, Monday to Sunday · the first and last weeks are part-weeks of the 30-day window")
            .table("Newest first", listOf("Company", "What it filed"), ActsWire.rows(moves))
            .pills("/fundraise", "/mna", "/ratingacts", "/acts", "/ipo")
            .sources("NSE")
            .json("NSE capital filings ${ActsWire.span(from, today)}: $raised about raising capital, $returned about returning it. " +
                "By act: ${acts.joinToString(", ") { "${it.key.label} ${it.value.size}" }}. Latest: ${moves.take(3).joinToString("; ") { "${it.symbol} (${ActsWire.short(it.act)}, ${ActsWire.day(it.day)})" }}. Source: NSE.")
    }
}
