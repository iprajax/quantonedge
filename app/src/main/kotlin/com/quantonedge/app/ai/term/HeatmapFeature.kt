package com.quantonedge.app.ai.term

import com.quantonedge.app.ai.WebData
import com.quantonedge.app.ai.term.J.d
import com.quantonedge.app.ai.term.J.s

/** /heatmap [index] — every stock of an index as a tile: size = traded value, colour = today's move. */
object HeatmapFeature : Feature {
    override val id = "heatmap"
    override val usage = "/heatmap NIFTY BANK"
    override val help = "Index heatmap: every constituent sized by traded value, coloured by today's move"
    override val group = Group.MARKET
    override val visuals = listOf(
        Visual("treemap", "Index heat map by traded value", ArtifactCatalog.Family.INDICES,
            whenToUse = "See every stock of an index at once: big tiles traded most, colour shows today's move",
            decision = "Which heavyweights are pulling the index up or down today", arg = "NIFTY BANK",
            keywords = listOf("heatmap", "heat map", "index", "constituents", "market map")),
    )
    override val triggers = listOf(Regex("""(?i)\b(heat ?map|market map)\b"""))

    /** "bank" → "NIFTY BANK", "" → "NIFTY 50", "nifty it" → "NIFTY IT". */
    fun index(arg: String): String {
        val a = arg.trim().uppercase().replace(Regex("""\s+"""), " ")
        return when {
            a.isEmpty() || a == "NIFTY" || a == "NIFTY50" -> "NIFTY 50"
            a.startsWith("NIFTY") -> a
            else -> "NIFTY $a"
        }
    }

    override suspend fun run(arg: String, f: Fetch): String {
        val index = index(arg)
        return build(index, f.nse("NextApi/apiClient/indexTrackerApi?functionName=getIndicesHeatMap&&index=" + WebData.encode(index).replace("+", "%20")), f.holdings.map { it.name.uppercase() }.toSet())
    }

    /** Pure: feed JSON → card. [mine] marks the user's own holdings (matched on the phone). */
    fun build(index: String, json: String, mine: Set<String> = emptySet()): String {
        // a tile needs the stock's traded value (its size) and its move (its colour); a row missing either is left out, never sized by a stand-in
        val rows = J.arr(json, "data").mapNotNull { o -> val p = o.d("pchange") ?: return@mapNotNull null; val v = o.d("tradedValue")?.takeIf { it > 0 } ?: return@mapNotNull null
            Triple(o.s("symbol"), p, v) to o.d("lastPrice") }
        if (rows.isEmpty()) return Card.error("No heatmap data for $index. Try /heatmap NIFTY BANK or /indices for the list.")
        val up = rows.count { it.first.second > 0 }; val down = rows.count { it.first.second < 0 }
        val sorted = rows.sortedByDescending { it.first.second }
        val best = sorted.first().first; val worst = sorted.last().first
        val avg = rows.map { it.first.second }.average()
        return Card("$index · heatmap · ${rows.size} stocks", if (up >= down) "green" else "red")
            .headline("$up up · $down down", "Average move ${N.pct(avg, 2)} · best ${best.first} ${N.pct(best.second)} · worst ${worst.first} ${N.pct(worst.second)}", N.tone(avg))
            .viz("treemap", (220 + rows.size * 4).coerceIn(240, 440), mapOf("items" to rows.sortedByDescending { it.first.third }.map { (t, price) -> mapOf("label" to t.first, "value" to t.third, "change" to t.second, "price" to price, "mine" to (t.first.uppercase() in mine)) }),
                "Every stock of $index: a bigger tile traded more rupee value today (sizes are compressed so small names stay readable). Colour: today's change (%). ★ marks your holdings. Tap a tile.")
            .rows("Biggest movers", (sorted.take(3) + sorted.takeLast(3)).distinct().map { (t, price) -> Card.Row(t.first, listOfNotNull(price?.let { "₹" + N.num(it) }, "traded " + Pulse.rupees(t.third)).joinToString(" · "), N.pct(t.second, 2), N.tone(t.second)) })
            .sources("NSE").pills("/movers", "/sectors", "/breadth", if (index == "NIFTY 50") "/heatmap NIFTY BANK" else "/heatmap")
            .json("$index today: $up stocks up and $down down, average move ${N.pct(avg, 2)}. Best ${best.first} ${N.pct(best.second, 2)}, worst ${worst.first} ${N.pct(worst.second, 2)}. Source: NSE.")
    }
}
