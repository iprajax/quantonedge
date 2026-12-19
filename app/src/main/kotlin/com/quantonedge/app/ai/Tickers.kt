package com.quantonedge.app.ai

import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextPaint
import android.text.style.ClickableSpan
import android.view.View

/**
 * Typed clickable entity hyperlinks across every reply and card (web `href` concept for financial entities):
 *  - Listed stocks (`INFY`, `TMPV`, `Tata Motors`, `HDFC Bank`) → stock actions (why, trend, chart, news, events, peers)
 *  - IPOs & unlisted companies (`Atomberg`, `Zepto`, `NSDL`, `Lenskart`) → news, IPO/GMP, web dive, listed peer comparison
 *  - Sectors (`Consumer Durables`, `PSU Banks`, `IT sector`) → sector board, peers, news
 *  - Indices (`Nifty 50`, `Bank Nifty`, `Sensex`) → pulse, chart, option chain, mood
 *  - Slash commands (`/pulse`, `/news ATOMBERG`) → execute directly on tap
 *
 * Detection is pure and backed by [StockOntology] plus the phone's known NSE symbols.
 */
object Tickers {
    /** Symbols the phone knows; kept current by the chat. */
    @Volatile var known: Set<String> = emptySet()
    /** Opens the symbol menu (backwards-compatible hook for stock symbols). */
    @Volatile var onTap: ((String) -> Unit)? = null
    /** Opens the typed entity menu for any [StockOntology.Entity] (STOCK, IPO, COMPANY, SECTOR, INDEX). */
    @Volatile var onEntityTap: ((StockOntology.Entity) -> Unit)? = null

    private val TOKEN = Regex("""(?<![A-Za-z0-9@&\-])@?([A-Z][A-Z0-9&\-]{1,14})(?![A-Za-z0-9&\-])""")
    private val SHAPE = Regex("""^[A-Z][A-Z0-9&\-]{1,14}$""")
    val STOP = setOf("NSE", "BSE", "IPO", "GMP", "SIP", "SWP", "EMI", "FD", "PE", "PB", "ROE", "ROCE", "ROIC", "FII", "FPI", "DII", "ETF", "USD", "INR", "CAGR", "XIRR",
        "EPS", "AND", "OR", "THE", "GDP", "CPI", "RBI", "SEBI", "AGM", "NAV", "LTP", "PNL", "YOY", "QOQ", "OK", "AI", "IT", "MF", "ATM", "OI", "PCR", "VIX", "US",
        "UK", "EU", "Q1", "Q2", "Q3", "Q4", "EBITDA", "NOT", "NIFTY", "SENSEX", "MCX", "STT", "LTCG", "STCG", "TDS", "GST", "PPF", "EPF", "NPS", "KYC", "API", "MCP",
        "SMA", "RSI", "MACD", "VWAP", "DMA", "OPM", "PEG", "TTM", "FY", "H1", "H2", "NA", "CEO", "CFO", "MD", "BANK", "AUTO", "PHARMA", "FMCG", "METAL", "REALTY", "MEDIA", "ENERGY")

    /**
     * Real NSE symbols that are also everyday English words ("QUICK TAKE", "take effect", "in FOCUS"). In free text
     * they are the word, not the stock — unless written as @TAKE or the user actually holds it.
     */
    val EVERYDAY = setOf("TAKE", "IDEA", "FOCUS", "CLEAN", "CLOUD", "CAMPUS", "TRUST", "FACT", "STAR", "RAIN", "ROUTE", "SIGNATURE", "PRIORITY", "RELIABLE",
        "ADVANCE", "ELEVATE", "EMPOWER", "INTELLECT", "FUSION", "APEX", "GATEWAY", "LANDMARK", "MARINE", "SPECTRUM", "URBAN", "VETO", "ZEN", "ZEAL", "BETA", "DOLLAR",
        "FLAIR", "FROG", "KNACK", "INFLUX", "OIL", "KEY", "NOW", "HIT", "ACE", "ACT", "BIG", "DAY", "MAN", "CAN", "BUT", "WHO", "TIPS", "GLOBAL", "PREMIER", "SUPREME")

    /** Symbols that are dictionary words but rarely shouted: fine as "Persistent" / "PERSISTENT", never as lowercase prose ("persistent selling"). */
    val WORDLIKE = setOf("PERSISTENT", "PRUDENT", "ETERNAL", "MANKIND", "PRESTIGE", "BRIGADE", "ENDURANCE", "CRAFTSMAN", "CUPID", "CELLO", "CHALET", "JUNIPER",
        "MONARCH", "NUCLEUS", "RAINBOW", "STALLION", "SYMPHONY", "SUNSHINE", "TRIDENT", "SAFARI", "PANORAMA", "ANTHEM", "AMBER", "GRAPHITE", "HEXAGON", "MATRIMONY",
        "SATIN", "SAPPHIRE", "SKIPPER", "SEQUENT", "MARATHON", "GLAND", "SAIL", "ORIENT", "CENTURY", "EXCEL", "GENESYS", "KERNEX")

    /** All-caps words cards use as labels; never tickers. */
    private val WORDS = setOf("TODAY", "TAKEAWAY", "PLAN", "SETUP", "TIMING", "PRIVACY", "STEPS", "WHY", "HOW", "NEW", "ALL", "OTHERS", "MARKET", "STOCK", "STOCKS",
        "VOLATILITY", "RESULTS", "DIVIDEND", "BONUS", "SPLIT", "BUYBACK", "HOLIDAY", "AGM", "OPEN", "CLOSED", "UPCOMING", "LISTED", "LISTING", "BIDDING", "TOTAL",
        "HOLDING", "HOLDINGS", "INVESTED", "CURRENT", "PNL", "DAY", "WEEK", "MONTH", "YEAR", "HIGH", "LOW", "LTP", "QTY", "AVG", "BUY", "SELL", "GAINERS", "LOSERS", "SECTORS", "SECTOR")

    /** A label that is exactly a stock the phone knows (or, before anything is known, has a ticker's shape and isn't a heading word). */
    fun isKnown(s: String): Boolean {
        val t = s.trim().removePrefix("★").trim().removePrefix("@")
        if (!SHAPE.matches(t) || t in STOP || t in WORDS) return false
        return known.isEmpty() || t in known
    }

    /** Does this field (a row title, a mover's symbol) name a stock? Structured fields need only the right shape. */
    fun isSymbol(s: String, structured: Boolean = true): Boolean {
        val t = s.trim().removePrefix("★").trim().removePrefix("@")
        if (!SHAPE.matches(t) || t in STOP) return false
        return if (structured) known.isEmpty() || t in known || t.length >= 3 else t in known
    }

    /** Character ranges of uppercase tickers in free text (only symbols the phone knows). */
    fun find(text: CharSequence, known: Set<String> = this.known): List<Pair<IntRange, String>> =
        TOKEN.findAll(text).mapNotNull { m -> val sym = m.groupValues[1]
            if (sym in known && sym !in STOP && (sym !in EVERYDAY || m.value.startsWith("@"))) m.range to sym else null }.toList()

    /** Finds all typed entity mentions in free text via [StockOntology] + [known] uppercase tickers. */
    fun findEntities(text: CharSequence, known: Set<String> = this.known): List<StockOntology.Mention> =
        StockOntology.findInText(text, known)

    /**
     * Adds tap targets (web `href`-style spans) for every command and every recognized typed entity in [text]
     * (existing clickable spans & commands take precedence so nothing collides).
     */
    fun linkify(text: CharSequence): CharSequence {
        val raw = text.toString()
        val cmds = Actions.find(raw)
        val entities = findEntities(raw, known)
        if (cmds.isEmpty() && entities.isEmpty()) return text
        val out = if (text is SpannableStringBuilder) text else SpannableStringBuilder(text)
        val existing = (out.getSpans(0, out.length, ClickableSpan::class.java).map { out.getSpanStart(it) until out.getSpanEnd(it) } +
            out.getSpans(0, out.length, android.text.style.TypefaceSpan::class.java).map { out.getSpanStart(it) until out.getSpanEnd(it) })
        fun overlapsExisting(r: IntRange) = existing.any { e -> r.first <= e.last && e.first <= r.last }

        val claimed = ArrayList<IntRange>(cmds.size + existing.size)
        claimed.addAll(existing)
        for ((range, cmd) in cmds) {
            if (!overlapsExisting(range)) {
                out.setSpan(Actions.span(cmd), range.first, range.last + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                claimed += range
            }
        }
        for (m in entities) {
            if (claimed.none { r -> m.range.first <= r.last && r.first <= m.range.last }) {
                out.setSpan(entitySpan(m.entity), m.range.first, m.range.last + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                claimed += m.range
            }
        }
        return out
    }

    /** Linkifies a text view's own text and turns on tap handling only when there is something to tap. */
    fun apply(tv: android.widget.TextView) {
        val t = linkify(SpannableStringBuilder(tv.text))
        if (t is Spanned && t.getSpans(0, t.length, ClickableSpan::class.java).isNotEmpty()) {
            tv.text = t
            tv.movementMethod = android.text.method.LinkMovementMethod.getInstance()
            tv.highlightColor = 0x22669DF6
        }
    }

    private fun colorFor(type: StockOntology.EntityType): Int = when (type) {
        StockOntology.EntityType.STOCK -> com.quantonedge.app.Pal.BLUE
        StockOntology.EntityType.IPO, StockOntology.EntityType.COMPANY -> 0xFF4FC3C8.toInt()
        StockOntology.EntityType.SECTOR, StockOntology.EntityType.INDEX -> com.quantonedge.app.Pal.VIOLET
    }

    fun entitySpan(entity: StockOntology.Entity) = object : ClickableSpan() {
        override fun onClick(widget: View) { dispatchEntity(entity) }
        override fun updateDrawState(ds: TextPaint) {
            ds.color = colorFor(entity.type)
            ds.isUnderlineText = entity.type == StockOntology.EntityType.IPO || entity.type == StockOntology.EntityType.COMPANY
            ds.isFakeBoldText = true
        }
    }

    fun dispatchEntity(entity: StockOntology.Entity) {
        val cb = onEntityTap
        if (cb != null) cb.invoke(entity)
        else onTap?.invoke(entity.symbol ?: entity.shortName)
    }

    /**
     * Wires every ticker and recognized entity in a finished card — whatever built it (calendar, IPOs,
     * GMP, holdings, web results, news, terminal cards). A row title that names an entity makes the row
     * tappable; entities inside sentences become inline typed hyperlinks.
     */
    fun wire(root: View) {
        fun clickableAncestor(v: View): Boolean {
            var p: android.view.ViewParent? = v.parent
            while (p is View && p !== root.parent) { if (p.hasOnClickListeners()) return true; p = p.parent }
            return false
        }
        fun walk(v: View) {
            if (v is android.view.ViewGroup) { for (i in 0 until v.childCount) walk(v.getChildAt(i)); return }
            val tv = v as? android.widget.TextView ?: return
            val text = tv.text?.toString()?.trim().orEmpty(); if (text.isEmpty()) return
            if ((tv.text as? Spanned)?.getSpans(0, tv.text.length, ClickableSpan::class.java)?.isNotEmpty() == true) return
            val bare = text.removePrefix("★").removePrefix("@").trim().substringBefore(' ').substringBefore('\n')
            if (text.length <= 22 && isKnown(bare) && (text == bare || text.removePrefix("★").trim() == bare) && !tv.hasOnClickListeners() && !clickableAncestor(tv)) {
                val row = (tv.parent as? View)?.takeIf { it !== root && !it.hasOnClickListeners() && (it.parent as? View)?.hasOnClickListeners() != true } ?: tv
                attach(row, bare); return
            }
            // Exact entity name label (e.g. an IPO row title "Atomberg Technologies" or sector row "Consumer Durables")
            if (text.length <= 42 && !tv.hasOnClickListeners() && !clickableAncestor(tv)) {
                val whole = StockOntology.resolve(text)
                if (whole != null && (text.equals(whole.name, true) || text.equals(whole.shortName, true) || StockOntology.norm(text) in whole.aliases)) {
                    val row = (tv.parent as? View)?.takeIf { it !== root && !it.hasOnClickListeners() && (it.parent as? View)?.hasOnClickListeners() != true } ?: tv
                    attachEntity(row, whole); return
                }
            }
            if (!tv.hasOnClickListeners() && !clickableAncestor(tv)) apply(tv)
        }
        walk(root)
    }

    /** Makes a view open the symbol menu on tap and on long-press. */
    fun attach(v: View, symbol: String) {
        val sym = symbol.trim().removePrefix("★").trim().removePrefix("@")
        val fire = {
            val e = StockOntology.resolve(sym)
            if (e != null && onEntityTap != null) onEntityTap?.invoke(e) else onTap?.invoke(sym)
            Unit
        }
        v.setOnClickListener { fire() }
        v.setOnLongClickListener { fire(); true }
    }

    /** Makes a view open the typed entity menu on tap and on long-press. */
    fun attachEntity(v: View, entity: StockOntology.Entity) {
        v.setOnClickListener { dispatchEntity(entity) }
        v.setOnLongClickListener { dispatchEntity(entity); true }
    }

    /** What the menu offers for a listed stock symbol: label → command (or "ask:" text to put in the box). */
    fun menu(sym: String, web: Boolean, market: Boolean): List<Pair<String, String>> = listOfNotNull(
        if (market) "❓  Why it moved" to "/why $sym" else null,
        if (market) "🩺  Trend & risk" to "/health $sym" else null,
        "📈  Chart, 1 year" to "/chart $sym 1y",
        "📰  Latest news" + (if (web) "" else "  (web)") to "/news $sym",
        "📅  Results, dividends & events" + (if (web) "" else "  (web)") to "/events $sym",
        "💹  Full quote" + (if (web) "" else "  (web)") to "/quote $sym",
        "🔬  Deep dive (plan)" to "what's happening with $sym",
        "💬  Ask about $sym…" to "ask:What if @$sym ",
    )

    /** Typed entity action menu: tailors every action to [StockOntology.EntityType] so there are zero dead ends. */
    fun entityMenu(e: StockOntology.Entity, web: Boolean, market: Boolean): List<Pair<String, String>> = when (e.type) {
        StockOntology.EntityType.STOCK -> menu(e.symbol ?: e.id, web, market)
        StockOntology.EntityType.IPO, StockOntology.EntityType.COMPANY -> {
            val q = e.shortName
            val peers = StockOntology.peersOf(e, 3)
            listOfNotNull(
                "📰  Latest news" + (if (web) "" else "  (web)") to "/news $q",
                "📈  IPO & GMP" + (if (web) "" else "  (web)") to "/gmp $q",
                "🔬  Deep dive (plan)" to "tell me about $q",
                "🌐  Web & valuation" + (if (web) "" else "  (web)") to "/web $q India latest news valuation IPO revenue",
                if (peers.size >= 2) "⚖️  Compare peers" to "/compare ${peers.take(3).joinToString(" ")}" else null,
                e.sector?.let { sec -> "🏷  $sec sector" to (if (market) "/sector $sec" else "/peers $sec") },
                "💬  Ask about $q…" to "ask:Tell me about $q ",
            )
        }
        StockOntology.EntityType.SECTOR -> {
            val sec = e.name
            listOfNotNull(
                if (market) "🏷  Sector view" to "/sector $sec" else null,
                "⚖️  Sector peers" to "/peers $sec",
                if (market) "🧭  All sectors" to "/sectorboard" else "🧭  Sector movers" to "/sectormovers",
                "📰  Sector news" + (if (web) "" else "  (web)") to "/web $sec sector India stocks latest news",
                "🔬  Deep dive (plan)" to "analyze $sec sector",
                "💬  Ask about $sec…" to "ask:How is the $sec sector doing? ",
            )
        }
        StockOntology.EntityType.INDEX -> {
            val chartSym = when {
                e.id.contains("BANK") -> "BANKNIFTY"
                e.id.contains("SENSEX") -> "SENSEX"
                else -> "NIFTY"
            }
            val chainSym = if (e.id.contains("BANK")) "BANKNIFTY" else "NIFTY"
            listOfNotNull(
                if (market) "💓  Market pulse" to "/pulse" else "📰  Market report" to "/report",
                "📈  Chart, 1 year" to "/chart $chartSym 1y",
                if (market) "🌡  Market mood" to "/mood" else null,
                "🔗  Option chain" to "/optionchain $chainSym",
                "📰  Market news" + (if (web) "" else "  (web)") to "/news",
                "🔬  Market wrap (plan)" to "what's happening in the market today",
                "💬  Ask about ${e.name}…" to "ask:How is ${e.name} doing today? ",
            )
        }
    }
}


/**
 * Every suggested next step is something to tap. Finds app commands in text ("/screen momentum",
 * "/data 3y", "/sip 10000 12% 15y") — an argument counts only when it is a valid choice for that
 * command, a ticker or a number, so ordinary words after a command aren't swallowed — and runs them.
 */
object Actions {
    @Volatile var onRun: ((String) -> Unit)? = null
    val names: Set<String> by lazy { (Commands.ALL.map { it.name } + com.quantonedge.app.ai.term.Terminal.FEATURES.map { it.id }).toSet() }
    /** Things a tap can do that aren't slash commands. */
    val SPECIAL = setOf("Connect Kite", "Allow web access")

    private val NAME = Regex("""(?<![\w/])/([a-z][a-z0-9]{1,14})\b""")
    private val NUMBER = Regex("""^\d[\d,.]*(%|y|m|w|k)?$""")
    private val TICKER = Regex("""^[A-Z][A-Z0-9&\-]{1,14}$""")

    fun isAction(s: String): Boolean { val t = s.trim(); return t in SPECIAL || (t.startsWith("/") && t.removePrefix("/").substringBefore(' ').lowercase() in names) }

    /** Commands in [text] with their character ranges. */
    fun find(text: String): List<Pair<IntRange, String>> = NAME.findAll(text).mapNotNull { m ->
        val name = m.groupValues[1]; if (name !in names) return@mapNotNull null
        val choices = Params.slots(name, emptyList()).flatMap { it.choices }
        var end = m.range.last + 1; val args = mutableListOf<String>()
        while (args.size < 4 && end < text.length && text[end] == ' ') {
            val tokEnd = (end + 1 until text.length).firstOrNull { text[it].isWhitespace() || text[it] in "·,;:()\"'" } ?: text.length
            val tok = text.substring(end + 1, tokEnd).trimEnd('.', '!', '?')
            if (tok.isEmpty()) break
            val joined = (args + tok).joinToString(" ")
            val ok = choices.any { it.startsWith(joined, ignoreCase = true) } || (TICKER.matches(tok) && tok !in Tickers.STOP) || NUMBER.matches(tok)
            if (!ok) break
            args += tok; end = end + 1 + tok.length
        }
        (m.range.first until end) to ("/" + name + if (args.isEmpty()) "" else " " + args.joinToString(" "))
    }.toList()

    fun span(cmd: String) = object : ClickableSpan() {
        override fun onClick(widget: View) { onRun?.invoke(cmd) }
        override fun updateDrawState(ds: TextPaint) { ds.color = com.quantonedge.app.Pal.BLUE; ds.isUnderlineText = false; ds.isFakeBoldText = true }
    }
}
